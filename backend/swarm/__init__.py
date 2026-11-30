"""SwarmDining swarm package: PSO dispatch core."""
from .models import Task, Waiter, BoardState, Weights
from .floorplan import Floorplan
from .fitness import DispatchProblem, Plan
from .pso import PSOConfig, PSOResult, run_pso
from .tick import DispatchEngine
from .simulation import RushHourSimulation, run_simulation
from .baselines import RoundRobinDispatcher, GreedyDispatcher
from .benchmark import BenchmarkRunner, print_markdown_table, generate_benchmark_chart
from .canvas import generate_live_canvas_html

__all__ = [
    "Task", "Waiter", "BoardState", "Weights", "Floorplan",
    "DispatchProblem", "Plan", "PSOConfig", "PSOResult", "run_pso",
    "DispatchEngine", "RushHourSimulation", "run_simulation",
    "RoundRobinDispatcher", "GreedyDispatcher",
    "BenchmarkRunner", "print_markdown_table", "generate_benchmark_chart",
    "generate_live_canvas_html",
]
