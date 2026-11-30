"""Tests for Week 3 deliverables: Floorplan Manhattan integration & Simulation runner."""
from __future__ import annotations

import json
from pathlib import Path
import pytest

from swarm.floorplan import Floorplan
from swarm.fitness import DispatchProblem
from swarm.models import BoardState, Task, Waiter, Weights
from swarm.pso import PSOConfig, run_pso
from swarm.simulation import RushHourSimulation, run_simulation


def test_floorplan_json_roundtrip_and_manhattan_distance():
    """Verify Floorplan properly loads from JSON and calculates Manhattan distances."""
    data = {
        "sec_per_m": 1.5,
        "nodes": [
            {"id": "kitchen_pass", "x": 0.0, "y": 0.0, "kind": "kitchen"},
            {"id": "T1", "x": 4.0, "y": 3.0, "kind": "table"},
            {"id": "T2", "x": 10.0, "y": 3.0, "kind": "table"},
        ],
        "congestion": {"T2": 2.0},
    }
    fp = Floorplan.from_json(data)
    assert len(fp.ids) == 3
    # Distance from kitchen (0,0) to T1 (4,3) = (4+3) = 7m -> 7 * 1.5 = 10.5 s
    assert pytest.approx(fp.walk_time("kitchen_pass", "T1")) == 10.5
    # Distance from T1 (4,3) to T2 (10,3) = (6+0) = 6m -> 6 * 1.5 * congestion(2.0) = 18.0 s
    assert pytest.approx(fp.walk_time("T1", "T2")) == 18.0
    # Zero self-walk time
    assert fp.walk_time("T1", "T1") == 0.0


def test_fitness_reflects_floorplan_distance():
    """Verify fitness cost increases when floorplan nodes are positioned further apart."""
    # Compact layout
    fp_compact = Floorplan(
        nodes={"kitchen_pass": (0.0, 0.0), "T1": (2.0, 0.0)},
        sec_per_m=1.0
    )
    # Distant layout
    fp_distant = Floorplan(
        nodes={"kitchen_pass": (0.0, 0.0), "T1": (50.0, 0.0)},
        sec_per_m=1.0
    )

    task = Task(id="t1", table_id="T1", type="deliver_food", pickup_node="kitchen_pass")
    waiter = Waiter(id="w1", node="kitchen_pass")

    prob_compact = DispatchProblem([task], [waiter], fp_compact)
    prob_distant = DispatchProblem([task], [waiter], fp_distant)

    plan_compact = prob_compact.build_plan([0.0, 0.5])
    plan_distant = prob_distant.build_plan([0.0, 0.5])

    assert plan_distant.metrics["walk_s"] > plan_compact.metrics["walk_s"]
    assert plan_distant.fitness > plan_compact.fitness


def test_rush_hour_simulation_step_and_run(tmp_path: Path):
    """Verify headless rush hour simulation runs multiple ticks and exports valid JSON metrics."""
    sim = RushHourSimulation(n_initial_tasks=15, n_waiters=5, seed=123)
    step1 = sim.step()

    assert step1["tick_id"] == 1
    assert step1["elapsed_ms"] > 0
    assert "metrics" in step1
    assert "assignments" in step1
    assert step1["active_tasks_count"] >= 0

    out_file = tmp_path / "sim_results.json"
    summary = run_simulation(ticks=5, n_tasks=15, n_waiters=5, seed=123, output_path=str(out_file))

    assert summary["total_ticks"] == 5
    assert len(summary["ticks"]) == 5
    assert summary["avg_tick_elapsed_ms"] < 200.0  # Well under budget
    assert summary["n_waiters"] == 5
    assert out_file.exists()

    with open(out_file, "r", encoding="utf-8") as f:
        data = json.load(f)
    assert data["total_ticks"] == 5
    assert "avg_fitness" in data
    assert "avg_hot_wait_s" in data
    assert "avg_walk_s" in data
