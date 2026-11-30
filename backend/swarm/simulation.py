"""Headless synthetic rush-hour simulation runner.

Simulates dynamic floor operations over multiple ticks (e.g. 15 tasks, 5 waiters),
evolving task completions, new task arrivals, and waiter movements.
Outputs convergence history and comprehensive performance metrics to JSON.
"""
from __future__ import annotations

import argparse
import json
import random
import time
from dataclasses import asdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .dummy import make_floorplan
from .floorplan import Floorplan
from .models import BoardState, Task, Waiter, Weights
from .pso import PSOConfig
from .tick import DispatchEngine


class RushHourSimulation:
    def __init__(
        self,
        floorplan: Optional[Floorplan] = None,
        n_initial_tasks: int = 15,
        n_waiters: int = 5,
        seed: int = 42,
        arrival_rate_per_min: float = 8.0,
        tick_interval_s: float = 30.0,
        weights: Weights = Weights(),
        pso_cfg: PSOConfig = PSOConfig(),
    ):
        self.fp = floorplan or make_floorplan()
        self.n_initial_tasks = n_initial_tasks
        self.n_waiters = n_waiters
        self.seed = seed
        self.arrival_rate_per_min = arrival_rate_per_min
        self.tick_interval_s = tick_interval_s
        self.weights = weights
        self.pso_cfg = pso_cfg
        self.rng = random.Random(seed)

        self.tables = [n for n in self.fp.ids if n.startswith("T")]
        self.stations = ["kitchen_pass", "bar", "entrance"]
        self.types = ["deliver_food"] * 5 + ["deliver_drink"] * 3 + ["bill"] * 3 + ["confirm", "clear"]
        self.svc_times = {"deliver_food": 20.0, "deliver_drink": 15.0, "bill": 40.0, "confirm": 15.0, "clear": 25.0}

        self.engine = DispatchEngine(self.fp, cfg=self.pso_cfg, weights=self.weights)
        self.current_time = 1_700_000_000.0
        self.task_counter = 0

        self.active_tasks: Dict[str, Task] = {}
        self.waiter_states: Dict[str, Waiter] = {}
        self._init_state()

    def _create_task(self, age_s: float = 0.0) -> Task:
        self.task_counter += 1
        t_id = f"task_{self.task_counter}"
        ty = self.rng.choice(self.types)
        table = self.rng.choice(self.tables)
        pickup = "kitchen_pass" if ty == "deliver_food" else ("bar" if ty == "deliver_drink" else None)
        return Task(
            id=t_id,
            table_id=table,
            type=ty,
            age_s=age_s,
            service_s=self.svc_times[ty],
            load=0 if ty == "clear" else 1,
            pickup_node=pickup,
        )

    def _init_state(self):
        self.engine.reset()
        self.task_counter = 0
        self.active_tasks = {}
        for _ in range(self.n_initial_tasks):
            t = self._create_task(age_s=self.rng.uniform(0.0, 60.0))
            self.active_tasks[t.id] = t

        all_nodes = self.stations + self.tables
        self.waiter_states = {
            f"W{j+1}": Waiter(
                id=f"W{j+1}",
                node=self.rng.choice(all_nodes),
                busy_s=0.0,
                carrying=0,
                capacity=4,
            )
            for j in range(self.n_waiters)
        }

    def step(self) -> Dict[str, Any]:
        """Execute a single simulation step (one 30s tick cycle)."""
        current_board = BoardState(
            tasks=list(self.active_tasks.values()),
            waiters=list(self.waiter_states.values()),
            now=self.current_time,
        )

        tick_output = self.engine.tick(current_board)

        completed_tasks: List[str] = []
        new_waiter_states: Dict[str, Waiter] = {}

        # Progress execution for the duration of tick_interval_s
        for w_id, waiter in self.waiter_states.items():
            assigned_stops = tick_output["assignments"].get(w_id, [])
            simulated_pos = waiter.node
            simulated_busy = max(0.0, waiter.busy_s - self.tick_interval_s)

            if simulated_busy == 0.0 and assigned_stops:
                first_stop = assigned_stops[0]
                t_id = first_stop["task_id"]
                completed_tasks.append(t_id)
                simulated_pos = first_stop["table_id"]
                simulated_busy = 0.0

            new_waiter_states[w_id] = Waiter(
                id=w_id,
                node=simulated_pos,
                busy_s=simulated_busy,
                carrying=0,
                capacity=waiter.capacity,
            )

        self.waiter_states = new_waiter_states

        for t_id in completed_tasks:
            self.active_tasks.pop(t_id, None)

        for t_id, task in list(self.active_tasks.items()):
            self.active_tasks[t_id] = Task(
                id=task.id,
                table_id=task.table_id,
                type=task.type,
                age_s=task.age_s + self.tick_interval_s,
                service_s=task.service_s,
                load=task.load,
                pickup_node=task.pickup_node,
            )

        # Poisson-like arrival of new tasks during the tick
        expected_arrivals = self.arrival_rate_per_min * (self.tick_interval_s / 60.0)
        n_arrivals = sum(1 for _ in range(int(expected_arrivals * 2)) if self.rng.random() < 0.5)
        for _ in range(n_arrivals):
            new_task = self._create_task(age_s=0.0)
            self.active_tasks[new_task.id] = new_task

        self.current_time += self.tick_interval_s

        step_telemetry = {
            "tick_id": tick_output["tick_id"],
            "timestamp": tick_output["ts"],
            "warm_start": tick_output["warm_start"],
            "elapsed_ms": tick_output["elapsed_ms"],
            "fitness": tick_output["fitness"],
            "iterations": tick_output["iterations"],
            "evaluations": tick_output["evaluations"],
            "metrics": tick_output["metrics"],
            "active_tasks_count": len(self.active_tasks),
            "completed_in_tick": len(completed_tasks),
            "arrivals_in_tick": n_arrivals,
            "assignments": tick_output["assignments"],
        }
        return step_telemetry

    def run(self, ticks: int = 10) -> Dict[str, Any]:
        """Run simulation over multiple ticks and collect time-series metrics."""
        self._init_state()
        history: List[Dict[str, Any]] = []

        for _ in range(ticks):
            history.append(self.step())

        summary = {
            "total_ticks": ticks,
            "seed": self.seed,
            "n_waiters": self.n_waiters,
            "initial_tasks": self.n_initial_tasks,
            "final_active_tasks": len(self.active_tasks),
            "avg_tick_elapsed_ms": round(sum(h["elapsed_ms"] for h in history) / ticks, 2),
            "min_tick_elapsed_ms": round(min(h["elapsed_ms"] for h in history), 2),
            "max_tick_elapsed_ms": round(max(h["elapsed_ms"] for h in history), 2),
            "avg_fitness": round(sum(h["fitness"] for h in history) / ticks, 2),
            "avg_hot_wait_s": round(sum(h["metrics"]["hot_wait_s"] for h in history) / ticks, 2),
            "avg_walk_s": round(sum(h["metrics"]["walk_s"] for h in history) / ticks, 2),
            "avg_completion_s": round(sum(h["metrics"]["completion_s"] for h in history) / ticks, 2),
            "ticks": history,
        }
        return summary


def run_simulation(
    ticks: int = 10,
    n_tasks: int = 15,
    n_waiters: int = 5,
    seed: int = 42,
    output_path: Optional[str] = None,
) -> Dict[str, Any]:
    sim = RushHourSimulation(n_initial_tasks=n_tasks, n_waiters=n_waiters, seed=seed)
    results = sim.run(ticks=ticks)
    if output_path:
        p = Path(output_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            json.dump(results, f, indent=2)
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run headless synthetic rush-hour simulation")
    parser.add_argument("--ticks", type=int, default=10, help="Number of 30-second ticks")
    parser.add_argument("--tasks", type=int, default=15, help="Initial number of pending tasks")
    parser.add_argument("--waiters", type=int, default=5, help="Number of waiters")
    parser.add_argument("--seed", type=int, default=42, help="Random seed")
    parser.add_argument("--output", type=str, default="simulation_metrics.json", help="Path to save metrics JSON")
    args = parser.parse_args()

    res = run_simulation(
        ticks=args.ticks,
        n_tasks=args.tasks,
        n_waiters=args.waiters,
        seed=args.seed,
        output_path=args.output,
    )
    print(f"=== Synthetic Rush Hour Simulation Complete ===")
    print(f"Ticks: {res['total_ticks']} | Waiters: {res['n_waiters']}")
    print(f"Average Tick Execution Time: {res['avg_tick_elapsed_ms']} ms")
    print(f"Average Fitness: {res['avg_fitness']}")
    print(f"Average Hot Food Wait: {res['avg_hot_wait_s']} s")
    print(f"Average Walk Time: {res['avg_walk_s']} s")
    print(f"Saved full telemetry to: {args.output}")
