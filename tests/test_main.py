import asyncio
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.blackboard import (
    STATION_POSITIONS,
    RedisBlackboard,
    blackboard,
    infer_table_position,
)
from app.celery_app import celery_app
from app.main import app
from app.tasks import (
    dispatch_ticket_task,
    notify_ticket_status_task,
    sync_blackboard_task,
)
from app.ws import manager

client = TestClient(app)


def test_read_root():
    response = client.get("/")
    assert response.status_code == 200
    assert response.json() == {"message": "Welcome to SwarmDining Backend"}


def test_health_check():
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "healthy"
    assert data["database"] == "connected"
    assert data["blackboard_mode"] in ("redis", "in_memory_fallback")
    assert "runtime" in data
    assert "X-Process-Time-Ms" in response.headers


def test_menu_and_order_ticket_flow():
    # 1. Create menu item
    menu_payload = {
        "name": "Zinger Burger",
        "category": "Fast Food",
        "price": 650.0,
        "prep_time_mins": 12,
        "is_available": True,
    }
    menu_res = client.post("/menu", json=menu_payload)
    assert menu_res.status_code == 201
    created_item = menu_res.json()
    assert created_item["name"] == "Zinger Burger"

    # 2. List menu items
    list_res = client.get("/menu")
    assert list_res.status_code == 200
    assert any(item["id"] == created_item["id"] for item in list_res.json())

    # 3. Create order & verify ticket generation
    order_payload = {
        "table_number": 4,
        "items": [{"menu_item_id": created_item["id"], "quantity": 2}],
    }
    order_res = client.post("/orders", json=order_payload)
    assert order_res.status_code == 201
    order_data = order_res.json()
    assert order_data["table_number"] == 4
    assert order_data["total_amount"] == 1300.0
    assert order_data["estimated_prep_mins"] == 12
    assert order_data["ticket"] is not None
    ticket_code = order_data["ticket"]["ticket_code"]
    assert ticket_code.startswith("TKT-")
    assert order_data["ticket"]["status"] == "PENDING"

    # 4. Verify blackboard reflects active ticket & occupied table
    bb_res = client.get("/blackboard")
    assert bb_res.status_code == 200
    bb_data = bb_res.json()
    assert ticket_code in bb_data["active_tickets"]
    assert bb_data["tables"]["table:4"]["status"] == "OCCUPIED"

    # 5. Update ticket status to PREPARING
    ticket_id = order_data["ticket"]["id"]
    status_res = client.patch(
        f"/tickets/{ticket_id}/status",
        json={"status": "PREPARING", "assigned_agent": "chef_1"},
    )
    assert status_res.status_code == 200
    assert status_res.json()["status"] == "PREPARING"

    # 6. Complete ticket & verify table becomes FREE
    done_res = client.patch(
        f"/tickets/{ticket_id}/status",
        json={"status": "COMPLETED"},
    )
    assert done_res.status_code == 200
    bb_after = client.get("/blackboard").json()
    assert ticket_code not in bb_after["active_tickets"]
    assert bb_after["tables"]["table:4"]["status"] == "FREE"


def test_blackboard_tick_and_agent_state():
    before = client.get("/blackboard").json()["meta"]["tick"]

    tick_res = client.post(
        "/blackboard/tick",
        json={"metrics": {"best_fitness": "0.94"}},
    )
    assert tick_res.status_code == 200
    tick_data = tick_res.json()
    assert tick_data["meta"]["tick"] == before + 1
    assert tick_data["metrics"]["best_fitness"] == "0.94"

    agent_res = client.post(
        "/blackboard/agents",
        json={
            "agent_id": "runner_1",
            "role": "runner",
            "status": "MOVING",
            "position": [12.5, 8.0],
            "target_ticket": "TKT-1001",
        },
    )
    assert agent_res.status_code == 200
    agents_snapshot = client.get("/blackboard").json()["agents"]
    assert agents_snapshot["runner_1"]["role"] == "runner"
    assert agents_snapshot["runner_1"]["target_ticket"] == "TKT-1001"
    assert agents_snapshot["runner_1"]["zone"] == "dining"


def test_blackboard_position_inference_on_transitions():
    bb = RedisBlackboard(host="127.0.0.1", port=63999)
    bb._client = lambda: None  # Force deterministic in-memory fallback

    bb.register_order_ticket(
        order_id=99,
        ticket_code="TKT-1099",
        table_number=3,
        prep_time_mins=10,
        total_amount=500.0,
    )

    prep_transition = bb.update_ticket_state(
        ticket_code="TKT-1099",
        status="PREPARING",
        assigned_agent="chef_grill_1",
    )
    assert prep_transition["station"] == "grill"
    snap_prep = bb.get_snapshot()
    assert snap_prep["stations"]["grill"]["status"] == "BUSY"
    assert snap_prep["stations"]["grill"]["active_jobs"] == 1
    assert snap_prep["agents"]["chef_grill_1"]["role"] == "chef"
    assert snap_prep["agents"]["chef_grill_1"]["status"] == "BUSY"
    assert snap_prep["agents"]["chef_grill_1"]["position"] == STATION_POSITIONS["grill"]
    assert snap_prep["agents"]["chef_grill_1"]["zone"] == "kitchen"
    assert snap_prep["agents"]["chef_grill_1"]["target_ticket"] == "TKT-1099"

    bb.update_ticket_state(ticket_code="TKT-1099", status="READY")
    snap_ready = bb.get_snapshot()
    assert snap_ready["stations"]["grill"]["status"] == "IDLE"
    assert snap_ready["stations"]["grill"]["active_jobs"] == 0
    assert snap_ready["agents"]["chef_grill_1"]["position"] == STATION_POSITIONS["assembly"]
    assert snap_ready["agents"]["chef_grill_1"]["zone"] == "assembly"

    bb.update_ticket_state(ticket_code="TKT-1099", status="COMPLETED")
    snap_done = bb.get_snapshot()
    assert "TKT-1099" not in snap_done["active_tickets"]
    assert snap_done["tables"]["table:3"]["status"] == "FREE"
    assert snap_done["agents"]["chef_grill_1"]["status"] == "IDLE"
    assert snap_done["agents"]["chef_grill_1"]["target_ticket"] is None
    assert snap_done["agents"]["chef_grill_1"]["position"] == infer_table_position(3)
    assert snap_done["agents"]["chef_grill_1"]["zone"] == "dining"
    assert snap_done["agents"]["chef_grill_1"]["extra"]["last_completed_ticket"] == "TKT-1099"

    inferred_agent = bb.update_agent_state(
        "runner_auto",
        {"role": "runner", "status": "MOVING", "target_ticket": "TKT-1099"},
    )
    assert inferred_agent["position"] == infer_table_position(3)
    assert inferred_agent["zone"] == "dining"


def test_websocket_blackboard_events_and_graceful_disconnect():
    menu_res = client.post(
        "/menu",
        json={
            "name": "Club Sandwich",
            "category": "Snacks",
            "price": 450.0,
            "prep_time_mins": 8,
            "is_available": True,
        },
    )
    assert menu_res.status_code == 201
    menu_item_id = menu_res.json()["id"]

    with client.websocket_connect("/ws/blackboard") as ws:
        initial = ws.receive_json()
        assert initial["event"] == "blackboard_snapshot"
        assert "tables" in initial["data"]

        ws.send_text("ping")
        pong = ws.receive_json()
        assert pong["event"] == "pong"

        order_res = client.post(
            "/orders",
            json={"table_number": 2, "items": [{"menu_item_id": menu_item_id, "quantity": 1}]},
        )
        assert order_res.status_code == 201
        order_data = order_res.json()
        ticket_id = order_data["ticket"]["id"]
        ticket_code = order_data["ticket"]["ticket_code"]

        order_event = ws.receive_json()
        assert order_event["event"] == "order_created"
        assert order_event["data"]["ticket_code"] == ticket_code
        assert order_event["data"]["table_number"] == 2

        status_res = client.patch(
            f"/tickets/{ticket_id}/status",
            json={"status": "PREPARING", "assigned_agent": "chef_2"},
        )
        assert status_res.status_code == 200

        ticket_event = ws.receive_json()
        assert ticket_event["event"] == "ticket_updated"
        assert ticket_event["data"]["ticket_code"] == ticket_code
        assert ticket_event["data"]["status"] == "PREPARING"
        assert ticket_event["data"]["agent_state"]["position"] == STATION_POSITIONS["grill"]

        tick_res = client.post("/blackboard/tick", json={"metrics": {"ws_test": "1"}})
        assert tick_res.status_code == 200
        tick_event = ws.receive_json()
        assert tick_event["event"] == "tick_advanced"
        assert tick_event["data"]["metrics"]["ws_test"] == "1"

        agent_res = client.post(
            "/blackboard/agents",
            json={
                "agent_id": "runner_ws",
                "role": "runner",
                "status": "IDLE",
                "position": [5.0, 5.0],
            },
        )
        assert agent_res.status_code == 200
        agent_event = ws.receive_json()
        assert agent_event["event"] == "agent_updated"
        assert agent_event["data"]["agent_id"] == "runner_ws"

    assert len(manager.active_connections) == 0

    class BrokenSocket:
        async def send_json(self, payload):
            raise RuntimeError("socket closed")

    broken = BrokenSocket()
    manager.active_connections.append(broken)  # type: ignore[arg-type]
    asyncio.run(manager.broadcast("tick_advanced", {"tick": 999}))
    assert broken not in manager.active_connections


def test_celery_tasks_and_enqueue_behavior():
    assert celery_app.main == "swarmdining"
    assert "app.tasks.dispatch_ticket_task" in celery_app.tasks
    assert "app.tasks.notify_ticket_status_task" in celery_app.tasks
    assert "app.tasks.sync_blackboard_task" in celery_app.tasks

    with patch.object(blackboard, "_client", return_value=None):
        blackboard.register_order_ticket(
            order_id=77,
            ticket_code="TKT-1077",
            table_number=7,
            prep_time_mins=9,
            total_amount=900.0,
        )
        dispatched = dispatch_ticket_task(
            ticket_id=77,
            ticket_code="TKT-1077",
            order_id=77,
            table_number=7,
            prep_time_mins=9,
        )
        assert dispatched["status"] == "dispatched"
        assert dispatched["ticket_code"] == "TKT-1077"

        notified = notify_ticket_status_task(
            ticket_id=77,
            ticket_code="TKT-1077",
            status="COMPLETED",
            table_number=7,
            assigned_agent="runner_7",
        )
        assert notified["status"] == "notified"
        assert notified["ticket_status"] == "COMPLETED"

        synced = sync_blackboard_task(metrics={"sync_source": "test"})
        assert synced["status"] == "synced"
        assert blackboard.get_snapshot()["metrics"]["sync_source"] == "test"

    menu_res = client.post(
        "/menu",
        json={
            "name": "Mint Margarita",
            "category": "Beverage",
            "price": 250.0,
            "prep_time_mins": 3,
            "is_available": True,
        },
    )
    assert menu_res.status_code == 201
    item_id = menu_res.json()["id"]

    with patch("app.main.dispatch_ticket_task.delay") as mock_dispatch_delay, patch(
        "app.main.notify_ticket_status_task.delay"
    ) as mock_notify_delay:
        order_res = client.post(
            "/orders",
            json={"table_number": 5, "items": [{"menu_item_id": item_id, "quantity": 1}]},
        )
        assert order_res.status_code == 201
        mock_dispatch_delay.assert_called_once()
        ticket_id = order_res.json()["ticket"]["id"]

        patch_res = client.patch(
            f"/tickets/{ticket_id}/status",
            json={"status": "READY", "assigned_agent": "runner_5"},
        )
        assert patch_res.status_code == 200
        mock_notify_delay.assert_called_once()

    with patch(
        "app.main.dispatch_ticket_task.delay",
        side_effect=ConnectionError("Redis broker offline"),
    ):
        resilient_order = client.post(
            "/orders",
            json={"table_number": 6, "items": [{"menu_item_id": item_id, "quantity": 2}]},
        )
        assert resilient_order.status_code == 201


def test_kds_queue_dispatch_and_bump_flow():
    menu_res = client.post(
        "/menu",
        json={
            "name": "Loaded Fries",
            "category": "Sides",
            "price": 350.0,
            "prep_time_mins": 7,
            "is_available": True,
        },
    )
    assert menu_res.status_code == 201
    item_id = menu_res.json()["id"]

    order_res = client.post(
        "/orders",
        json={"table_number": 8, "items": [{"menu_item_id": item_id, "quantity": 2}]},
    )
    assert order_res.status_code == 201
    ticket_id = order_res.json()["ticket"]["id"]
    ticket_code = order_res.json()["ticket"]["ticket_code"]

    queue_res = client.get("/kds/queue")
    assert queue_res.status_code == 200
    queue_data = queue_res.json()
    assert any(entry["ticket_code"] == ticket_code for entry in queue_data["queue"])

    bad_station = client.post(
        f"/kds/tickets/{ticket_id}/dispatch",
        json={"station": "unknown_station"},
    )
    assert bad_station.status_code == 400

    with client.websocket_connect("/ws/blackboard") as ws:
        _ = ws.receive_json()  # initial blackboard_snapshot

        dispatch_res = client.post(
            f"/kds/tickets/{ticket_id}/dispatch",
            json={"station": "fryer", "assigned_agent": "chef_fryer_1"},
        )
        assert dispatch_res.status_code == 200
        dispatch_data = dispatch_res.json()
        assert dispatch_data["status"] == "PREPARING"
        assert dispatch_data["station"] == "fryer"
        assert dispatch_data["agent_state"]["position"] == STATION_POSITIONS["fryer"]
        assert dispatch_data["agent_state"]["zone"] == "kitchen"

        ws_dispatched = ws.receive_json()
        assert ws_dispatched["event"] == "kds_dispatched"
        assert ws_dispatched["data"]["ticket_code"] == ticket_code

        filtered_queue = client.get("/kds/queue?station=fryer").json()
        assert any(entry["ticket_code"] == ticket_code for entry in filtered_queue["queue"])

        bump_ready = client.post(f"/kds/tickets/{ticket_id}/bump")
        assert bump_ready.status_code == 200
        assert bump_ready.json()["previous_status"] == "PREPARING"
        assert bump_ready.json()["status"] == "READY"
        assert ws.receive_json()["event"] == "kds_bumped"

        bump_done = client.post(f"/kds/tickets/{ticket_id}/bump")
        assert bump_done.status_code == 200
        assert bump_done.json()["previous_status"] == "READY"
        assert bump_done.json()["status"] == "COMPLETED"
        assert bump_done.json()["table_state"]["status"] == "FREE"
        assert ws.receive_json()["event"] == "kds_bumped"

    already_done = client.post(f"/kds/tickets/{ticket_id}/bump")
    assert already_done.status_code == 400


def test_analytics_reports_and_runtime_metrics():
    summary_res = client.get("/reports/summary")
    assert summary_res.status_code == 200
    summary = summary_res.json()
    assert summary["orders"]["total_orders"] >= 1
    assert summary["tickets"]["total_tickets"] >= 1
    assert "table_utilization" in summary
    assert "station_throughput" in summary
    assert len(summary["top_menu_items"]) >= 1

    throughput_res = client.get("/reports/throughput")
    assert throughput_res.status_code == 200
    throughput = throughput_res.json()
    assert len(throughput["tables"]) >= 1
    assert "stations" in throughput

    events_res = client.get("/reports/events?limit=20")
    assert events_res.status_code == 200
    events = events_res.json()
    assert len(events) >= 1

    bumped_events = client.get("/reports/events?event_type=KDS_BUMPED").json()
    assert all(evt["event_type"] == "KDS_BUMPED" for evt in bumped_events)

    metrics_res = client.get("/metrics")
    assert metrics_res.status_code == 200
    metrics = metrics_res.json()
    assert metrics["runtime"]["total_requests"] >= 1
    assert "blackboard_tick" in metrics
