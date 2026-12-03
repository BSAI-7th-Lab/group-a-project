# SwarmDining — Swarm Core & Backend (`backend/`)

Contains the pure Python + NumPy **Particle Swarm Optimization (PSO)** dispatch engine (`swarm/`), baseline comparators, headless rush-hour simulation, benchmark suite, and a convenience FastAPI entrypoint (`main.py`).

## Setup (from Repository Root)

**Windows (PowerShell):**
```powershell
cd ..
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
cd backend
```

**macOS / Linux:**
```bash
cd ..
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cd backend
```

## Commands (inside `backend/` with `.venv` active)

```bash
# Run all 32 Swarm unit tests
pytest

# Start the live FastAPI + Swarm WebSocket server on http://localhost:8000
uvicorn main:app --reload --port 8000

# Run quick 2-tick PSO demo (cold start vs warm start)
python demo.py

# Run 10-tick headless synthetic rush-hour simulation -> simulation_metrics.json
python simulate.py --ticks 10 --tasks 15 --waiters 5

# Run Swarm PSO vs Greedy vs Round-Robin benchmark + generate chart & HTML canvas
python run_benchmark.py --tasks 15 --waiters 5 --runs 5
```

See [`docs/contracts.md`](docs/contracts.md) and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for JSON state schemas and architecture details.
