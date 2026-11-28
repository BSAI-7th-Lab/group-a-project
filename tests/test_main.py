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
    assert order_data["ticket"]["ticket_code"].startswith("TKT-")
    assert order_data["ticket"]["status"] == "PENDING"

    # 4. Update ticket status
    ticket_id = order_data["ticket"]["id"]
    status_res = client.patch(
        f"/tickets/{ticket_id}/status",
        json={"status": "PREPARING"},
    )
    assert status_res.status_code == 200
    assert status_res.json()["status"] == "PREPARING"