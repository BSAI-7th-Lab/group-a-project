from datetime import datetime
from typing import List, Optional
from pydantic import BaseModel, ConfigDict, Field


# --- Menu Schemas ---
class MenuItemCreate(BaseModel):
    name: str = Field(..., min_length=1)
    category: str = "Main"
    price: float = Field(..., gt=0)
    prep_time_mins: int = Field(default=10, ge=1)
    is_available: bool = True


class MenuItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    category: str
    price: float
    prep_time_mins: int
    is_available: bool


# --- Order Schemas ---
class OrderItemInput(BaseModel):
    menu_item_id: int
    quantity: int = Field(default=1, ge=1)


class OrderCreate(BaseModel):
    table_number: int = Field(..., ge=1)
    items: List[OrderItemInput] = Field(..., min_length=1)


class OrderItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    menu_item_id: int
    quantity: int
    unit_price: float


class TicketResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    ticket_code: str
    order_id: int
    status: str
    created_at: datetime


class OrderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    table_number: int
    status: str
    total_amount: float
    estimated_prep_mins: int
    created_at: datetime
    items: List[OrderItemResponse]
    ticket: Optional[TicketResponse] = None


class TicketStatusUpdate(BaseModel):
    status: str = Field(..., pattern="^(PENDING|PREPARING|READY|COMPLETED)$")