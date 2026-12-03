import json
import logging
from typing import Any, Dict, List, Optional
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import EventLog, MenuItem, Order, OrderItem, Ticket

logger = logging.getLogger("swarmdining.events")


def record_event(
    db: Session,
    event_type: str,
    entity_type: str,
    entity_id: Any,
    details: Optional[Dict[str, Any]] = None,
) -> None:
    """Persist a structured domain event to SQLAlchemy EventLog and application logs."""
    payload = details or {}
    logger.info("%s %s=%s details=%s", event_type, entity_type, entity_id, payload)
    try:
        entry = EventLog(
            event_type=event_type,
            entity_type=entity_type,
            entity_id=str(entity_id),
            details=json.dumps(payload),
        )
        db.add(entry)
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.warning("Failed to persist EventLog (%s): %s", event_type, exc)


def build_analytics_summary(db: Session, snapshot: Dict[str, Any]) -> Dict[str, Any]:
    """Aggregate order volume, prep times, ticket completion, and blackboard utilization."""
    total_orders = db.query(func.count(Order.id)).scalar() or 0
    total_revenue = float(db.query(func.coalesce(func.sum(Order.total_amount), 0.0)).scalar() or 0.0)
    avg_prep = float(db.query(func.coalesce(func.avg(Order.estimated_prep_mins), 0.0)).scalar() or 0.0)
    avg_order_val = (total_revenue / total_orders) if total_orders > 0 else 0.0

    order_status_rows = (
        db.query(Order.status, func.count(Order.id))
        .group_by(Order.status)
        .all()
    )
    orders_by_status = {row_status: count for row_status, count in order_status_rows}

    total_tickets = db.query(func.count(Ticket.id)).scalar() or 0
    ticket_status_rows = (
        db.query(Ticket.status, func.count(Ticket.id))
        .group_by(Ticket.status)
        .all()
    )
    tickets_by_status = {row_status: count for row_status, count in ticket_status_rows}
    completed_tickets = tickets_by_status.get("COMPLETED", 0)
    completion_rate = round(completed_tickets / total_tickets, 4) if total_tickets > 0 else 0.0

    top_item_rows = (
        db.query(
            MenuItem.id,
            MenuItem.name,
            func.coalesce(func.sum(OrderItem.quantity), 0).label("qty"),
            func.coalesce(func.sum(OrderItem.quantity * OrderItem.unit_price), 0.0).label("rev"),
        )
        .join(OrderItem, OrderItem.menu_item_id == MenuItem.id)
        .group_by(MenuItem.id, MenuItem.name)
        .order_by(func.sum(OrderItem.quantity).desc())
        .limit(5)
        .all()
    )
    top_menu_items: List[Dict[str, Any]] = [
        {
            "menu_item_id": item_id,
            "name": name,
            "total_quantity": int(qty),
            "total_revenue": round(float(rev), 2),
        }
        for item_id, name, qty, rev in top_item_rows
    ]

    tables = snapshot.get("tables", {})
    occupied_tables = sum(1 for t in tables.values() if t.get("status") == "OCCUPIED")
    total_tables = len(tables)
    free_tables = total_tables - occupied_tables
    utilization_rate = round(occupied_tables / total_tables, 4) if total_tables > 0 else 0.0

    return {
        "orders": {
            "total_orders": total_orders,
            "total_revenue": round(total_revenue, 2),
            "avg_order_value": round(avg_order_val, 2),
            "avg_estimated_prep_mins": round(avg_prep, 2),
            "orders_by_status": orders_by_status,
        },
        "tickets": {
            "total_tickets": total_tickets,
            "tickets_by_status": tickets_by_status,
            "completion_rate": completion_rate,
        },
        "top_menu_items": top_menu_items,
        "table_utilization": {
            "total_tables": total_tables,
            "occupied": occupied_tables,
            "free": free_tables,
            "utilization_rate": utilization_rate,
        },
        "station_throughput": snapshot.get("stations", {}),
        "blackboard_tick": snapshot.get("meta", {}).get("tick", 0),
    }


def build_throughput_report(db: Session, snapshot: Dict[str, Any]) -> Dict[str, Any]:
    """Build per-table order throughput and kitchen station/agent load report."""
    table_rows = (
        db.query(
            Order.table_number,
            func.count(Order.id).label("order_count"),
            func.coalesce(func.sum(Order.total_amount), 0.0).label("revenue"),
        )
        .group_by(Order.table_number)
        .order_by(Order.table_number.asc())
        .all()
    )
    bb_tables = snapshot.get("tables", {})
    table_throughput = [
        {
            "table_number": table_num,
            "order_count": int(order_count),
            "total_revenue": round(float(revenue), 2),
            "current_status": bb_tables.get(f"table:{table_num}", {}).get("status", "UNKNOWN"),
        }
        for table_num, order_count, revenue in table_rows
    ]

    agents = snapshot.get("agents", {})
    return {
        "tables": table_throughput,
        "stations": snapshot.get("stations", {}),
        "agent_count": len(agents),
        "agents": agents,
        "metrics": snapshot.get("metrics", {}),
    }
