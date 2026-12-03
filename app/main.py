import json
import os
import time
from typing import Any, Dict, List, Optional
from fastapi import Body, Depends, FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
import redis
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.analytics import build_analytics_summary, build_throughput_report, record_event
from app.blackboard import DEFAULT_STATIONS, blackboard
from app.celery_app import celery_app
from app.database import Base, engine, get_db
from app.metrics import runtime_metrics
from app.models import EventLog, MenuItem, Order, OrderItem, Ticket
from app.schemas import (
    AgentStateUpdate,
    EventLogResponse,
    KDSBumpRequest,
    KDSDispatchRequest,
    MenuItemCreate,
    MenuItemResponse,
    OrderCreate,
    OrderResponse,
    TickAdvanceRequest,
    TicketResponse,
    TicketStatusUpdate,
)
from app.swarm_bridge import swarm_router
from app.tasks import dispatch_ticket_task, enqueue_task, notify_ticket_status_task
from app.ws import manager

Base.metadata.create_all(bind=engine)
blackboard.initialize()

app = FastAPI(title="SwarmDining Backend API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(swarm_router)

REDIS_HOST = os.getenv("REDIS_HOST", "127.0.0.1")
REDIS_PORT = int(os.getenv("REDIS_PORT", "6379"))
KITCHEN_QUEUE_KEY = "swarmdining:kitchen_tickets"
KDS_EVENTS_KEY = "swarmdining:kds_events"
KDS_NEXT_STATUS = {
    "PENDING": "PREPARING",
    "ASSIGNED": "PREPARING",
    "PREPARING": "READY",
    "READY": "COMPLETED",
}


def get_redis_client():
    redis_url = os.getenv("REDIS_URL")
    if redis_url and REDIS_HOST in ("127.0.0.1", "redis") and REDIS_PORT == 6379:
        return redis.Redis.from_url(
            redis_url,
            decode_responses=True,
            socket_connect_timeout=0.2,
            socket_timeout=0.2,
        )
    return redis.Redis(
        host=REDIS_HOST,
        port=REDIS_PORT,
        decode_responses=True,
        socket_connect_timeout=0.2,
        socket_timeout=0.2,
    )


def push_ticket_to_redis(ticket: Ticket, table_number: int) -> None:
    client = blackboard._client()
    if client is None:
        return
    payload = json.dumps({
        "ticket_id": ticket.id,
        "ticket_code": ticket.ticket_code,
        "order_id": ticket.order_id,
        "table_number": table_number,
        "status": ticket.status,
    })
    try:
        client.rpush(KITCHEN_QUEUE_KEY, payload)
    except Exception:
        # Keep DB ticket creation working even if Redis is unreachable
        pass


def push_kds_event_to_redis(event_payload: Dict[str, Any]) -> None:
    client = blackboard._client()
    if client is None:
        return
    try:
        client.rpush(KDS_EVENTS_KEY, json.dumps(event_payload))
    except Exception:
        pass


def _apply_ticket_transition(
    db: Session,
    ticket: Ticket,
    new_status: str,
    assigned_agent: Optional[str] = None,
    station: Optional[str] = None,
) -> Dict[str, Any]:
    """Persist a ticket/order status update and sync blackboard + Celery notifications."""
    ticket.status = new_status
    table_number = ticket.order.table_number if ticket.order else None
    if ticket.order and new_status in ("PREPARING", "READY", "COMPLETED"):
        ticket.order.status = new_status

    db.commit()
    db.refresh(ticket)

    transition = blackboard.update_ticket_state(
        ticket_code=ticket.ticket_code,
        status=ticket.status,
        table_number=table_number,
        assigned_agent=assigned_agent,
        station=station,
    )
    enqueue_task(
        notify_ticket_status_task,
        ticket_id=ticket.id,
        ticket_code=ticket.ticket_code,
        status=ticket.status,
        table_number=transition["table_number"],
        assigned_agent=assigned_agent,
    )
    return transition


@app.middleware("http")
async def track_request_latency(request: Request, call_next):
    started = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        elapsed_ms = (time.perf_counter() - started) * 1000.0
        runtime_metrics.record_request(elapsed_ms, 500)
        raise
    elapsed_ms = (time.perf_counter() - started) * 1000.0
    runtime_metrics.record_request(elapsed_ms, response.status_code)
    response.headers["X-Process-Time-Ms"] = f"{elapsed_ms:.3f}"
    return response


@app.get("/")
def read_root():
    return {"message": "Welcome to SwarmDining Backend"}


@app.get("/health")
def health_check(db: Session = Depends(get_db)):
    redis_status = "connected" if blackboard._client() is not None else "disconnected"

    db_status = "connected"
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        db_status = "error"

    return {
        "status": "healthy",
        "database": db_status,
        "redis": redis_status,
        "blackboard_mode": "redis" if redis_status == "connected" else "in_memory_fallback",
        "celery_eager": bool(celery_app.conf.task_always_eager),
        "websocket_connections": len(manager.active_connections),
        "runtime": runtime_metrics.snapshot(),
    }


@app.get("/metrics")
def get_runtime_metrics():
    blackboard.initialize()
    snapshot = blackboard.get_snapshot()
    return {
        "runtime": runtime_metrics.snapshot(),
        "websocket_connections": len(manager.active_connections),
        "blackboard_tick": snapshot["meta"]["tick"],
        "blackboard_metrics": snapshot["metrics"],
    }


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
    enqueue_task(
        dispatch_ticket_task,
        ticket_id=db_ticket.id,
        ticket_code=db_ticket.ticket_code,
        order_id=db_order.id,
        table_number=db_order.table_number,
        prep_time_mins=db_order.estimated_prep_mins,
    )
    record_event(
        db,
        event_type="ORDER_CREATED",
        entity_type="order",
        entity_id=db_order.id,
        details={
            "ticket_code": db_ticket.ticket_code,
            "table_number": db_order.table_number,
            "total_amount": db_order.total_amount,
        },
    )
    manager.broadcast_sync(
        "order_created",
        {
            "order_id": db_order.id,
            "ticket_id": db_ticket.id,
            "ticket_code": db_ticket.ticket_code,
            "table_number": db_order.table_number,
            "status": db_order.status,
            "ticket_status": db_ticket.status,
            "total_amount": db_order.total_amount,
            "estimated_prep_mins": db_order.estimated_prep_mins,
        },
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

    transition = _apply_ticket_transition(
        db=db,
        ticket=ticket,
        new_status=status_update.status,
        assigned_agent=status_update.assigned_agent,
    )
    record_event(
        db,
        event_type="TICKET_STATUS_UPDATED",
        entity_type="ticket",
        entity_id=ticket.ticket_code,
        details={
            "status": ticket.status,
            "assigned_agent": transition["assigned_agent"],
            "station": transition["station"],
        },
    )
    manager.broadcast_sync(
        "ticket_updated",
        {
            "ticket_id": ticket.id,
            "ticket_code": ticket.ticket_code,
            "order_id": ticket.order_id,
            "table_number": transition["table_number"],
            "status": ticket.status,
            "assigned_agent": transition["assigned_agent"],
            "station": transition["station"],
            "station_state": transition["station_state"],
            "table_state": transition["table_state"],
            "agent_state": transition["agent_state"],
        },
    )
    return ticket


# --- Kitchen Display System (KDS) Endpoints (Phase 5) ---
@app.get("/kds/queue")
def get_kds_queue(
    station: Optional[str] = None,
    include_completed: bool = False,
    db: Session = Depends(get_db),
):
    blackboard.initialize()
    snapshot = blackboard.get_snapshot()
    active_bb = snapshot.get("active_tickets", {})

    query = db.query(Ticket).order_by(Ticket.id.asc())
    if not include_completed:
        query = query.filter(Ticket.status != "COMPLETED")
    tickets = query.all()

    queue_items = []
    for ticket in tickets:
        bb_info = active_bb.get(ticket.ticket_code, {})
        ticket_station = bb_info.get("station")
        if station and ticket_station != station:
            continue

        order = ticket.order
        items = [
            {
                "menu_item_id": oi.menu_item_id,
                "name": oi.menu_item.name if oi.menu_item else f"Item {oi.menu_item_id}",
                "category": oi.menu_item.category if oi.menu_item else "Unknown",
                "quantity": oi.quantity,
            }
            for oi in (order.items if order else [])
        ]
        queue_items.append(
            {
                "ticket_id": ticket.id,
                "ticket_code": ticket.ticket_code,
                "order_id": ticket.order_id,
                "table_number": order.table_number if order else None,
                "status": ticket.status,
                "estimated_prep_mins": order.estimated_prep_mins if order else 0,
                "station": ticket_station,
                "assigned_agent": bb_info.get("assigned_agent", "UNASSIGNED"),
                "dispatch_state": bb_info.get("dispatch_state"),
                "items": items,
            }
        )

    redis_queue_depth = 0
    bb_client = blackboard._client()
    if bb_client is not None:
        try:
            redis_queue_depth = int(bb_client.llen(KITCHEN_QUEUE_KEY))
        except Exception:
            redis_queue_depth = 0

    return {
        "queue": queue_items,
        "count": len(queue_items),
        "redis_queue_depth": redis_queue_depth,
        "stations": snapshot.get("stations", {}),
    }


@app.post("/kds/tickets/{ticket_id}/dispatch")
def kds_dispatch_ticket(
    ticket_id: int,
    req: Optional[KDSDispatchRequest] = Body(default=None),
    db: Session = Depends(get_db),
):
    ticket = db.query(Ticket).filter(Ticket.id == ticket_id).first()
    if not ticket:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Ticket {ticket_id} not found",
        )

    station = req.station if req else None
    assigned_agent = req.assigned_agent if req else None
    if station and station not in DEFAULT_STATIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown kitchen station '{station}'",
        )

    transition = _apply_ticket_transition(
        db=db,
        ticket=ticket,
        new_status="PREPARING",
        assigned_agent=assigned_agent,
        station=station,
    )
    event_payload = {
        "action": "DISPATCHED",
        "ticket_id": ticket.id,
        "ticket_code": ticket.ticket_code,
        "order_id": ticket.order_id,
        "table_number": transition["table_number"],
        "status": ticket.status,
        "station": transition["station"],
        "assigned_agent": transition["assigned_agent"],
        "station_state": transition["station_state"],
        "agent_state": transition["agent_state"],
    }
    push_kds_event_to_redis(event_payload)
    record_event(
        db,
        event_type="KDS_DISPATCHED",
        entity_type="ticket",
        entity_id=ticket.ticket_code,
        details={
            "station": transition["station"],
            "assigned_agent": transition["assigned_agent"],
        },
    )
    manager.broadcast_sync("kds_dispatched", event_payload)
    return event_payload


@app.post("/kds/tickets/{ticket_id}/bump")
def kds_bump_ticket(
    ticket_id: int,
    req: Optional[KDSBumpRequest] = Body(default=None),
    db: Session = Depends(get_db),
):
    ticket = db.query(Ticket).filter(Ticket.id == ticket_id).first()
    if not ticket:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Ticket {ticket_id} not found",
        )

    previous_status = ticket.status
    next_status = KDS_NEXT_STATUS.get(previous_status)
    if not next_status:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Ticket {ticket.ticket_code} cannot be bumped from status '{previous_status}'",
        )

    station = req.station if req else None
    assigned_agent = req.assigned_agent if req else None
    transition = _apply_ticket_transition(
        db=db,
        ticket=ticket,
        new_status=next_status,
        assigned_agent=assigned_agent,
        station=station,
    )
    event_payload = {
        "action": "BUMPED",
        "ticket_id": ticket.id,
        "ticket_code": ticket.ticket_code,
        "order_id": ticket.order_id,
        "table_number": transition["table_number"],
        "previous_status": previous_status,
        "status": ticket.status,
        "station": transition["station"],
        "assigned_agent": transition["assigned_agent"],
        "station_state": transition["station_state"],
        "table_state": transition["table_state"],
        "agent_state": transition["agent_state"],
    }
    push_kds_event_to_redis(event_payload)
    record_event(
        db,
        event_type="KDS_BUMPED",
        entity_type="ticket",
        entity_id=ticket.ticket_code,
        details={
            "previous_status": previous_status,
            "status": ticket.status,
            "assigned_agent": transition["assigned_agent"],
        },
    )
    manager.broadcast_sync("kds_bumped", event_payload)
    return event_payload


# --- Analytics & Reporting Endpoints (Phase 6) ---
@app.get("/reports/summary")
def get_analytics_summary(db: Session = Depends(get_db)):
    blackboard.initialize()
    return build_analytics_summary(db, blackboard.get_snapshot())


@app.get("/reports/throughput")
def get_throughput_report(db: Session = Depends(get_db)):
    blackboard.initialize()
    return build_throughput_report(db, blackboard.get_snapshot())


@app.get("/reports/events", response_model=List[EventLogResponse])
def list_event_logs(
    limit: int = Query(50, ge=1, le=200),
    event_type: Optional[str] = None,
    db: Session = Depends(get_db),
):
    query = db.query(EventLog)
    if event_type:
        query = query.filter(EventLog.event_type == event_type)
    return query.order_by(EventLog.id.desc()).limit(limit).all()


# --- Blackboard & Swarm State Endpoints (SCRUM-10) ---
@app.get("/blackboard")
def read_blackboard():
    blackboard.initialize()
    return blackboard.get_snapshot()


@app.post("/blackboard/tick")
def step_blackboard_tick(req: TickAdvanceRequest):
    snapshot = blackboard.advance_tick(metrics=req.metrics or None)
    manager.broadcast_sync(
        "tick_advanced",
        {
            "tick": snapshot["meta"]["tick"],
            "meta": snapshot["meta"],
            "metrics": snapshot["metrics"],
        },
    )
    return snapshot


@app.post("/blackboard/agents")
def upsert_agent_state(agent: AgentStateUpdate):
    blackboard.initialize()
    raw_state = {
        "role": agent.role,
        "status": agent.status,
        "position": agent.position,
        "target_ticket": agent.target_ticket,
        "extra": agent.extra,
    }
    normalized_state = blackboard.update_agent_state(
        agent_id=agent.agent_id,
        state=raw_state,
    )
    manager.broadcast_sync(
        "agent_updated",
        {
            "agent_id": agent.agent_id,
            **normalized_state,
        },
    )
    return {"status": "ok", "agent_id": agent.agent_id, "agent_state": normalized_state}


# --- WebSocket Blackboard Channel (Phase 4) ---
@app.websocket("/ws/blackboard")
async def websocket_blackboard(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        blackboard.initialize()
        await manager.send_event(websocket, "blackboard_snapshot", blackboard.get_snapshot())
        while True:
            raw_message = await websocket.receive_text()
            trimmed = raw_message.strip().lower()
            if trimmed == "ping":
                await manager.send_event(websocket, "pong", {"status": "ok"})
            elif trimmed == "snapshot":
                await manager.send_event(websocket, "blackboard_snapshot", blackboard.get_snapshot())
            else:
                try:
                    parsed = json.loads(raw_message)
                except (ValueError, TypeError):
                    parsed = None
                if isinstance(parsed, dict):
                    msg_type = parsed.get("type")
                    if msg_type == "ping":
                        await manager.send_event(websocket, "pong", {"status": "ok"})
                    elif msg_type == "snapshot":
                        await manager.send_event(websocket, "blackboard_snapshot", blackboard.get_snapshot())
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        manager.disconnect(websocket)
