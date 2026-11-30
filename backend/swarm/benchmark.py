"""Benchmark study comparing Swarm PSO vs Nearest-Waiter Greedy vs Round-Robin on synthetic rush hours.

Outputs comparison tables, JSON summary metrics, and optional matplotlib visualization charts.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Dict, List, Optional

from .baselines import GreedyDispatcher, RoundRobinDispatcher
from .dummy import make_floorplan, make_rush_hour
from .floorplan import Floorplan
from .models import BoardState, Weights
from .pso import PSOConfig
from .tick import DispatchEngine


class BenchmarkRunner:
    def __init__(
        self,
        floorplan: Optional[Floorplan] = None,
        pso_cfg: PSOConfig = PSOConfig(),
        weights: Weights = Weights(),
    ):
        self.fp = floorplan or make_floorplan()
        self.pso_cfg = pso_cfg
        self.weights = weights

    def evaluate_scenario(
        self,
        n_tasks: int = 15,
        n_waiters: int = 5,
        seed: int = 0,
        warm_ticks: int = 3,
    ) -> Dict[str, Dict[str, Any]]:
        """Run identical scenario through Swarm PSO, Greedy, and Round-Robin."""
        _, initial_board = make_rush_hour(n_tasks, n_waiters, seed=seed, fp=self.fp)

        # 1. Swarm PSO (with warm-start over warm_ticks)
        swarm_engine = DispatchEngine(self.fp, cfg=self.pso_cfg, weights=self.weights)
        swarm_res = None
        for _ in range(warm_ticks):
            swarm_res = swarm_engine.tick(initial_board)

        # 2. Greedy Dispatcher
        greedy_engine = GreedyDispatcher(self.fp, weights=self.weights)
        greedy_res = greedy_engine.tick(initial_board)

        # 3. Round-Robin Dispatcher
        rr_engine = RoundRobinDispatcher(self.fp, weights=self.weights)
        rr_res = rr_engine.tick(initial_board)

        return {
            "swarm_pso": {
                "fitness": swarm_res["fitness"],
                "completion_s": swarm_res["metrics"]["completion_s"],
                "hot_wait_s": swarm_res["metrics"]["hot_wait_s"],
                "walk_s": swarm_res["metrics"]["walk_s"],
                "imbalance": swarm_res["metrics"]["imbalance"],
                "elapsed_ms": swarm_res["elapsed_ms"],
            },
            "greedy": {
                "fitness": greedy_res["fitness"],
                "completion_s": greedy_res["metrics"]["completion_s"],
                "hot_wait_s": greedy_res["metrics"]["hot_wait_s"],
                "walk_s": greedy_res["metrics"]["walk_s"],
                "imbalance": greedy_res["metrics"]["imbalance"],
                "elapsed_ms": greedy_res["elapsed_ms"],
            },
            "round_robin": {
                "fitness": rr_res["fitness"],
                "completion_s": rr_res["metrics"]["completion_s"],
                "hot_wait_s": rr_res["metrics"]["hot_wait_s"],
                "walk_s": rr_res["metrics"]["walk_s"],
                "imbalance": rr_res["metrics"]["imbalance"],
                "elapsed_ms": rr_res["elapsed_ms"],
            },
        }

    def run_benchmark_suite(
        self,
        seeds: List[int] = [10, 20, 30, 40, 50],
        n_tasks: int = 15,
        n_waiters: int = 5,
    ) -> Dict[str, Any]:
        """Aggregate results across multiple random synthetic rush-hour seeds."""
        all_results = [self.evaluate_scenario(n_tasks, n_waiters, seed=s) for s in seeds]

        methods = ["swarm_pso", "greedy", "round_robin"]
        metrics_keys = ["completion_s", "hot_wait_s", "walk_s", "imbalance", "fitness", "elapsed_ms"]

        aggregated: Dict[str, Dict[str, float]] = {}
        for m in methods:
            aggregated[m] = {
                k: round(sum(r[m][k] for r in all_results) / len(seeds), 2)
                for k in metrics_keys
            }

        # Calculate percentage improvement of Swarm PSO over Baselines
        def calc_impr(metric: str, baseline: str) -> float:
            base_val = aggregated[baseline][metric]
            swarm_val = aggregated["swarm_pso"][metric]
            if base_val == 0:
                return 0.0
            return round(((base_val - swarm_val) / base_val) * 100.0, 1)

        comparisons = {
            "vs_round_robin": {
                "hot_wait_reduction_pct": calc_impr("hot_wait_s", "round_robin"),
                "walk_distance_reduction_pct": calc_impr("walk_s", "round_robin"),
                "completion_time_reduction_pct": calc_impr("completion_s", "round_robin"),
                "fitness_improvement_pct": calc_impr("fitness", "round_robin"),
            },
            "vs_greedy": {
                "hot_wait_reduction_pct": calc_impr("hot_wait_s", "greedy"),
                "walk_distance_reduction_pct": calc_impr("walk_s", "greedy"),
                "completion_time_reduction_pct": calc_impr("completion_s", "greedy"),
                "fitness_improvement_pct": calc_impr("fitness", "greedy"),
            },
        }

        return {
            "num_runs": len(seeds),
            "n_tasks": n_tasks,
            "n_waiters": n_waiters,
            "averages": aggregated,
            "swarm_improvements": comparisons,
            "runs": all_results,
        }


def generate_benchmark_chart(summary: Dict[str, Any], output_chart_path: str):
    """Generate visual bar chart comparing Swarm PSO vs Greedy vs Round-Robin."""
    import matplotlib.pyplot as plt

    methods = ["Round-Robin", "Greedy", "Swarm PSO"]
    avg = summary["averages"]

    hot_waits = [avg["round_robin"]["hot_wait_s"], avg["greedy"]["hot_wait_s"], avg["swarm_pso"]["hot_wait_s"]]
    walk_times = [avg["round_robin"]["walk_s"], avg["greedy"]["walk_s"], avg["swarm_pso"]["walk_s"]]
    completions = [avg["round_robin"]["completion_s"], avg["greedy"]["completion_s"], avg["swarm_pso"]["completion_s"]]

    fig, axes = plt.subplots(1, 3, figsize=(14, 4.5))

    colors = ["#e74c3c", "#f39c12", "#2ecc71"]

    axes[0].bar(methods, hot_waits, color=colors)
    axes[0].set_title("Hot-Food Wait (s) [Lower is Better]")
    axes[0].set_ylabel("Seconds")
    axes[0].grid(axis="y", linestyle="--", alpha=0.7)

    axes[1].bar(methods, walk_times, color=colors)
    axes[1].set_title("Total Walking Time (s) [Lower is Better]")
    axes[1].set_ylabel("Seconds")
    axes[1].grid(axis="y", linestyle="--", alpha=0.7)

    axes[2].bar(methods, completions, color=colors)
    axes[2].set_title("Total Completion Time (s) [Lower is Better]")
    axes[2].set_ylabel("Seconds")
    axes[2].grid(axis="y", linestyle="--", alpha=0.7)

    plt.suptitle("SwarmDining Benchmark: Swarm PSO vs Baselines (Synthetic Rush)", fontsize=14, fontweight="bold")
    plt.tight_layout()
    plt.savefig(output_chart_path, dpi=300)
    plt.close()


def print_markdown_table(summary: Dict[str, Any]):
    avg = summary["averages"]
    impr_rr = summary["swarm_improvements"]["vs_round_robin"]
    impr_gr = summary["swarm_improvements"]["vs_greedy"]

    print("\n### Benchmark Results: Swarm vs. Greedy vs. Round-Robin")
    print(f"(Averaged over {summary['num_runs']} synthetic rush-hour scenarios: {summary['n_tasks']} tasks, {summary['n_waiters']} waiters)\n")
    print("| Metric | Round-Robin | Greedy | Swarm PSO | Swarm vs RR | Swarm vs Greedy |")
    print("| :--- | :---: | :---: | :---: | :---: | :---: |")
    print(f"| **Hot-Food Wait** | {avg['round_robin']['hot_wait_s']} s | {avg['greedy']['hot_wait_s']} s | **{avg['swarm_pso']['hot_wait_s']} s** | **-{impr_rr['hot_wait_reduction_pct']}%** | **-{impr_gr['hot_wait_reduction_pct']}%** |")
    print(f"| **Waiters Walk Time** | {avg['round_robin']['walk_s']} s | {avg['greedy']['walk_s']} s | **{avg['swarm_pso']['walk_s']} s** | **-{impr_rr['walk_distance_reduction_pct']}%** | **-{impr_gr['walk_distance_reduction_pct']}%** |")
    print(f"| **Completion Time** | {avg['round_robin']['completion_s']} s | {avg['greedy']['completion_s']} s | **{avg['swarm_pso']['completion_s']} s** | **-{impr_rr['completion_time_reduction_pct']}%** | **-{impr_gr['completion_time_reduction_pct']}%** |")
    print(f"| **Workload Imbalance** | {avg['round_robin']['imbalance']} s | {avg['greedy']['imbalance']} s | **{avg['swarm_pso']['imbalance']} s** | - | - |")
    print(f"| **Overall Fitness** | {avg['round_robin']['fitness']} | {avg['greedy']['fitness']} | **{avg['swarm_pso']['fitness']}** | **-{impr_rr['fitness_improvement_pct']}%** | **-{impr_gr['fitness_improvement_pct']}%** |")
    print(f"| **Execution Latency** | {avg['round_robin']['elapsed_ms']} ms | {avg['greedy']['elapsed_ms']} ms | **{avg['swarm_pso']['elapsed_ms']} ms** | - | - |")
    print()
