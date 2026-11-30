from datetime import datetime, timezone
import json
import os
from typing import Any, Dict, List, Optional
import redis


REDIS_HOST = os.getenv("REDIS_HOST", "redis")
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


class RedisBlackboard:
    """Shared-memory blackboard over Redis for orders, tickets, tables, stations & swarm agents."""

    def __init__(self, host: str = REDIS_HOST, port: int = REDIS_PORT):
        self.host = host
        self.port = port
        self._fallback_hashes: Dict[str, Dict[str, str]] = {}
        self._fallback_sets: Dict[str, set] = {}

    def _client(self) -> Optional[redis.Redis]:
        try:
            client = redis.Redis(
                host=self.host,
                port=self.port,
                decode_responses=True,
                socket_connect_timeout=1,
            )
            client.ping()
            return client
        except Exception:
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

    def update_ticket_state(
        self,
        ticket_code: str,
        status: str,
        table_number: Optional[int] = None,
        assigned_agent: Optional[str] = None,
    ) -> None:
        """Sync ticket lifecycle updates to the blackboard."""
        now = datetime.now(timezone.utc).isoformat()
        updates: Dict[str, Any] = {"status": status, "updated_at": now}
        if assigned_agent is not None:
            updates["assigned_agent"] = assigned_agent

        self._hset(BlackboardKeys.ticket(ticket_code), updates)

        if status == "COMPLETED":
            self._srem(BlackboardKeys.ACTIVE_TICKETS, ticket_code)
            if table_number is not None:
                self._hset(
                    BlackboardKeys.TABLES,
                    {
                        f"table:{table_number}": {
                            "status": "FREE",
                            "order_id": None,
                            "ticket_code": None,
                        }
                    },
                )
        self._hset(BlackboardKeys.META, {"updated_at": now})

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

    def update_agent_state(self, agent_id: str, state: Dict[str, Any]) -> None:
        """Publish swarm agent state (position, role, target_ticket) to blackboard."""
        self._hset(BlackboardKeys.AGENTS, {agent_id: state})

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