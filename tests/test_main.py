from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_read_root():
    response = client.get("/")
    assert response.status_code == 200
    assert response.json() == {"message": "Welcome to SwarmDining Backend"}


def test_health_check():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "healthy"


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