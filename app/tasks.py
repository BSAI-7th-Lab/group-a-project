from datetime import datetime, timezone
import logging
from typing import Any, Dict, Optional

from app.blackboard import blackboard
from app.celery_app import celery_app

logger = logging.getLogger(__name__)


def enqueue_task(task: Any, *args: Any, **kwargs: Any) -> Optional[Any]:
    """Enqueue a Celery task safely without breaking sync flows if broker/Redis is down."""
    is_mocked = hasattr(getattr(task, "delay", None), "assert_called")
    if not is_mocked and not celery_app.conf.task_always_eager and blackboard._client() is None:
        logger.debug("Celery task %s skipped (Redis broker unreachable)", getattr(task, "name", task))
        return None
    try:
        return task.delay(*args, **kwargs)
    except Exception as exc:
        logger.debug("Celery task %s skipped (broker unavailable): %s", getattr(task, "name", task), exc)
        return None


@celery_app.task(name="app.tasks.dispatch_ticket_task")
def dispatch_ticket_task(
    ticket_id: int,
    ticket_code: str,
    order_id: int,
    table_number: int,
    prep_time_mins: int = 0,
) -> Dict[str, Any]:
    """Asynchronously mark a newly created kitchen ticket as dispatched on the blackboard."""
    dispatch_info = blackboard.mark_ticket_dispatched(ticket_code)
    return {
        "status": "dispatched",
        "ticket_id": ticket_id,
        "ticket_code": ticket_code,
        "order_id": order_id,
        "table_number": table_number,
        "prep_time_mins": prep_time_mins,
        "dispatched_at": dispatch_info["dispatched_at"],
    }


@celery_app.task(name="app.tasks.notify_ticket_status_task")
def notify_ticket_status_task(
    ticket_id: int,
    ticket_code: str,
    status: str,
    table_number: Optional[int] = None,
    assigned_agent: Optional[str] = None,
) -> Dict[str, Any]:
    """Process asynchronous ticket lifecycle notifications and blackboard state sync."""
    now = datetime.now(timezone.utc).isoformat()
    blackboard.update_ticket_state(
        ticket_code=ticket_code,
        status=status,
        table_number=table_number,
        assigned_agent=assigned_agent,
    )
    return {
        "status": "notified",
        "ticket_id": ticket_id,
        "ticket_code": ticket_code,
        "ticket_status": status,
        "table_number": table_number,
        "assigned_agent": assigned_agent,
        "notified_at": now,
    }


@celery_app.task(name="app.tasks.sync_blackboard_task")
def sync_blackboard_task(metrics: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Periodic or triggered blackboard synchronization task."""
    now = datetime.now(timezone.utc).isoformat()
    payload = {"last_sync_at": now}
    if metrics:
        payload.update(metrics)
    blackboard.record_metrics(payload)
    snapshot = blackboard.get_snapshot()
    return {
        "status": "synced",
        "tick": snapshot["meta"]["tick"],
        "active_tickets": len(snapshot["active_tickets"]),
        "synced_at": now,
    }
