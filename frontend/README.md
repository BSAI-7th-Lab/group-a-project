# SwarmDining — Frontend PWA (`frontend/`)

Unified **React 19 + Vite 8 + Tailwind CSS 4 + TypeScript** Progressive Web App focused on the Core MVP flow:
- **Customer QR (`/?table=4`)**: Clean, guest-only table menu, cart persistence, notes, live item tracking, bill request & payment (no staff or admin tabs exposed to guests).
- **Kitchen (`/?role=kds`)**: Lightweight order ticket queue showing table numbers, ordered items/notes, and one-tap item or ticket `Ready` triggers that immediately dispatch waiters.
- **Waiter (`/?role=waiter`)**: PSO route sequence callout, haptic alerts, one-tap `Done` / `Delayed` actions, and inferred location updates.
- **Owner Admin (`/?role=owner`, PIN-gated — default PIN `1234`, override via `VITE_ADMIN_PIN`)**: Total table count setup (`1–40` tables), per-table & printable QR code generator, interactive floorplan editor, and live PSO swarm canvas.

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
