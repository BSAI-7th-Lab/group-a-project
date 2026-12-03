import asyncio
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from fastapi import WebSocket


def build_event_payload(event: str, data: Dict[str, Any]) -> Dict[str, Any]:
    """Build a canonical JSON envelope for WebSocket blackboard broadcasts."""
    return {
        "event": event,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "data": data,
    }


class ConnectionManager:
    """Manages active WebSocket subscribers and broadcasts real-time blackboard events."""

    def __init__(self) -> None:
        self.active_connections: List[WebSocket] = []
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    async def connect(self, websocket: WebSocket) -> None:
        """Accept an incoming WebSocket connection and register its running loop."""
        await websocket.accept()
        try:
            self._loop = asyncio.get_running_loop()
        except RuntimeError:
            self._loop = None
        if websocket not in self.active_connections:
            self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        """Remove a WebSocket connection safely without raising on missing entries."""
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def send_event(self, websocket: WebSocket, event: str, data: Dict[str, Any]) -> None:
        """Send a single JSON event to one client, disconnecting cleanly if sending fails."""
        payload = build_event_payload(event, data)
        try:
            await websocket.send_json(payload)
        except Exception:
            self.disconnect(websocket)

    async def broadcast(self, event: str, data: Dict[str, Any]) -> None:
        """Broadcast a JSON event to all connected clients, pruning dead sockets."""
        if not self.active_connections:
            return
        payload = build_event_payload(event, data)
        stale_connections: List[WebSocket] = []
        for connection in list(self.active_connections):
            try:
                await connection.send_json(payload)
            except Exception:
                stale_connections.append(connection)
        for stale in stale_connections:
            self.disconnect(stale)

    def broadcast_sync(self, event: str, data: Dict[str, Any]) -> None:
        """Thread-safe bridge allowing synchronous FastAPI endpoints to broadcast events."""
        if not self.active_connections or self._loop is None or not self._loop.is_running():
            return

        coro = self.broadcast(event, data)
        try:
            running_loop = asyncio.get_running_loop()
        except RuntimeError:
            running_loop = None

        if running_loop is self._loop:
            running_loop.create_task(coro)
            return

        future = asyncio.run_coroutine_threadsafe(coro, self._loop)
        try:
            future.result(timeout=2.0)
        except Exception:
            pass


manager = ConnectionManager()
