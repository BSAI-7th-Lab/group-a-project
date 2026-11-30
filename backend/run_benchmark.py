"""Main CLI to run Week 4 Benchmark Study and Live Swarm Canvas generator."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from swarm.benchmark import BenchmarkRunner, print_markdown_table, generate_benchmark_chart
from swarm.canvas import generate_live_canvas_html
from swarm.dummy import make_floorplan
from swarm.simulation import run_simulation


def main():
    parser = argparse.ArgumentParser(description="Run Swarm vs Greedy vs Round-Robin benchmark and generate demo assets")
    parser.add_argument("--tasks", type=int, default=15, help="Number of tasks per scenario")
    parser.add_argument("--waiters", type=int, default=5, help="Number of waiters")
    parser.add_argument("--runs", type=int, default=5, help="Number of distinct rush-hour seeds to evaluate")
    parser.add_argument("--chart", type=str, default="benchmark_results.png", help="Path to save comparison chart")
    parser.add_argument("--canvas", type=str, default="swarm_canvas.html", help="Path to save live interactive HTML canvas")
    parser.add_argument("--json", type=str, default="benchmark_summary.json", help="Path to save benchmark JSON data")
    args = parser.parse_args()

    fp = make_floorplan()
    seeds = [10 * (i + 1) for i in range(args.runs)]

    print(f"Running benchmark study over {args.runs} synthetic rush-hour scenarios...")
    runner = BenchmarkRunner(floorplan=fp)
    summary = runner.run_benchmark_suite(seeds=seeds, n_tasks=args.tasks, n_waiters=args.waiters)

    print_markdown_table(summary)

    # Save JSON summary
    with open(args.json, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    print(f"Saved benchmark summary JSON to: {args.json}")

    # Generate visual chart
    generate_benchmark_chart(summary, args.chart)
    print(f"Generated comparison chart: {args.chart}")

    # Run multi-tick simulation to feed the interactive Live Canvas
    print("Generating Live Swarm Canvas demo asset...")
    sim_data = run_simulation(ticks=12, n_tasks=args.tasks, n_waiters=args.waiters, seed=42)
    canvas_path = generate_live_canvas_html(sim_data, fp, output_html_path=args.canvas)
    print(f"Generated Live Swarm Canvas HTML: {canvas_path}")
    print("\nWeek 4 deliverables successfully generated!")


if __name__ == "__main__":
    main()
