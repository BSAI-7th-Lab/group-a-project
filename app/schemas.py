from datetime import datetime
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, ConfigDict, Field


class MenuItemCreate(BaseModel):
    name: str
    category: str
    price: float
    prep_time_mins: int
    is_available: bool = True


class MenuItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    category: str
    price: float
    prep_time_mins: int
    is_available: bool


class OrderItemInput(BaseModel):
    menu_item_id: int
    quantity: int = Field(gt=0)


class OrderCreate(BaseModel):
    table_number: int = Field(gt=0)
    items: List[OrderItemInput] = Field(min_length=1)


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


class OrderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    table_number: int
    status: str
    total_amount: float
    estimated_prep_mins: int
    items: List[OrderItemResponse] = []
    ticket: Optional[TicketResponse] = None


class TicketStatusUpdate(BaseModel):
    status: str
    assigned_agent: Optional[str] = None


class AgentStateUpdate(BaseModel):
    agent_id: str
    role: str = "worker"
    status: str = "IDLE"
    position: Optional[List[float]] = None
    target_ticket: Optional[str] = None
    extra: Dict[str, Any] = Field(default_factory=dict)


class TickAdvanceRequest(BaseModel):
    metrics: Dict[str, Any] = Field(default_factory=dict)


class KDSDispatchRequest(BaseModel):
    station: Optional[str] = None
    assigned_agent: Optional[str] = None


class KDSBumpRequest(BaseModel):
    station: Optional[str] = None
    assigned_agent: Optional[str] = None


class EventLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_type: str
    entity_type: str
    entity_id: str
    details: str
    created_at: datetime
