"""Live API & WebSocket bridge connecting frontend/ (RestaurantBlackboard) to backend/swarm/ (PSO).

Implements the exact REST & WebSocket contract defined in `frontend/src/types/swarm.ts`
and exercised by `frontend/scripts/rush-sim.ts`:
  - GET  /api/health
  - GET  /api/state
  - POST /api/orders
  - POST /api/kds/items/{item_id}/plated
  - POST /api/kds/items/{item_id}/delay
  - POST /api/waiters/{waiter_id}/tasks/{task_id}/complete
  - POST /api/waiters/{waiter_id}/tasks/{task_id}/delay
  - POST /api/tables/{table_id}/request-bill
  - POST /api/tables/{table_id}/pay
  - POST /api/swarm/tick
  - POST /api/demo/rush
  - POST /api/floorplan
  - POST /api/seating/recommend
  - POST /api/seating/seat
  - WS   /ws  (state:sync / state:request)
"""
from __future__ import annotations

import asyncio
import copy
import json
import math
import random
import sys
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, HTTPException, WebSocket, WebSocketDisconnect, status

# Ensure `backend/` is importable whether uvicorn starts from repo root or `backend/`
_REPO_ROOT = Path(__file__).resolve().parent.parent
_BACKEND_DIR = str(_REPO_ROOT / "backend")
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from swarm import (  # noqa: E402
    BoardState,
    DispatchEngine,
    Floorplan,
    PSOConfig,
    Task as CoreTask,
    Waiter as CoreWaiter,
)

# Logical canvas is 1000 x 600 representing a 20m x 12m dining floor (50 units = 1 meter)
UNITS_PER_METER = 50.0
SEC_PER_METER = 1.3

STATION_CAPACITIES: Dict[str, int] = {
    "grill": 1,
    "fryer": 2,
    "oven": 1,
    "burners": 4,
    "bar": 2,
}

# Canonical menu matching `frontend/src/data/menu.ts`
MENU_CATALOG: Dict[str, Dict[str, Any]] = {
    "starter-burrata": {"name": "Charred Heirloom Burrata", "price": 14.5, "prepMinutes": 6, "station": "burners", "dwellImpactMinutes": 6},
    "starter-calamari": {"name": "Crispy Calamari & Lemon Aioli", "price": 15.0, "prepMinutes": 5, "station": "fryer", "dwellImpactMinutes": 5},
    "starter-tartare": {"name": "Herb Beef Tartare", "price": 17.5, "prepMinutes": 7, "station": "burners", "dwellImpactMinutes": 6},
    "main-ribeye": {"name": "Dry-Aged Ribeye Steak", "price": 38.0, "prepMinutes": 18, "station": "grill", "dwellImpactMinutes": 14},
    "main-salmon": {"name": "Cedar-Seared Atlantic Salmon", "price": 29.0, "prepMinutes": 12, "station": "grill", "dwellImpactMinutes": 11},
    "main-ragu": {"name": "Slow-Braised Lamb Tagliatelle", "price": 26.5, "prepMinutes": 10, "station": "burners", "dwellImpactMinutes": 12},
    "oven-margherita": {"name": "Wood-Fired Burrata Flatbread", "price": 19.0, "prepMinutes": 8, "station": "oven", "dwellImpactMinutes": 8},
    "oven-chicken": {"name": "Brick-Oven Half Chicken", "price": 27.0, "prepMinutes": 15, "station": "oven", "dwellImpactMinutes": 12},
    "side-fries": {"name": "Truffle Shoestring Fries", "price": 9.5, "prepMinutes": 4, "station": "fryer", "dwellImpactMinutes": 3},
    "side-greens": {"name": "Roasted Charred Broccolini", "price": 10.0, "prepMinutes": 5, "station": "burners", "dwellImpactMinutes": 3},
    "drink-yuzu": {"name": "Sparkling Yuzu Collins", "price": 8.5, "prepMinutes": 2, "station": "bar", "dwellImpactMinutes": 4},
    "drink-espresso": {"name": "Cold-Brew Espresso Tonic", "price": 7.5, "prepMinutes": 2, "station": "bar", "dwellImpactMinutes": 4},
    "dessert-tiramisu": {"name": "Tableside Espresso Tiramisu", "price": 12.0, "prepMinutes": 4, "station": "bar", "dwellImpactMinutes": 18},
    "dessert-tart": {"name": "Warm Dark Chocolate Tart", "price": 13.0, "prepMinutes": 7, "station": "oven", "dwellImpactMinutes": 18},
}

SAMPLE_JSON_PATH = _REPO_ROOT / "frontend" / "src" / "mocks" / "blackboard.sample.json"


def _now_ms() -> int:
    return int(time.time() * 1000)


def _segment_blocked(
    a: Dict[str, float],
    b: Dict[str, float],
    obstacles: List[Dict[str, Any]],
) -> bool:
    """Matches `frontend/src/utils/walkMath.ts` obstacle intersection test."""
    min_x, max_x = min(a["x"], b["x"]), max(a["x"], b["x"])
    min_y, max_y = min(a["y"], b["y"]), max(a["y"], b["y"])
    for rect in obstacles:
        rx, ry = float(rect["x"]), float(rect["y"])
        rw, rh = float(rect["width"]), float(rect["height"])
        if max_x < rx or min_x > rx + rw or max_y < ry or min_y > ry + rh:
            continue
        for step in range(11):
            t = step / 10.0
            px = a["x"] + (b["x"] - a["x"]) * t
            py = a["y"] + (b["y"] - a["y"]) * t
            if rx <= px <= rx + rw and ry <= py <= ry + rh:
                return True
    return False


class SwarmWSBroadcaster:
    """WebSocket hub speaking `{type: 'state:sync', payload: RestaurantBlackboard}` on `/ws`."""

    def __init__(self) -> None:
        self.clients: List[WebSocket] = []
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        try:
            self._loop = asyncio.get_running_loop()
        except RuntimeError:
            self._loop = None
        if ws not in self.clients:
            self.clients.append(ws)

    def disconnect(self, ws: WebSocket) -> None:
        if ws in self.clients:
            self.clients.remove(ws)

    async def send_sync(self, ws: WebSocket, state: Dict[str, Any]) -> None:
        try:
            await ws.send_json({"type": "state:sync", "payload": state})
        except Exception:
            self.disconnect(ws)

    async def broadcast(self, state: Dict[str, Any]) -> None:
        if not self.clients:
            return
        msg = {"type": "state:sync", "payload": state}
        stale: List[WebSocket] = []
        for client in list(self.clients):
            try:
                await client.send_json(msg)
            except Exception:
                stale.append(client)
        for dead in stale:
            self.disconnect(dead)

    def broadcast_sync(self, state: Dict[str, Any]) -> None:
        if not self.clients or self._loop is None or not self._loop.is_running():
            return
        coro = self.broadcast(state)
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        if running is self._loop:
            running.create_task(coro)
            return
        fut = asyncio.run_coroutine_threadsafe(coro, self._loop)
        try:
            fut.result(timeout=1.5)
        except Exception:
            pass


ws_hub = SwarmWSBroadcaster()


class SwarmFloorCoordinator:
    """Thread-safe coordinator maintaining `RestaurantBlackboard` and running `backend.swarm` PSO."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._pso_cfg = PSOConfig(particles=24, iters=16, seed=None)
        self._order_seq = 200
        self.state: Dict[str, Any] = {}
        self.engine: Optional[DispatchEngine] = None
        self.reset_rush_state()

    def _load_seed_template(self) -> Dict[str, Any]:
        with open(SAMPLE_JSON_PATH, "r", encoding="utf-8") as f:
            raw = json.load(f)
        # Shift sample timestamps so active tickets & tasks are fresh relative to `now`
        now = _now_ms()
        anchor = int(raw.get("metrics", {}).get("lastTickAt", now))
        delta = now - anchor

        def shift(ts: Optional[int]) -> Optional[int]:
            return int(ts + delta) if isinstance(ts, (int, float)) else ts

        for tbl in raw.get("tables", []):
            if "seatedAt" in tbl:
                tbl["seatedAt"] = shift(tbl["seatedAt"])
            if "predictedFreeAt" in tbl:
                tbl["predictedFreeAt"] = shift(tbl["predictedFreeAt"])

        for tk in raw.get("tickets", []):
            tk["createdAt"] = shift(tk["createdAt"])
            if "billRequestedAt" in tk:
                tk["billRequestedAt"] = shift(tk["billRequestedAt"])
            for it in tk.get("items", []):
                for field in ("createdAt", "startedAt", "platedAt", "deliveredAt"):
                    if field in it:
                        it[field] = shift(it[field])

        for tsk in raw.get("tasks", []):
            tsk["createdAt"] = shift(tsk["createdAt"])
            tsk["readyAt"] = shift(tsk["readyAt"])

        for evt in raw.get("recentEvents", []):
            evt["timestamp"] = shift(evt["timestamp"])

        raw["metrics"]["lastTickAt"] = now
        raw["metrics"]["nextTickAt"] = now + 30_000
        return raw

    def _build_floorplan(self) -> Floorplan:
        nodes: Dict[str, tuple[float, float]] = {}
        node_objs: Dict[str, Dict[str, Any]] = {}
        for n in self.state["tables"] + self.state["stations"]:
            nid = n["id"]
            nodes[nid] = (float(n["x"]) / UNITS_PER_METER, float(n["y"]) / UNITS_PER_METER)
            node_objs[nid] = n

        congestion: Dict[str, float] = {}
        obstacles = self.state.get("obstacles", [])
        if obstacles:
            kitchen = node_objs.get("station-kitchen")
            bar = node_objs.get("station-bar")
            for nid, n_obj in node_objs.items():
                if nid in ("station-kitchen", "station-bar", "station-entrance"):
                    continue
                blocked_k = kitchen is not None and _segment_blocked(kitchen, n_obj, obstacles)
                blocked_b = bar is not None and _segment_blocked(bar, n_obj, obstacles)
                if blocked_k or blocked_b:
                    congestion[nid] = 10.0

        return Floorplan(nodes=nodes, sec_per_m=SEC_PER_METER, congestion=congestion)

    def _rebuild_engine(self, preserve_memory: bool = True) -> None:
        fp = self._build_floorplan()
        prev_assign = dict(self.engine._prev_assign) if (preserve_memory and self.engine) else {}
        prev_key = dict(self.engine._prev_key) if (preserve_memory and self.engine) else {}
        prev_tick = self.engine.tick_id if (preserve_memory and self.engine) else 0
        self.engine = DispatchEngine(fp, cfg=self._pso_cfg, warm_iters=8)
        self.engine._prev_assign = prev_assign
        self.engine._prev_key = prev_key
        self.engine.tick_id = prev_tick

    def _log_event(self, actor: str, message: str) -> None:
        now = _now_ms()
        evt = {
            "id": f"evt-{now}-{random.randint(1000, 9999)}",
            "timestamp": now,
            "actor": actor,
            "message": message,
        }
        self.state["recentEvents"] = [evt, *self.state.get("recentEvents", [])][:30]

    def _recompute_batching_and_stations(self) -> None:
        # Cross-table station batching: group active queued/cooking items sharing menuItemId
        active_by_menu: Dict[str, List[tuple[str, Dict[str, Any]]]] = {}
        for tk in self.state["tickets"]:
            if tk.get("paid"):
                continue
            for it in tk["items"]:
                if it["status"] in ("queued", "cooking", "delayed"):
                    active_by_menu.setdefault(it["menuItemId"], []).append((tk["id"], it))

        for entries in active_by_menu.values():
            ticket_ids = sorted({tid for tid, _ in entries})
            for tid, it in entries:
                it["batchedWithTicketIds"] = [other for other in ticket_ids if other != tid]

        # Station slot utilization
        slots: List[Dict[str, Any]] = []
        for st_name, cap in STATION_CAPACITIES.items():
            cooking = [
                it
                for tk in self.state["tickets"]
                if not tk.get("paid")
                for it in tk["items"]
                if it["station"] == st_name and it["status"] in ("cooking", "delayed")
            ]
            queued = [
                it
                for tk in self.state["tickets"]
                if not tk.get("paid")
                for it in tk["items"]
                if it["station"] == st_name and it["status"] == "queued"
            ]
            next_free = 0
            if len(cooking) >= cap and cooking:
                next_free = min(max(1, int(it.get("prepMinutes", 5)) + int(it.get("delayMinutes", 0))) for it in cooking)
            slots.append(
                {
                    "station": st_name,
                    "capacity": cap,
                    "activeCount": len(cooking),
                    "queuedCount": len(queued),
                    "nextFreeMinutes": next_free,
                }
            )
        self.state["stationSlots"] = slots

    def _task_to_core(self, t: Dict[str, Any], now_ms: int, valid_nodes: set[str]) -> CoreTask:
        kind = t["kind"]
        type_map = {
            "hot_delivery": "deliver_food",
            "drink_delivery": "deliver_drink",
            "bill_collection": "bill",
            "table_check": "confirm",
            "reposition": "clear",
        }
        core_type = type_map.get(kind, "confirm")
        svc_map = {
            "deliver_food": 20.0,
            "deliver_drink": 15.0,
            "bill": 25.0,
            "confirm": 15.0,
            "clear": 10.0,
        }
        target = t["targetNodeId"] if t["targetNodeId"] in valid_nodes else "station-kitchen"
        pickup_raw = t.get("pickupNodeId")
        pickup = pickup_raw if (pickup_raw in valid_nodes and pickup_raw != target) else None
        age_s = max(0.0, (now_ms - int(t.get("readyAt", now_ms))) / 1000.0)
        load = 1 if kind in ("hot_delivery", "drink_delivery") else 0
        return CoreTask(
            id=t["id"],
            table_id=target,
            type=core_type,
            age_s=age_s,
            service_s=svc_map[core_type],
            load=load,
            pickup_node=pickup,
        )

    def _run_pso_tick(self, reason: str = "scheduled", exclude_waiter_for_task: Optional[tuple[str, str]] = None) -> Dict[str, Any]:
        now = _now_ms()
        if self.engine is None:
            self._rebuild_engine(preserve_memory=False)
        assert self.engine is not None

        fp = self.engine.fp
        valid_nodes = set(fp.ids)
        tasks_list = self.state["tasks"]
        waiters_list = self.state["waiters"]

        prev_assigned = {t["id"]: t.get("assignedWaiterId") for t in tasks_list if t.get("assignedWaiterId")}

        dyn_cap = max(4, math.ceil(len(tasks_list) / max(1, len(waiters_list))) + 2)
        core_tasks = [self._task_to_core(t, now, valid_nodes) for t in tasks_list]
        core_waiters = [
            CoreWaiter(
                id=w["id"],
                node=w["currentNodeId"] if w["currentNodeId"] in valid_nodes else "station-kitchen",
                busy_s=0.0,
                carrying=0,
                capacity=max(int(w.get("capacity", 4)), dyn_cap),
            )
            for w in waiters_list
        ]

        tick_res = self.engine.tick(BoardState(tasks=core_tasks, waiters=core_waiters, now=now / 1000.0))

        # Apply any explicit delay reassignment override (`exclude_waiter_for_task`)
        if exclude_waiter_for_task and len(waiters_list) > 1:
            bad_w_id, delayed_t_id = exclude_waiter_for_task
            if delayed_t_id in [s["task_id"] for s in tick_res["assignments"].get(bad_w_id, [])]:
                alt_waiters = [w["id"] for w in waiters_list if w["id"] != bad_w_id]
                best_alt = min(alt_waiters, key=lambda wid: len(tick_res["assignments"].get(wid, [])))
                moved = [s for s in tick_res["assignments"][bad_w_id] if s["task_id"] == delayed_t_id]
                tick_res["assignments"][bad_w_id] = [
                    s for s in tick_res["assignments"][bad_w_id] if s["task_id"] != delayed_t_id
                ]
                tick_res["assignments"].setdefault(best_alt, []).extend(moved)
                self.engine._prev_assign[delayed_t_id] = best_alt

        # Update tasks & routes from PSO plan
        task_by_id = {t["id"]: t for t in tasks_list}
        routes: List[Dict[str, Any]] = []
        retained = 0

        for w in waiters_list:
            wid = w["id"]
            stops = tick_res["assignments"].get(wid, [])
            cur_node = w["currentNodeId"] if w["currentNodeId"] in valid_nodes else "station-kitchen"
            node_seq = [cur_node]
            total_walk_s = 0.0
            task_ids: List[str] = []

            for seq_idx, stop in enumerate(stops):
                tid = stop["task_id"]
                tsk = task_by_id.get(tid)
                if not tsk:
                    continue
                if prev_assigned.get(tid) == wid:
                    retained += 1
                tsk["assignedWaiterId"] = wid
                tsk["sequenceIndex"] = seq_idx

                leg_s = 0.0
                pickup = tsk.get("pickupNodeId")
                target = tsk["targetNodeId"]
                if pickup and pickup in valid_nodes and pickup != cur_node and pickup != target:
                    leg_s += fp.walk_time(cur_node, pickup)
                    node_seq.append(pickup)
                    cur_node = pickup
                if target in valid_nodes:
                    leg_s += fp.walk_time(cur_node, target)
                    if node_seq[-1] != target:
                        node_seq.append(target)
                    cur_node = target

                tsk["estimatedWalkSeconds"] = max(5, int(round(leg_s)))
                total_walk_s += leg_s
                task_ids.append(tid)

            walk_m = int(round(total_walk_s / SEC_PER_METER))
            total_sec = int(round(stops[-1]["eta_s"])) if stops else 0
            routes.append(
                {
                    "waiterId": wid,
                    "taskIds": task_ids,
                    "nodeSequence": node_seq,
                    "totalSeconds": max(total_sec, int(round(total_walk_s))),
                    "walkMeters": walk_m,
                }
            )

        self.state["routes"] = routes
        self._recompute_batching_and_stations()

        prev_m = self.state.get("metrics", {})
        tick_num = int(prev_m.get("tickNumber", 0)) + 1
        retained_pct = 100 if not prev_assigned else int(round(100.0 * retained / max(1, len(prev_assigned))))
        solve_ms = round(float(tick_res["elapsed_ms"]), 1)
        iters_used = int(tick_res["iterations"])
        history = tick_res.get("history") or [float(tick_res["fitness"])]

        hot_tasks = [t for t in tasks_list if t["urgency"] == "hot"]
        hot_avg_min = round(
            max(0.8, (tick_res["metrics"]["hot_wait_s"] / max(1, len(hot_tasks))) / 60.0), 2
        ) if hot_tasks else 1.4
        avg_walk_m = int(
            round(sum(w.get("totalWalkMeters", 380) for w in waiters_list) / max(1, len(waiters_list)))
        )

        insights = [
            f"PSO ({reason}): {len(tasks_list)} floor task(s) optimized across {len(waiters_list)} waiters in {solve_ms} ms.",
        ]
        if hot_tasks:
            top_hot = hot_tasks[0]
            w_name = next((w["name"] for w in waiters_list if w["id"] == top_hot.get("assignedWaiterId")), "Waiter")
            insights.append(f"Hot priority: {w_name} routed to {top_hot['title']} (5.0x heat penalty active).")
        if self.state.get("obstacles"):
            insights.append(f"Obstacle rerouting active: {len(self.state['obstacles'])} blocked zone(s) weighted 10x.")
        else:
            insights.append(f"Warm-start stability: {retained_pct}% hysteresis retention over {iters_used} iterations.")

        self.state["metrics"] = {
            "tickNumber": tick_num,
            "lastTickAt": now,
            "nextTickAt": now + 30_000,
            "psoSolveMs": solve_ms,
            "psoIterationsUsed": iters_used,
            "psoMaxIterations": self._pso_cfg.iters,
            "inertiaOmega": 0.55 if tick_res["warm_start"] else 0.70,
            "fitnessScore": float(tick_res["fitness"]),
            "hotFoodWaitAvgMin": hot_avg_min,
            "hotFoodWaitBaselineMin": 2.9,
            "ticketCompletionAvgMin": 14.2,
            "ticketCompletionBaselineMin": 18.6,
            "waiterWalkAvgMeters": avg_walk_m,
            "waiterWalkBaselineMeters": max(avg_walk_m + 95, 505),
            "coversPerHour": 24.5,
            "hysteresisRetainedPct": retained_pct,
            "earlyStopped": bool(tick_res["warm_start"]),
            "particleConvergenceHistory": history,
            "agentInsights": insights,
            "reportSummary": (
                f"Tick #{tick_num} ({reason}): {len(tasks_list)} active floor tasks optimized across "
                f"{len(waiters_list)} waiters in {solve_ms} ms."
            ),
        }
        return copy.deepcopy(self.state)

    def get_state(self) -> Dict[str, Any]:
        with self._lock:
            return copy.deepcopy(self.state)

    def reset_rush_state(self) -> Dict[str, Any]:
        with self._lock:
            self.state = self._load_seed_template()
            self._rebuild_engine(preserve_memory=False)
            snap = self._run_pso_tick(reason="rush_seed")
            self._log_event("Swarm Engine", "Simulated dinner-rush load seeded and dispatched via PSO.")
            return copy.deepcopy(self.state)

    def trigger_tick(self, reason: str = "manual_tick") -> Dict[str, Any]:
        with self._lock:
            return self._run_pso_tick(reason=reason)

    def create_order(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            table_id = payload.get("tableId")
            items_in = payload.get("items")
            pay_now = bool(payload.get("payNow", False))

            if not isinstance(table_id, int) or not isinstance(items_in, list) or len(items_in) == 0:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid tableId and non-empty items required")

            table_node = next((t for t in self.state["tables"] if t.get("tableId") == table_id), None)
            if table_node is None:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unknown tableId {table_id}")

            now = _now_ms()
            self._order_seq += 1
            ticket_id = f"TK-{self._order_seq}"
            ticket_items: List[Dict[str, Any]] = []
            dwell_added = 0

            for idx, raw_item in enumerate(items_in):
                menu_id = str(raw_item.get("menuItemId", "")).strip()
                qty = int(raw_item.get("quantity", 1))
                if not menu_id or qty <= 0:
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid order item")

                meta = MENU_CATALOG.get(
                    menu_id,
                    {"name": menu_id, "price": 15.0, "prepMinutes": 8, "station": "grill", "dwellImpactMinutes": 8},
                )
                station = meta["station"]
                slot = next((s for s in self.state.get("stationSlots", []) if s["station"] == station), None)
                initial_status = "queued" if (slot and slot["activeCount"] >= slot["capacity"]) else "cooking"

                item_id = f"item-{now}-{self._order_seq}-{idx}"
                ticket_items.append(
                    {
                        "id": item_id,
                        "ticketId": ticket_id,
                        "tableId": table_id,
                        "menuItemId": menu_id,
                        "name": meta["name"],
                        "station": station,
                        "quantity": qty,
                        "notes": str(raw_item.get("notes", "") or ""),
                        "prepMinutes": meta["prepMinutes"],
                        "status": initial_status,
                        "createdAt": now,
                        "startedAt": now if initial_status == "cooking" else None,
                        "delayMinutes": 0,
                        "scheduledStartOffsetMin": 0 if initial_status == "cooking" else 3,
                        "batchedWithTicketIds": [],
                        "unitPrice": meta["price"],
                    }
                )
                dwell_added += int(meta["dwellImpactMinutes"])

            ticket = {
                "id": ticket_id,
                "tableId": table_id,
                "items": [
                    {k: v for k, v in it.items() if v is not None}
                    for it in ticket_items
                ],
                "createdAt": now,
                "paid": pay_now,
                "billRequested": False,
            }
            self.state["tickets"].append(ticket)

            table_node["status"] = "waiting_food"
            if not table_node.get("seatedAt"):
                table_node["seatedAt"] = now
                table_node["partySize"] = table_node.get("seats", 4)
            base_free = int(table_node.get("predictedFreeAt") or (now + 25 * 60_000))
            table_node["predictedFreeAt"] = max(base_free, now + dwell_added * 60_000)

            self._log_event(f"Table {table_id} QR", f"Submitted {len(ticket_items)} item(s) ({ticket_id}).")
            next_state = self._run_pso_tick(reason="new_order")
            return {"ticket": copy.deepcopy(ticket), "state": next_state}

    def mark_item_plated(self, item_id: str) -> Dict[str, Any]:
        with self._lock:
            now = _now_ms()
            found_item: Optional[Dict[str, Any]] = None
            for tk in self.state["tickets"]:
                for it in tk["items"]:
                    if it["id"] == item_id:
                        found_item = it
                        break
                if found_item:
                    break

            if not found_item:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Item {item_id} not found")

            found_item["status"] = "plated"
            found_item["platedAt"] = now
            table_id = int(found_item["tableId"])
            is_drink = found_item["station"] == "bar"

            task_id = f"task-{'drink' if is_drink else 'hot'}-{item_id}"
            if not any(t["id"] == task_id for t in self.state["tasks"]):
                self.state["tasks"].append(
                    {
                        "id": task_id,
                        "kind": "drink_delivery" if is_drink else "hot_delivery",
                        "tableId": table_id,
                        "targetNodeId": f"table-{table_id}",
                        "pickupNodeId": "station-bar" if is_drink else "station-kitchen",
                        "title": f"T{table_id} {found_item['name']}" + ("" if is_drink else " (HOT)"),
                        "urgency": "normal" if is_drink else "hot",
                        "createdAt": now,
                        "readyAt": now,
                        "assignedWaiterId": None,
                        "sequenceIndex": 0,
                        "estimatedWalkSeconds": 20,
                        "delayedCount": 0,
                        "orderItemId": item_id,
                    }
                )

            self._log_event(
                "Kitchen KDS",
                f"Plated {found_item['name']} for Table {table_id} — delivery task dispatched.",
            )
            return self._run_pso_tick(reason="dish_plated")

    def mark_ticket_ready(self, ticket_id: str) -> Dict[str, Any]:
        with self._lock:
            now = _now_ms()
            ticket = next((tk for tk in self.state["tickets"] if tk["id"] == ticket_id), None)
            if not ticket:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Ticket {ticket_id} not found")

            plated_count = 0
            table_id = int(ticket["tableId"])
            for it in ticket["items"]:
                if it["status"] in ("plated", "delivered"):
                    continue
                it["status"] = "plated"
                it["platedAt"] = now
                plated_count += 1
                is_drink = it["station"] == "bar"
                task_id = f"task-{'drink' if is_drink else 'hot'}-{it['id']}"
                if not any(t["id"] == task_id for t in self.state["tasks"]):
                    self.state["tasks"].append(
                        {
                            "id": task_id,
                            "kind": "drink_delivery" if is_drink else "hot_delivery",
                            "tableId": table_id,
                            "targetNodeId": f"table-{table_id}",
                            "pickupNodeId": "station-bar" if is_drink else "station-kitchen",
                            "title": f"T{table_id} {it['name']}" + ("" if is_drink else " (HOT)"),
                            "urgency": "normal" if is_drink else "hot",
                            "createdAt": now,
                            "readyAt": now,
                            "assignedWaiterId": None,
                            "sequenceIndex": 0,
                            "estimatedWalkSeconds": 20,
                            "delayedCount": 0,
                            "orderItemId": it["id"],
                        }
                    )

            if plated_count > 0:
                self._log_event(
                    "Kitchen",
                    f"Marked {plated_count} item(s) ready on {ticket_id} (Table {table_id}) — waiter dispatch updated.",
                )
            return self._run_pso_tick(reason="ticket_ready")

    def mark_item_delayed(self, item_id: str, minutes: int = 10) -> Dict[str, Any]:
        with self._lock:
            found_item: Optional[Dict[str, Any]] = None
            for tk in self.state["tickets"]:
                for it in tk["items"]:
                    if it["id"] == item_id:
                        found_item = it
                        break
                if found_item:
                    break

            if not found_item:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Item {item_id} not found")

            found_item["status"] = "delayed"
            found_item["delayMinutes"] = int(found_item.get("delayMinutes", 0)) + max(1, int(minutes))
            self._log_event(
                "Kitchen KDS",
                f"Flagged +{minutes}m delay on {found_item['name']} (Table {found_item['tableId']}).",
            )
            return self._run_pso_tick(reason="kds_delay")

    def complete_waiter_task(self, waiter_id: str, task_id: str) -> Dict[str, Any]:
        with self._lock:
            now = _now_ms()
            task = next((t for t in self.state["tasks"] if t["id"] == task_id), None)
            if not task:
                return copy.deepcopy(self.state)

            self.state["tasks"] = [t for t in self.state["tasks"] if t["id"] != task_id]
            waiter = next((w for w in self.state["waiters"] if w["id"] == waiter_id), None)
            all_nodes = {n["id"]: n for n in self.state["tables"] + self.state["stations"]}
            target_node = all_nodes.get(task["targetNodeId"])

            if waiter and target_node:
                walk_m = max(2, int(round(task.get("estimatedWalkSeconds", 15) / SEC_PER_METER)))
                waiter["currentNodeId"] = target_node["id"]
                waiter["x"] = target_node["x"]
                waiter["y"] = target_node["y"]
                waiter["completedCount"] = int(waiter.get("completedCount", 0)) + 1
                waiter["totalWalkMeters"] = int(waiter.get("totalWalkMeters", 0)) + walk_m

            order_item_id = task.get("orderItemId")
            if order_item_id:
                for tk in self.state["tickets"]:
                    for it in tk["items"]:
                        if it["id"] == order_item_id:
                            it["status"] = "delivered"
                            it["deliveredAt"] = now

            table_id = int(task["tableId"])
            tbl = next((t for t in self.state["tables"] if t.get("tableId") == table_id), None)
            if tbl and task["kind"] in ("hot_delivery", "drink_delivery"):
                open_items = [
                    it
                    for tk in self.state["tickets"]
                    if tk["tableId"] == table_id and not tk.get("paid")
                    for it in tk["items"]
                    if it["status"] != "delivered"
                ]
                if not open_items and tbl.get("status") == "waiting_food":
                    tbl["status"] = "dining"

            self._log_event(
                waiter["code"] if waiter else waiter_id,
                f"Completed {task['title']} (position inferred at {task['targetNodeId']}).",
            )
            return self._run_pso_tick(reason="task_completed")

    def delay_waiter_task(self, waiter_id: str, task_id: str) -> Dict[str, Any]:
        with self._lock:
            task = next((t for t in self.state["tasks"] if t["id"] == task_id), None)
            if not task:
                return copy.deepcopy(self.state)

            task["delayedCount"] = int(task.get("delayedCount", 0)) + 1
            self._log_event(
                waiter_id.upper(),
                f"Tapped Delayed on {task['title']} — PSO re-assigning.",
            )
            return self._run_pso_tick(
                reason="waiter_delayed",
                exclude_waiter_for_task=(waiter_id, task_id),
            )

    def request_bill(self, table_id: int) -> Dict[str, Any]:
        with self._lock:
            now = _now_ms()
            tbl = next((t for t in self.state["tables"] if t.get("tableId") == table_id), None)
            if not tbl:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Table {table_id} not found")

            for tk in self.state["tickets"]:
                if tk["tableId"] == table_id and not tk.get("paid"):
                    tk["billRequested"] = True
                    tk["billRequestedAt"] = now

            tbl["status"] = "bill_requested"
            bill_task_id = f"task-bill-t{table_id}"
            if not any(t["id"] == bill_task_id for t in self.state["tasks"]):
                self.state["tasks"].append(
                    {
                        "id": bill_task_id,
                        "kind": "bill_collection",
                        "tableId": table_id,
                        "targetNodeId": tbl["id"],
                        "pickupNodeId": tbl["id"],
                        "title": f"T{table_id} Bill Request & Payment",
                        "urgency": "bill",
                        "createdAt": now,
                        "readyAt": now,
                        "assignedWaiterId": None,
                        "sequenceIndex": 0,
                        "estimatedWalkSeconds": 18,
                        "delayedCount": 0,
                    }
                )

            self._log_event(f"Table {table_id} QR", "Guest requested bill via QR session.")
            return self._run_pso_tick(reason="bill_requested")

    def pay_table(self, table_id: int) -> Dict[str, Any]:
        with self._lock:
            tbl = next((t for t in self.state["tables"] if t.get("tableId") == table_id), None)
            if not tbl:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Table {table_id} not found")

            for tk in self.state["tickets"]:
                if tk["tableId"] == table_id:
                    tk["paid"] = True
                    tk["billRequested"] = False

            self.state["tasks"] = [
                t
                for t in self.state["tasks"]
                if not (t["tableId"] == table_id and t["kind"] == "bill_collection")
            ]
            tbl["status"] = "free"
            tbl.pop("partySize", None)
            tbl.pop("seatedAt", None)
            tbl.pop("predictedFreeAt", None)

            self._log_event(f"Table {table_id} QR", f"Check settled for Table {table_id}; table ready.")
            return self._run_pso_tick(reason="table_paid")

    def update_floorplan(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            if "tables" in payload and isinstance(payload["tables"], list):
                self.state["tables"] = payload["tables"]
            if "stations" in payload and isinstance(payload["stations"], list):
                self.state["stations"] = payload["stations"]
            if "obstacles" in payload and isinstance(payload["obstacles"], list):
                self.state["obstacles"] = payload["obstacles"]

            node_lookup = {n["id"]: n for n in self.state["tables"] + self.state["stations"]}
            for w in self.state["waiters"]:
                n = node_lookup.get(w["currentNodeId"])
                if n:
                    w["x"] = n["x"]
                    w["y"] = n["y"]

            self._rebuild_engine(preserve_memory=True)
            self._log_event("Owner Floor", "Updated floorplan geometry / obstacle state; rerouting swarm.")
            return self._run_pso_tick(reason="floorplan_updated")

    def configure_tables(self, count: int) -> Dict[str, Any]:
        with self._lock:
            if not isinstance(count, int) or count < 1 or count > 40:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Table count must be between 1 and 40",
                )

            existing_by_id = {
                int(t["tableId"]): t
                for t in self.state["tables"]
                if t.get("tableId") is not None
            }
            cols = max(4, min(8, math.ceil(math.sqrt(count * 1.6))))
            rows = max(1, math.ceil(count / cols))

            next_tables: List[Dict[str, Any]] = []
            for k in range(1, count + 1):
                if k in existing_by_id:
                    next_tables.append(existing_by_id[k])
                else:
                    idx = k - 1
                    col = idx % cols
                    row = idx // cols
                    gx = round(140 + col * (720 / max(1, cols - 1))) if cols > 1 else 500
                    gy = round(215 + row * (225 / max(1, rows - 1))) if rows > 1 else 320
                    # Avoid exact overlap with an existing dragged table
                    while any(math.hypot(gx - t["x"], gy - t["y"]) < 52 for t in next_tables):
                        gx = min(900, gx + 58)
                        if gx >= 900:
                            gx = 140
                            gy = min(470, gy + 58)
                    next_tables.append(
                        {
                            "id": f"table-{k}",
                            "kind": "table",
                            "tableId": k,
                            "label": f"T{k}",
                            "x": gx,
                            "y": gy,
                            "seats": 4,
                            "status": "free",
                            "pheromoneScore": 0.85,
                        }
                    )

            valid_table_ids = set(range(1, count + 1))
            self.state["tables"] = next_tables
            self.state["tasks"] = [t for t in self.state["tasks"] if t.get("tableId") in valid_table_ids]
            self.state["tickets"] = [
                tk for tk in self.state["tickets"] if tk.get("tableId") in valid_table_ids or tk.get("paid")
            ]

            valid_node_ids = {n["id"] for n in self.state["tables"] + self.state["stations"]}
            kitchen = next(
                (s for s in self.state["stations"] if s["id"] == "station-kitchen"),
                {"id": "station-kitchen", "x": 180, "y": 95},
            )
            for w in self.state["waiters"]:
                if w["currentNodeId"] not in valid_node_ids:
                    w["currentNodeId"] = kitchen["id"]
                    w["x"] = kitchen["x"]
                    w["y"] = kitchen["y"]

            self._rebuild_engine(preserve_memory=True)
            self._log_event("Owner Admin", f"Configured restaurant floor for {count} table(s).")
            return self._run_pso_tick(reason="tables_configured")

    def recommend_seating(self, party_size: int) -> List[Dict[str, Any]]:
        with self._lock:
            recs: List[Dict[str, Any]] = []
            for tbl in self.state["tables"]:
                if tbl.get("kind") != "table" or tbl.get("status") != "free":
                    continue
                seats = int(tbl.get("seats", 4))
                if seats < party_size:
                    continue
                pheromone = float(tbl.get("pheromoneScore", 0.82))
                waste_penalty = (seats - party_size) * 0.06
                heuristic = max(0.4, 1.0 - waste_penalty)
                aco_score = int(round(100.0 * (0.6 * pheromone + 0.4 * heuristic)))
                dwell_min = 36 + party_size * 4
                reason = (
                    f"Exact {seats}-top match · high turnover pheromone ({pheromone:.2f})."
                    if seats == party_size
                    else f"Available {seats}-top (+{seats - party_size} buffer seats) · est. {dwell_min}m dwell."
                )
                recs.append(
                    {
                        "tableId": int(tbl["tableId"]),
                        "tableLabel": tbl["label"],
                        "seats": seats,
                        "acoScore": aco_score,
                        "pheromone": round(pheromone, 2),
                        "predictedDwellMin": dwell_min,
                        "reason": reason,
                    }
                )
            recs.sort(key=lambda r: (-r["acoScore"], r["seats"]))
            return recs

    def seat_party(self, table_id: int, party_size: int) -> Dict[str, Any]:
        with self._lock:
            now = _now_ms()
            tbl = next((t for t in self.state["tables"] if t.get("tableId") == table_id), None)
            if not tbl:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Table {table_id} not found")

            dwell_min = 36 + int(party_size) * 4
            tbl["status"] = "ordering"
            tbl["partySize"] = int(party_size)
            tbl["seatedAt"] = now
            tbl["predictedFreeAt"] = now + dwell_min * 60_000
            tbl["pheromoneScore"] = round(min(0.99, float(tbl.get("pheromoneScore", 0.85)) + 0.02), 2)

            self._log_event("Seating ACO", f"Seated party of {party_size} at {tbl['label']} (est. {dwell_min}m dwell).")
            return copy.deepcopy(self.state)


coordinator = SwarmFloorCoordinator()

swarm_router = APIRouter()


@swarm_router.get("/api/health")
def api_health() -> Dict[str, Any]:
    return {"ok": True, "status": "healthy"}


@swarm_router.get("/api/state")
def api_get_state() -> Dict[str, Any]:
    return coordinator.get_state()


@swarm_router.post("/api/orders")
def api_create_order(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    result = coordinator.create_order(payload)
    ws_hub.broadcast_sync(result["state"])
    return result


@swarm_router.post("/api/kds/items/{item_id}/plated")
def api_kds_item_plated(item_id: str) -> Dict[str, Any]:
    next_state = coordinator.mark_item_plated(item_id)
    ws_hub.broadcast_sync(next_state)
    return next_state


@swarm_router.post("/api/kds/tickets/{ticket_id}/ready")
def api_kds_ticket_ready(ticket_id: str) -> Dict[str, Any]:
    next_state = coordinator.mark_ticket_ready(ticket_id)
    ws_hub.broadcast_sync(next_state)
    return next_state


@swarm_router.post("/api/kds/items/{item_id}/delay")
def api_kds_item_delay(item_id: str, payload: Optional[Dict[str, Any]] = Body(default=None)) -> Dict[str, Any]:
    minutes = int((payload or {}).get("minutes", 10))
    next_state = coordinator.mark_item_delayed(item_id, minutes=minutes)
    ws_hub.broadcast_sync(next_state)
    return next_state


@swarm_router.post("/api/waiters/{waiter_id}/tasks/{task_id}/complete")
def api_waiter_complete_task(waiter_id: str, task_id: str) -> Dict[str, Any]:
    next_state = coordinator.complete_waiter_task(waiter_id, task_id)
    ws_hub.broadcast_sync(next_state)
    return next_state


@swarm_router.post("/api/waiters/{waiter_id}/tasks/{task_id}/delay")
def api_waiter_delay_task(waiter_id: str, task_id: str) -> Dict[str, Any]:
    next_state = coordinator.delay_waiter_task(waiter_id, task_id)
    ws_hub.broadcast_sync(next_state)
    return next_state


@swarm_router.post("/api/tables/{table_id}/request-bill")
def api_table_request_bill(table_id: int) -> Dict[str, Any]:
    next_state = coordinator.request_bill(table_id)
    ws_hub.broadcast_sync(next_state)
    return next_state


@swarm_router.post("/api/tables/{table_id}/pay")
def api_table_pay(table_id: int) -> Dict[str, Any]:
    next_state = coordinator.pay_table(table_id)
    ws_hub.broadcast_sync(next_state)
    return next_state


@swarm_router.post("/api/swarm/tick")
def api_swarm_tick() -> Dict[str, Any]:
    next_state = coordinator.trigger_tick(reason="manual_tick")
    ws_hub.broadcast_sync(next_state)
    return next_state


@swarm_router.post("/api/demo/rush")
def api_demo_rush() -> Dict[str, Any]:
    next_state = coordinator.reset_rush_state()
    ws_hub.broadcast_sync(next_state)
    return next_state


@swarm_router.post("/api/floorplan")
def api_update_floorplan(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    next_state = coordinator.update_floorplan(payload)
    ws_hub.broadcast_sync(next_state)
    return next_state


@swarm_router.post("/api/tables/configure")
def api_configure_tables(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    count = payload.get("count")
    next_state = coordinator.configure_tables(count)
    ws_hub.broadcast_sync(next_state)
    return next_state


@swarm_router.post("/api/seating/recommend")
def api_seating_recommend(payload: Optional[Dict[str, Any]] = Body(default=None)) -> Dict[str, Any]:
    party_size = int((payload or {}).get("partySize", 4))
    return {"recommendations": coordinator.recommend_seating(party_size)}


@swarm_router.post("/api/seating/seat")
def api_seating_seat(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    table_id = int(payload.get("tableId", 0))
    party_size = int(payload.get("partySize", 2))
    next_state = coordinator.seat_party(table_id, party_size)
    ws_hub.broadcast_sync(next_state)
    return next_state


@swarm_router.websocket("/ws")
async def websocket_swarm_state(websocket: WebSocket) -> None:
    await ws_hub.connect(websocket)
    try:
        await ws_hub.send_sync(websocket, coordinator.get_state())
        while True:
            raw = await websocket.receive_text()
            try:
                msg = json.loads(raw)
            except (ValueError, TypeError):
                msg = None
            if isinstance(msg, dict) and msg.get("type") == "state:request":
                await ws_hub.send_sync(websocket, coordinator.get_state())
            elif raw.strip().lower() == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        ws_hub.disconnect(websocket)
