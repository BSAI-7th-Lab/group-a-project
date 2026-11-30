"""CLI runner for headless synthetic rush-hour simulation."""
from __future__ import annotations

import argparse
from swarm.simulation import run_simulation


def main():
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
    print("=== Synthetic Rush Hour Simulation Complete ===")
    print(f"Ticks: {res['total_ticks']} | Waiters: {res['n_waiters']} | Initial Tasks: {res['initial_tasks']}")
    print(f"Average Tick Execution Time: {res['avg_tick_elapsed_ms']} ms")
    print(f"Average Fitness: {res['avg_fitness']}")
    print(f"Average Hot Food Wait: {res['avg_hot_wait_s']} s")
    print(f"Average Walk Time: {res['avg_walk_s']} s")
    print(f"Average Completion Time: {res['avg_completion_s']} s")
    print(f"Saved full telemetry to: {args.output}")


if __name__ == "__main__":
    main()
