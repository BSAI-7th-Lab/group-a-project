"""Tests for Week 4 deliverables: Baselines (Greedy, Round-Robin), Benchmark runner, and Canvas."""
from __future__ import annotations

from pathlib import Path
import pytest

from swarm.baselines import GreedyDispatcher, RoundRobinDispatcher
from swarm.benchmark import BenchmarkRunner
from swarm.canvas import generate_live_canvas_html
from swarm.dummy import make_floorplan, make_rush_hour
from swarm.simulation import run_simulation


def test_round_robin_and_greedy_dispatchers():
    fp, board = make_rush_hour(n_tasks=10, n_waiters=3, seed=99)

    rr = RoundRobinDispatcher(fp)
    rr_res = rr.tick(board)
    assert rr_res["method"] == "round_robin"
    assert "assignments" in rr_res
    assert len(rr_res["assignments"]) == 3
    assert rr_res["fitness"] > 0

    greedy = GreedyDispatcher(fp)
    greedy_res = greedy.tick(board)
    assert greedy_res["method"] == "greedy"
    assert "assignments" in greedy_res
    assert len(greedy_res["assignments"]) == 3
    assert greedy_res["fitness"] > 0


def test_benchmark_runner_single_and_suite():
    runner = BenchmarkRunner()
    single = runner.evaluate_scenario(n_tasks=10, n_waiters=3, seed=1, warm_ticks=2)

    assert "swarm_pso" in single
    assert "greedy" in single
    assert "round_robin" in single
    assert single["swarm_pso"]["fitness"] < single["round_robin"]["fitness"]

    suite = runner.run_benchmark_suite(seeds=[1, 2], n_tasks=10, n_waiters=3)
    assert suite["num_runs"] == 2
    assert "averages" in suite
    assert "swarm_improvements" in suite


def test_canvas_html_generation(tmp_path: Path):
    fp = make_floorplan()
    sim = run_simulation(ticks=3, n_tasks=10, n_waiters=3, seed=42)
    out_html = tmp_path / "test_canvas.html"

    path_str = generate_live_canvas_html(sim, fp, output_html_path=str(out_html))
    assert Path(path_str).exists()

    with open(out_html, "r", encoding="utf-8") as f:
        content = f.read()
    assert "<canvas id=\"floor-canvas\">" in content
    assert "SwarmDining" in content
