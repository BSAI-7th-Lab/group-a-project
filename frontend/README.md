# SwarmDining — Frontend PWA (`frontend/`)

Unified **React 19 + Vite 8 + Tailwind CSS 4 + TypeScript** Progressive Web App with four role views:
- **Customer QR (`/?role=customer&table=4`)**: Table-bound menu, cart persistence, kitchen notes, live item tracking, bill request & payment.
- **Waiter (`/?role=waiter`)**: PSO route sequence callout, haptic task alerts, one-tap `Done` / `Delayed` actions, and inferred location updates.
- **Kitchen KDS (`/?role=kds`)**: Station capacity strip, cross-table batching indicators, 15-minute pace bar, and one-tap `Plated` / `+10m Delay`.
- **Owner Floor (`/?role=owner`)**: Interactive floorplan editor, live swarm dispatch canvas, dynamic aisle obstacle drops, and ACO + dwell-time seating sidebar.

## Quick Start

1. Start the Python FastAPI backend on `http://localhost:8000` (see root [`README.md`](../README.md)).
2. Install dependencies and start the Vite dev server:
   ```bash
   npm install
   npm run dev
   ```
3. Open `http://localhost:5173`. Vite proxies `/api` and `/ws` to `VITE_BACKEND_URL` (defaults to `http://localhost:8000`).
   - **Standalone Mock Mode (no backend required):** Open `http://localhost:5173/?mock=1`.

## Scripts

```bash
npm run dev       # Start Vite dev server with PWA & /api + /ws proxy
npm run lint      # TypeScript check (tsc --noEmit)
npm test          # Run Vitest unit tests
npm run build     # Build production PWA bundle & service worker into dist/
npm run sim:rush  # End-to-end scripted rush-hour verification against http://localhost:8000
```
