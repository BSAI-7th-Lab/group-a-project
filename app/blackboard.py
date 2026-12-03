from datetime import datetime, timezone
import json
import os
import time
from typing import Any, Dict, List, Optional
import redis


REDIS_URL = os.getenv("REDIS_URL")
REDIS_HOST = os.getenv("REDIS_HOST", "127.0.0.1")
REDIS_PORT = int(os.getenv("REDIS_PORT", "6379"))


class BlackboardKeys:
    """Canonical Redis key schema for the SwarmDining State Blackboard (SCRUM-10)."""

    PREFIX = "swarmdining:bb"
    META = f"{PREFIX}:meta"
    TABLES = f"{PREFIX}:tables"
    STATIONS = f"{PREFIX}:stations"
    AGENTS = f"{PREFIX}:agents"
    ACTIVE_TICKETS = f"{PREFIX}:active_tickets"
    METRICS = f"{PREFIX}:metrics"

    @classmethod
    def ticket(cls, ticket_code: str) -> str:
        return f"{cls.PREFIX}:ticket:{ticket_code}"


DEFAULT_STATIONS = {
    "grill": {"status": "IDLE", "active_jobs": 0, "capacity": 4},
    "fryer": {"status": "IDLE", "active_jobs": 0, "capacity": 4},
    "beverage": {"status": "IDLE", "active_jobs": 0, "capacity": 6},
    "assembly": {"status": "IDLE", "active_jobs": 0, "capacity": 5},
}

STATION_POSITIONS: Dict[str, List[float]] = {
    "grill": [2.0, 2.0],
    "fryer": [5.0, 2.0],
    "beverage": [8.0, 2.0],
    "assembly": [5.0, 5.0],
}


def infer_table_position(table_number: int) -> List[float]:
    """Infer deterministic 2D floorplan coordinates [x, y] for a dining table."""
    index = max(0, int(table_number) - 1)
    col = index % 5
    row = index // 5
    return [round(2.0 + col * 3.0, 2), round(9.0 + row * 3.5, 2)]


def infer_agent_role(agent_id: str, existing_role: Optional[str] = None) -> str:
    """Infer an agent's role from existing blackboard state or identifier naming."""
    if existing_role:
        return existing_role
    lowered = agent_id.lower()
    if any(token in lowered for token in ("chef", "cook", "grill", "fryer")):
        return "chef"
    if any(token in lowered for token in ("runner", "server", "waiter")):
        return "runner"
    return "worker"


def infer_station_name(
    assigned_agent: Optional[str] = None,
    station: Optional[str] = None,
) -> str:
    """Infer target kitchen station from explicit hint or assigned agent identifier."""
    if station and station in STATION_POSITIONS:
        return station
    if assigned_agent:
        lowered = assigned_agent.lower()
        for station_name in STATION_POSITIONS:
            if station_name in lowered:
                return station_name
        if "chef" in lowered or "cook" in lowered:
            return "grill"
    return "assembly"


def infer_zone_from_position(position: Optional[List[float]]) -> str:
    """Infer logical restaurant zone ('kitchen', 'assembly', or 'dining') from 2D coordinates."""
    if not position or len(position) < 2:
        return "assembly"
    y_coord = float(position[1])
    if y_coord < 4.5:
        return "kitchen"
    if y_coord < 7.5:
        return "assembly"
    return "dining"


class RedisBlackboard:
    """Shared-memory blackboard over Redis for orders, tickets, tables, stations & swarm agents."""

    def __init__(
        self,
        host: str = REDIS_HOST,
        port: int = REDIS_PORT,
        redis_url: Optional[str] = REDIS_URL,
    ):
        self.host = host
        self.port = port
        self.redis_url = redis_url if (host == REDIS_HOST and port == REDIS_PORT) else None
        self._fallback_hashes: Dict[str, Dict[str, str]] = {}
        self._fallback_sets: Dict[str, set] = {}
        self._unavailable_until: float = 0.0

    def _client(self) -> Optional[redis.Redis]:
        if time.monotonic() < self._unavailable_until:
            return None
        try:
            if self.redis_url:
                client = redis.Redis.from_url(
                    self.redis_url,
                    decode_responses=True,
                    socket_connect_timeout=0.2,
                    socket_timeout=0.2,
                )
            else:
                client = redis.Redis(
                    host=self.host,
                    port=self.port,
                    decode_responses=True,
                    socket_connect_timeout=0.2,
                    socket_timeout=0.2,
                )
            client.ping()
            self._unavailable_until = 0.0
            return client
        except Exception:
            self._unavailable_until = time.monotonic() + 2.0
            return None

    def _hset(self, key: str, mapping: Dict[str, Any]) -> None:
        encoded = {
            k: json.dumps(v) if isinstance(v, (dict, list)) else str(v)
            for k, v in mapping.items()
        }
        client = self._client()
        if client:
            client.hset(key, mapping=encoded)
        else:
            self._fallback_hashes.setdefault(key, {}).update(encoded)

    def _hgetall(self, key: str) -> Dict[str, str]:
        client = self._client()
        if client:
            return client.hgetall(key)
        return dict(self._fallback_hashes.get(key, {}))

    def _sadd(self, key: str, member: str) -> None:
        client = self._client()
        if client:
            client.sadd(key, member)
        else:
            self._fallback_sets.setdefault(key, set()).add(member)

    def _srem(self, key: str, member: str) -> None:
        client = self._client()
        if client:
            client.srem(key, member)
        else:
            self._fallback_sets.setdefault(key, set()).discard(member)

    def _smembers(self, key: str) -> List[str]:
        client = self._client()
        if client:
            return sorted(client.smembers(key))
        return sorted(self._fallback_sets.get(key, set()))

    def initialize(self, num_tables: int = 10) -> Dict[str, Any]:
        """Seed initial blackboard state if not already present."""
        now = datetime.now(timezone.utc).isoformat()
        meta = self._hgetall(BlackboardKeys.META)
        if not meta:
            self._hset(
                BlackboardKeys.META,
                {
                    "tick": 0,
                    "status": "READY",
                    "num_tables": num_tables,
                    "updated_at": now,
                },
            )

        existing_tables = self._hgetall(BlackboardKeys.TABLES)
        if not existing_tables:
            tables_map = {
                f"table:{i}": {"status": "FREE", "order_id": None, "ticket_code": None}
                for i in range(1, num_tables + 1)
            }
            self._hset(BlackboardKeys.TABLES, tables_map)

        existing_stations = self._hgetall(BlackboardKeys.STATIONS)
        if not existing_stations:
            self._hset(BlackboardKeys.STATIONS, DEFAULT_STATIONS)

        return self.get_snapshot()

    def register_order_ticket(
        self,
        order_id: int,
        ticket_code: str,
        table_number: int,
        prep_time_mins: int,
        total_amount: float,
    ) -> None:
        """Write a newly created order & ticket onto the blackboard."""
        now = datetime.now(timezone.utc).isoformat()
        self.initialize()

        self._hset(
            BlackboardKeys.ticket(ticket_code),
            {
                "ticket_code": ticket_code,
                "order_id": order_id,
                "table_number": table_number,
                "status": "PENDING",
                "prep_time_mins": prep_time_mins,
                "total_amount": total_amount,
                "assigned_agent": "UNASSIGNED",
                "station_job_active": "0",
                "updated_at": now,
            },
        )
        self._sadd(BlackboardKeys.ACTIVE_TICKETS, ticket_code)
        self._hset(
            BlackboardKeys.TABLES,
            {
                f"table:{table_number}": {
                    "status": "OCCUPIED",
                    "order_id": order_id,
                    "ticket_code": ticket_code,
                }
            },
        )
        self._hset(BlackboardKeys.META, {"updated_at": now})

    def _adjust_station_load(self, station_name: str, delta: int) -> Optional[Dict[str, Any]]:
        """Increment or decrement active_jobs on a station and update its status."""
        raw_stations = self._hgetall(BlackboardKeys.STATIONS)
        if station_name not in raw_stations:
            return None

        station_data = json.loads(raw_stations[station_name])
        next_jobs = max(0, int(station_data.get("active_jobs", 0)) + delta)
        station_data["active_jobs"] = next_jobs
        station_data["status"] = "BUSY" if next_jobs > 0 else "IDLE"
        self._hset(BlackboardKeys.STATIONS, {station_name: station_data})
        return station_data

    def infer_transition_updates(
        self,
        ticket_code: str,
        status: str,
        existing_ticket: Dict[str, str],
        table_number: Optional[int] = None,
        assigned_agent: Optional[str] = None,
        station: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Infer station, table, and agent position/status updates for a ticket transition."""
        resolved_table = table_number
        if resolved_table is None and str(existing_ticket.get("table_number", "")).isdigit():
            resolved_table = int(existing_ticket["table_number"])

        raw_agent = assigned_agent if assigned_agent is not None else existing_ticket.get("assigned_agent")
        effective_agent = raw_agent if raw_agent and raw_agent != "UNASSIGNED" else None

        resolved_station = station or existing_ticket.get("station") or infer_station_name(effective_agent, station)
        was_station_active = existing_ticket.get("station_job_active") == "1"
        previous_station = existing_ticket.get("station") or resolved_station

        ticket_extras: Dict[str, Any] = {}
        station_state: Optional[Dict[str, Any]] = None

        if status == "PREPARING":
            if not was_station_active:
                station_state = self._adjust_station_load(resolved_station, 1)
            ticket_extras["station"] = resolved_station
            ticket_extras["station_job_active"] = "1"
        elif status in ("READY", "COMPLETED"):
            if was_station_active:
                station_state = self._adjust_station_load(previous_station, -1)
            ticket_extras["station_job_active"] = "0"

        table_state: Optional[Dict[str, Any]] = None
        if status == "COMPLETED":
            self._srem(BlackboardKeys.ACTIVE_TICKETS, ticket_code)
            if resolved_table is not None:
                table_state = {"status": "FREE", "order_id": None, "ticket_code": None}
                self._hset(BlackboardKeys.TABLES, {f"table:{resolved_table}": table_state})
        elif resolved_table is not None:
            raw_tables = self._hgetall(BlackboardKeys.TABLES)
            table_key = f"table:{resolved_table}"
            existing_table = json.loads(raw_tables[table_key]) if table_key in raw_tables else {}
            order_id = existing_table.get("order_id")
            if order_id is None and str(existing_ticket.get("order_id", "")).isdigit():
                order_id = int(existing_ticket["order_id"])
            table_state = {
                "status": "OCCUPIED",
                "order_id": order_id,
                "ticket_code": ticket_code,
                "prep_stage": status,
            }
            self._hset(BlackboardKeys.TABLES, {table_key: table_state})

        inferred_agent_state: Optional[Dict[str, Any]] = None
        if effective_agent:
            raw_agents = self._hgetall(BlackboardKeys.AGENTS)
            existing_agent = json.loads(raw_agents[effective_agent]) if effective_agent in raw_agents else {}
            role = infer_agent_role(effective_agent, existing_agent.get("role"))
            extra = dict(existing_agent.get("extra") or {})

            if status == "PREPARING":
                position = list(STATION_POSITIONS.get(resolved_station, STATION_POSITIONS["assembly"]))
                agent_status = "BUSY"
                target_ticket: Optional[str] = ticket_code
                extra["station"] = resolved_station
            elif status == "READY":
                position = list(STATION_POSITIONS["assembly"])
                agent_status = "MOVING" if role == "runner" else "READY"
                target_ticket = ticket_code
                extra["station"] = "assembly"
            elif status == "COMPLETED":
                position = (
                    infer_table_position(resolved_table)
                    if resolved_table is not None
                    else list(STATION_POSITIONS["assembly"])
                )
                agent_status = "IDLE"
                target_ticket = None
                extra["last_completed_ticket"] = ticket_code
                if resolved_table is not None:
                    extra["last_table"] = resolved_table
            else:
                position = existing_agent.get("position") or list(
                    STATION_POSITIONS.get(resolved_station, STATION_POSITIONS["assembly"])
                )
                agent_status = "ASSIGNED"
                target_ticket = ticket_code

            inferred_agent_state = {
                "role": role,
                "status": agent_status,
                "position": position,
                "zone": infer_zone_from_position(position),
                "target_ticket": target_ticket,
                "extra": extra,
            }
            self.update_agent_state(effective_agent, inferred_agent_state)

        return {
            "ticket_extras": ticket_extras,
            "table_number": resolved_table,
            "assigned_agent": effective_agent,
            "station": resolved_station,
            "station_state": station_state,
            "table_state": table_state,
            "agent_state": inferred_agent_state,
        }

    def update_ticket_state(
        self,
        ticket_code: str,
        status: str,
        table_number: Optional[int] = None,
        assigned_agent: Optional[str] = None,
        station: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Sync ticket lifecycle updates and inferred entity states to the blackboard."""
        self.initialize()
        now = datetime.now(timezone.utc).isoformat()
        existing_ticket = self._hgetall(BlackboardKeys.ticket(ticket_code))

        inferred = self.infer_transition_updates(
            ticket_code=ticket_code,
            status=status,
            existing_ticket=existing_ticket,
            table_number=table_number,
            assigned_agent=assigned_agent,
            station=station,
        )

        updates: Dict[str, Any] = {
            "status": status,
            "updated_at": now,
            **inferred["ticket_extras"],
        }
        if assigned_agent is not None:
            updates["assigned_agent"] = assigned_agent

        self._hset(BlackboardKeys.ticket(ticket_code), updates)
        self._hset(BlackboardKeys.META, {"updated_at": now})

        return {
            "ticket_code": ticket_code,
            "status": status,
            "table_number": inferred["table_number"],
            "assigned_agent": inferred["assigned_agent"],
            "station": inferred["station"],
            "station_state": inferred["station_state"],
            "table_state": inferred["table_state"],
            "agent_state": inferred["agent_state"],
        }

    def advance_tick(self, metrics: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """Increment simulation tick counter and store optional swarm metrics."""
        self.initialize()
        now = datetime.now(timezone.utc).isoformat()
        meta = self._hgetall(BlackboardKeys.META)
        next_tick = int(meta.get("tick", 0)) + 1

        self._hset(
            BlackboardKeys.META,
            {"tick": next_tick, "status": "RUNNING", "updated_at": now},
        )
        if metrics:
            self._hset(BlackboardKeys.METRICS, metrics)

        return self.get_snapshot()

    def update_agent_state(self, agent_id: str, state: Dict[str, Any]) -> Dict[str, Any]:
        """Publish swarm agent state with inferred coordinates and zone when omitted."""
        self.initialize()
        normalized = dict(state)
        position = normalized.get("position")
        if position is None:
            target_ticket = normalized.get("target_ticket")
            ticket_data = self._hgetall(BlackboardKeys.ticket(target_ticket)) if target_ticket else {}
            if ticket_data.get("status") == "COMPLETED" and str(ticket_data.get("table_number", "")).isdigit():
                position = infer_table_position(int(ticket_data["table_number"]))
            elif ticket_data.get("status") == "READY":
                position = list(STATION_POSITIONS["assembly"])
            elif ticket_data.get("station") in STATION_POSITIONS:
                position = list(STATION_POSITIONS[ticket_data["station"]])
            else:
                position = list(STATION_POSITIONS[infer_station_name(agent_id)])
            normalized["position"] = position
        normalized.setdefault("zone", infer_zone_from_position(position))
        self._hset(BlackboardKeys.AGENTS, {agent_id: normalized})
        self._hset(BlackboardKeys.META, {"updated_at": datetime.now(timezone.utc).isoformat()})
        return normalized

    def mark_ticket_dispatched(self, ticket_code: str) -> Dict[str, Any]:
        """Record async Celery dispatch metadata for a ticket on the blackboard."""
        self.initialize()
        now = datetime.now(timezone.utc).isoformat()
        self._hset(
            BlackboardKeys.ticket(ticket_code),
            {"dispatch_state": "DISPATCHED", "dispatched_at": now},
        )
        self._hset(BlackboardKeys.META, {"updated_at": now})
        return {"ticket_code": ticket_code, "dispatch_state": "DISPATCHED", "dispatched_at": now}

    def record_metrics(self, metrics: Dict[str, Any]) -> None:
        """Merge metric key-value pairs onto the blackboard metrics hash."""
        self.initialize()
        if metrics:
            self._hset(BlackboardKeys.METRICS, metrics)
        self._hset(BlackboardKeys.META, {"updated_at": datetime.now(timezone.utc).isoformat()})

    def get_snapshot(self) -> Dict[str, Any]:
        """Return full structured state of the Redis blackboard."""
        meta = self._hgetall(BlackboardKeys.META)
        raw_tables = self._hgetall(BlackboardKeys.TABLES)
        raw_stations = self._hgetall(BlackboardKeys.STATIONS)
        raw_agents = self._hgetall(BlackboardKeys.AGENTS)
        raw_metrics = self._hgetall(BlackboardKeys.METRICS)
        active_codes = self._smembers(BlackboardKeys.ACTIVE_TICKETS)

        tables = {k: json.loads(v) for k, v in sorted(raw_tables.items())}
        stations = {k: json.loads(v) for k, v in sorted(raw_stations.items())}
        agents = {k: json.loads(v) for k, v in sorted(raw_agents.items())}
        tickets = {
            code: self._hgetall(BlackboardKeys.ticket(code)) for code in active_codes
        }

        return {
            "meta": {
                "tick": int(meta.get("tick", 0)),
                "status": meta.get("status", "UNINITIALIZED"),
                "updated_at": meta.get("updated_at"),
            },
            "tables": tables,
            "stations": stations,
            "active_tickets": tickets,
            "agents": agents,
            "metrics": raw_metrics,
        }


blackboard = RedisBlackboard()
