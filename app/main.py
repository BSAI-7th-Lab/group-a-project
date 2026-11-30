import json
import os
from typing import List
from fastapi import Depends, FastAPI, HTTPException, status
import redis
from sqlalchemy.orm import Session

from app.blackboard import blackboard
from app.database import Base, engine, get_db
from app.models import MenuItem, Order, OrderItem, Ticket
from app.schemas import (
    AgentStateUpdate,
    MenuItemCreate,
    MenuItemResponse,
    OrderCreate,
    OrderResponse,
    TickAdvanceRequest,
    TicketResponse,
    TicketStatusUpdate,
)

Base.metadata.create_all(bind=engine)
blackboard.initialize()

app = FastAPI(title="SwarmDining Backend API", version="0.3.0")

REDIS_HOST = os.getenv("REDIS_HOST", "redis")
REDIS_PORT = int(os.getenv("REDIS_PORT", "6379"))
KITCHEN_QUEUE_KEY = "swarmdining:kitchen_tickets"


def get_redis_client():
    return redis.Redis(host=REDIS_HOST, port=REDIS_PORT, decode_responses=True)


def push_ticket_to_redis(ticket: Ticket, table_number: int) -> None:
    payload = json.dumps({
        "ticket_id": ticket.id,
        "ticket_code": ticket.ticket_code,
        "order_id": ticket.order_id,
        "table_number": table_number,
        "status": ticket.status,
    })
    try:
        client = get_redis_client()
        client.rpush(KITCHEN_QUEUE_KEY, payload)
    except Exception:
        # Keep DB ticket creation working even if Redis is unreachable
        pass


@app.get("/")
def read_root():
    return {"message": "Welcome to SwarmDining Backend"}


@app.get("/health")
def health_check():
    redis_status = "disconnected"
    try:
        client = get_redis_client()
        if client.ping():
            redis_status = "connected"
    except Exception:
        redis_status = "disconnected"
    return {"status": "healthy", "redis": redis_status}


# --- Menu Endpoints ---
@app.post("/menu", response_model=MenuItemResponse, status_code=status.HTTP_201_CREATED)
def create_menu_item(item: MenuItemCreate, db: Session = Depends(get_db)):
    db_item = MenuItem(**item.model_dump())
    db.add(db_item)
    db.commit()
    db.refresh(db_item)
    return db_item


@app.get("/menu", response_model=List[MenuItemResponse])
def list_menu_items(db: Session = Depends(get_db)):
    return db.query(MenuItem).all()


# --- Order Intake & Ticket Generation ---
@app.post("/orders", response_model=OrderResponse, status_code=status.HTTP_201_CREATED)
def create_order(order_in: OrderCreate, db: Session = Depends(get_db)):
    total_amount = 0.0
    max_prep_time = 0
    prepared_items = []

    for item_input in order_in.items:
        menu_item = db.query(MenuItem).filter(MenuItem.id == item_input.menu_item_id).first()
        if not menu_item:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Menu item {item_input.menu_item_id} not found",
            )
        if not menu_item.is_available:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Menu item '{menu_item.name}' is currently unavailable",
            )

        line_total = menu_item.price * item_input.quantity
        total_amount += line_total
        if menu_item.prep_time_mins > max_prep_time:
            max_prep_time = menu_item.prep_time_mins

        prepared_items.append((menu_item, item_input.quantity, menu_item.price))

    db_order = Order(
        table_number=order_in.table_number,
        status="TICKET_CREATED",
        total_amount=round(total_amount, 2),
        estimated_prep_mins=max_prep_time,
    )
    db.add(db_order)
    db.flush()

    for menu_item, qty, unit_price in prepared_items:
        db.add(
            OrderItem(
                order_id=db_order.id,
                menu_item_id=menu_item.id,
                quantity=qty,
                unit_price=unit_price,
            )
        )

    ticket_code = f"TKT-{1000 + db_order.id}"
    db_ticket = Ticket(
        ticket_code=ticket_code,
        order_id=db_order.id,
        status="PENDING",
    )
    db.add(db_ticket)
    db.commit()
    db.refresh(db_order)

    push_ticket_to_redis(db_ticket, db_order.table_number)
    blackboard.register_order_ticket(
        order_id=db_order.id,
        ticket_code=db_ticket.ticket_code,
        table_number=db_order.table_number,
        prep_time_mins=db_order.estimated_prep_mins,
        total_amount=db_order.total_amount,
    )
    return db_order


# --- Ticket Endpoints ---
@app.get("/tickets", response_model=List[TicketResponse])
def list_tickets(db: Session = Depends(get_db)):
    return db.query(Ticket).order_by(Ticket.id.desc()).all()


@app.get("/tickets/queue")
def get_ticket_queue():
    try:
        client = get_redis_client()
        raw_items = client.lrange(KITCHEN_QUEUE_KEY, 0, -1)
        return {"queue": [json.loads(item) for item in raw_items]}
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Redis queue unavailable: {exc}",
        )


@app.patch("/tickets/{ticket_id}/status", response_model=TicketResponse)
def update_ticket_status(
    ticket_id: int,
    status_update: TicketStatusUpdate,
    db: Session = Depends(get_db),
):
    ticket = db.query(Ticket).filter(Ticket.id == ticket_id).first()
    if not ticket:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Ticket {ticket_id} not found",
        )

    ticket.status = status_update.status
    table_number = ticket.order.table_number if ticket.order else None
    if ticket.order:
        if status_update.status == "COMPLETED":
            ticket.order.status = "COMPLETED"
        elif status_update.status in ("PREPARING", "READY"):
            ticket.order.status = status_update.status

    db.commit()
    db.refresh(ticket)

    blackboard.update_ticket_state(
        ticket_code=ticket.ticket_code,
        status=ticket.status,
        table_number=table_number,
        assigned_agent=status_update.assigned_agent,
    )
    return ticket


# --- Blackboard & Swarm State Endpoints (SCRUM-10) ---
@app.get("/blackboard")
def read_blackboard():
    blackboard.initialize()
    return blackboard.get_snapshot()


@app.post("/blackboard/tick")
def step_blackboard_tick(req: TickAdvanceRequest):
    return blackboard.advance_tick(metrics=req.metrics or None)


@app.post("/blackboard/agents")
def upsert_agent_state(agent: AgentStateUpdate):
    blackboard.initialize()
    blackboard.update_agent_state(
        agent_id=agent.agent_id,
        state={
            "role": agent.role,
            "status": agent.status,
            "position": agent.position,
            "target_ticket": agent.target_ticket,
            "extra": agent.extra,
        },
    )
    return {"status": "ok", "agent_id": agent.agent_id}