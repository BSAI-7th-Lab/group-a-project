"""Baseline dispatch algorithms (Round-Robin & Nearest-Waiter Greedy) for benchmark comparison."""
from __future__ import annotations

import time
from typing import Dict, List, Optional, Sequence

from .fitness import DispatchProblem, Plan
from .floorplan import Floorplan
from .models import BoardState, Task, Waiter, Weights


class RoundRobinDispatcher:
    """Assigns pending tasks to waiters cyclically, preserving task list order."""

    def __init__(self, floorplan: Floorplan, weights: Weights = Weights()):
        self.fp = floorplan
        self.weights = weights
        self._counter = 0

    def tick(self, state: BoardState) -> dict:
        t0 = time.perf_counter()
        tasks = list(state.tasks)
        waiters = list(state.waiters)
        n, m = len(tasks), len(waiters)

        if n == 0 or m == 0:
            return {
                "method": "round_robin",
                "assignments": {w.id: [] for w in waiters},
                "metrics": {"completion_s": 0.0, "hot_wait_s": 0.0, "bill_wait_s": 0.0, "walk_s": 0.0, "imbalance": 0.0, "capacity_violations": 0},
                "fitness": 0.0,
                "elapsed_ms": 0.0,
            }

        problem = DispatchProblem(tasks, waiters, self.fp, self.weights)
        # Vector x of length 2N:
        # x[:N] waiter assignments (round-robin: (counter + i) % m)
        # x[N:] ordering keys: preserve sequential ordering
        x = [0.0] * (2 * n)
        for i in range(n):
            assigned_waiter = (self._counter + i) % m
            x[i] = float(assigned_waiter)
            x[n + i] = float(i) / max(1.0, float(n))

        self._counter = (self._counter + n) % m
        plan = problem.build_plan(x)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0

        return {
            "method": "round_robin",
            "assignments": plan.assignments,
            "metrics": plan.metrics,
            "fitness": plan.fitness,
            "elapsed_ms": round(elapsed_ms, 2),
        }


class GreedyDispatcher:
    """Greedy heuristic: assigns each task to the waiter closest to pickup/table destination."""

    def __init__(self, floorplan: Floorplan, weights: Weights = Weights()):
        self.fp = floorplan
        self.weights = weights

    def tick(self, state: BoardState) -> dict:
        t0 = time.perf_counter()
        tasks = list(state.tasks)
        waiters = list(state.waiters)
        n, m = len(tasks), len(waiters)

        if n == 0 or m == 0:
            return {
                "method": "greedy",
                "assignments": {w.id: [] for w in waiters},
                "metrics": {"completion_s": 0.0, "hot_wait_s": 0.0, "bill_wait_s": 0.0, "walk_s": 0.0, "imbalance": 0.0, "capacity_violations": 0},
                "fitness": 0.0,
                "elapsed_ms": 0.0,
            }

        problem = DispatchProblem(tasks, waiters, self.fp, self.weights)
        mat = self.fp.matrix
        ix = self.fp.index

        # Track simulated positions of waiters to make nearest-neighbor decisions
        waiter_positions = [ix[w.node] for w in waiters]
        waiter_loads = [w.carrying for w in waiters]

        x = [0.0] * (2 * n)
        # Sort tasks by priority: hot food first, then bills, then others
        priority_order = sorted(
            range(n),
            key=lambda i: (0 if tasks[i].is_hot else (1 if tasks[i].is_bill else 2), -tasks[i].age_s)
        )

        for seq, task_idx in enumerate(priority_order):
            task = tasks[task_idx]
            target_node = ix[task.pickup_node] if task.pickup_node else ix[task.table_id]

            # Find closest feasible waiter
            best_w = 0
            best_dist = float("inf")
            for j in range(m):
                if waiter_loads[j] + task.load <= waiters[j].capacity:
                    d = mat[waiter_positions[j]][target_node]
                    if d < best_dist:
                        best_dist = d
                        best_w = j

            # If all are full, pick the closest regardless
            if best_dist == float("inf"):
                best_w = min(range(m), key=lambda j: mat[waiter_positions[j]][target_node])

            x[task_idx] = float(best_w)
            x[n + task_idx] = float(seq)

            # Update simulated position to destination
            waiter_positions[best_w] = ix[task.table_id]
            waiter_loads[best_w] += task.load

        plan = problem.build_plan(x)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0

        return {
            "method": "greedy",
            "assignments": plan.assignments,
            "metrics": plan.metrics,
            "fitness": plan.fitness,
            "elapsed_ms": round(elapsed_ms, 2),
        }
