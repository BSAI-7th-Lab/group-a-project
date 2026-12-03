# SwarmDining — Autonomous Restaurant Operations Platform

> *"Customers order by QR; the swarm runs the floor."*

SwarmDining combines zero-install QR table ordering with a real-time **Particle Swarm Optimization (PSO)** & **Ant Colony Optimization (ACO)** floor engine coordinated over a shared Stigmergy Blackboard.

---

## Repository Structure

| Path | Owner / Track | Description |
| :--- | :--- | :--- |
| [`backend/swarm/`](backend/swarm/) | Swarm & Algorithms (MD) | Vectorized NumPy PSO dispatcher (`DispatchEngine`), Manhattan + congestion floorplan model, Greedy & Round-Robin baselines, headless rush-hour simulator, and benchmark suite. |
| [`app/`](app/) & [`backend/main.py`](backend/main.py) | Backend & State Board (AM) | FastAPI REST + WebSocket backend, live `RestaurantBlackboard` PSO bridge (`/api/*`, `/ws`), SQLAlchemy persistence, Redis/in-memory blackboard, and Celery tasks. |
| [`frontend/`](frontend/) | Frontend PWA (MA) | Vite 8 + React 19 + Tailwind CSS 4 PWA with four live role views: **Customer QR**, **Waiter**, **Kitchen KDS**, and **Owner Floor**. |
| [`tests/`](tests/) & [`backend/tests/`](backend/tests/) | All | End-to-end API/WebSocket integration tests and 32 unit tests for PSO, fitness, warm-starts, and benchmarks. |

---

## Quick Start (Local Development — No Docker Required)

Redis is optional for local development; the backend automatically falls back to deterministic in-memory blackboard state if Redis is not running.

### 1. Python Virtual Environment & Backend (`http://localhost:8000`)

**Windows (PowerShell):**
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# Start the unified FastAPI + Swarm PSO backend on port 8000
uvicorn app.main:app --reload --port 8000
```

**macOS / Linux (Bash):**
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

uvicorn app.main:app --reload --port 8000
```

*(You can also start the server from inside `backend/` via `uvicorn main:app --reload --port 8000`.)*

### 2. Frontend PWA (`http://localhost:5173`)

Open a second terminal:
```bash
cd frontend
npm install
npm run dev
```
Vite automatically proxies `/api` and `/ws` to `http://localhost:8000` (override via `VITE_BACKEND_URL` if needed).
To preview the UI standalone with zero backend, open `http://localhost:5173/?mock=1`.

---

## Running Tests, Benchmarks & Simulations

### Backend & Swarm Unit + Integration Tests (`pytest`)
With `.venv` activated:
```powershell
# Run all 43 tests (FastAPI + Blackboard + Swarm Bridge + PSO Core) from repo root:
pytest

# Or run only the 32 PSO Swarm tests from backend/:
cd backend
pytest
```

### Frontend Typecheck, Unit Tests & Production Build
```bash
cd frontend
npm run lint      # tsc --noEmit
npm test          # vitest run
npm run build     # production PWA bundle + service worker
```

### End-to-End Live Rush-Hour Verification
With the FastAPI backend running on `http://localhost:8000`:
```bash
cd frontend
npm run sim:rush
```

### Swarm CLI Benchmarks & Headless Simulation
```powershell
.\.venv\Scripts\python.exe backend/simulate.py --ticks 10 --tasks 15 --waiters 5
.\.venv\Scripts\python.exe backend/run_benchmark.py --tasks 15 --waiters 5 --runs 5
```

---

## Docker Compose (Full Stack + Redis + Celery Worker)
```bash
docker-compose up --build
```
- FastAPI + Swarm API: `http://localhost:8000` (`/health`, `/api/health`, `/docs`)
- Redis Blackboard: `localhost:6379`
