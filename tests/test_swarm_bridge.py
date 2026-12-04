"""Integration tests verifying the `/api/*` & `/ws` bridge between `frontend` and `backend/swarm`."""
from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_api_health_and_initial_state():
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["ok"] is True

    state_res = client.get("/api/state")
    assert state_res.status_code == 200
    state = state_res.json()
    for required_key in (
        "tables",
        "stations",
        "obstacles",
        "waiters",
        "tickets",
        "tasks",
        "routes",
        "stationSlots",
        "metrics",
        "recentEvents",
    ):
        assert required_key in state
    assert state["metrics"]["psoSolveMs"] < 500
    assert len(state["particleConvergenceHistory"] if "particleConvergenceHistory" in state else state["metrics"]["particleConvergenceHistory"]) >= 1


def test_full_frontend_swarm_loop_and_websocket():
    # Reset to clean rush state
    rush = client.post("/api/demo/rush")
    assert rush.status_code == 200

    with client.websocket_connect("/ws") as ws:
        initial_msg = ws.receive_json()
        assert initial_msg["type"] == "state:sync"
        assert "tables" in initial_msg["payload"]

        ws.send_json({"type": "state:request"})
        requested_msg = ws.receive_json()
        assert requested_msg["type"] == "state:sync"

        # 1. Invalid order rejected with 400
        bad = client.post("/api/orders", json={"tableId": 999, "items": []})
        assert bad.status_code == 400

        # 2. Valid customer QR order
        order_res = client.post(
            "/api/orders",
            json={
                "tableId": 5,
                "items": [{"menuItemId": "main-ribeye", "quantity": 1, "notes": "Medium rare"}],
            },
        )
        assert order_res.status_code == 200
        order_data = order_res.json()
        ticket = order_data["ticket"]
        item_id = ticket["items"][0]["id"]

        sync_after_order = ws.receive_json()
        assert sync_after_order["type"] == "state:sync"

        # 3. KDS marks item delayed, then plated -> generates HOT delivery task & runs PSO
        delayed_state = client.post(f"/api/kds/items/{item_id}/delay", json={"minutes": 5})
        assert delayed_state.status_code == 200
        _ = ws.receive_json()

        plated_state = client.post(f"/api/kds/items/{item_id}/plated")
        assert plated_state.status_code == 200
        _ = ws.receive_json()
        tasks = plated_state.json()["tasks"]
        created_task = next(t for t in tasks if t.get("orderItemId") == item_id)
        assert created_task["urgency"] == "hot"
        assert created_task["assignedWaiterId"] is not None

        # 4. Waiter taps Delayed -> reassigned / flagged
        w_id = created_task["assignedWaiterId"]
        after_delay = client.post(f"/api/waiters/{w_id}/tasks/{created_task['id']}/delay").json()
        _ = ws.receive_json()
        reassigned = next(t for t in after_delay["tasks"] if t["id"] == created_task["id"])
        assert reassigned["delayedCount"] >= 1
        assert reassigned["assignedWaiterId"] != w_id

        # 5. Waiter taps Done -> task completed & waiter position inferred at table-5
        new_w_id = reassigned["assignedWaiterId"]
        after_done = client.post(f"/api/waiters/{new_w_id}/tasks/{created_task['id']}/complete").json()
        _ = ws.receive_json()
        assert not any(t["id"] == created_task["id"] for t in after_done["tasks"])
        waiter_obj = next(w for w in after_done["waiters"] if w["id"] == new_w_id)
        assert waiter_obj["currentNodeId"] == "table-5"

        # 6. Bill request & payment flow
        after_bill = client.post("/api/tables/5/request-bill").json()
        _ = ws.receive_json()
        assert any(t["tableId"] == 5 and t["kind"] == "bill_collection" for t in after_bill["tasks"])

        after_pay = client.post("/api/tables/5/pay").json()
        _ = ws.receive_json()
        assert not any(tk["tableId"] == 5 and not tk["paid"] for tk in after_pay["tickets"])

        # 7. Floorplan obstacle drop & ACO seating recommendation
        obs_state = client.post(
            "/api/floorplan",
            json={
                "obstacles": [
                    {"id": "obs-1", "label": "Blocked Aisle", "x": 300, "y": 150, "width": 140, "height": 80, "reason": "Party"}
                ]
            },
        ).json()
        _ = ws.receive_json()
        assert len(obs_state["obstacles"]) == 1

        recs = client.post("/api/seating/recommend", json={"partySize": 4}).json()
        assert "recommendations" in recs
        if recs["recommendations"]:
            chosen_table = recs["recommendations"][0]["tableId"]
            seated = client.post("/api/seating/seat", json={"tableId": chosen_table, "partySize": 4}).json()
            _ = ws.receive_json()
            tbl = next(t for t in seated["tables"] if t["tableId"] == chosen_table)
            assert tbl["status"] == "ordering"


def test_table_count_configuration_and_ticket_ready_dispatch():
    client.post("/api/demo/rush")

    # Reject invalid table counts
    assert client.post("/api/tables/configure", json={"count": 0}).status_code == 400
    assert client.post("/api/tables/configure", json={"count": 99}).status_code == 400

    # Expand floor to 12 tables
    expanded = client.post("/api/tables/configure", json={"count": 12})
    assert expanded.status_code == 200
    assert len(expanded.json()["tables"]) == 12

    # Place a multi-item order at newly created Table 12
    order_res = client.post(
        "/api/orders",
        json={
            "tableId": 12,
            "items": [
                {"menuItemId": "main-salmon", "quantity": 1},
                {"menuItemId": "drink-yuzu", "quantity": 2},
            ],
        },
    )
    assert order_res.status_code == 200
    ticket_id = order_res.json()["ticket"]["id"]

    # Mark entire ticket Ready from simplified Kitchen view -> dispatches waiter tasks
    ready_res = client.post(f"/api/kds/tickets/{ticket_id}/ready")
    assert ready_res.status_code == 200
    ready_state = ready_res.json()
    t12_tasks = [t for t in ready_state["tasks"] if t["tableId"] == 12]
    assert len(t12_tasks) == 2
    assert all(t["assignedWaiterId"] is not None for t in t12_tasks)

    # Shrink floor to 6 tables -> cleans up Table 12 tasks cleanly
    shrunk = client.post("/api/tables/configure", json={"count": 6})
    assert shrunk.status_code == 200
    shrunk_state = shrunk.json()
    assert len(shrunk_state["tables"]) == 6
    assert all(t["tableId"] <= 6 for t in shrunk_state["tasks"])

