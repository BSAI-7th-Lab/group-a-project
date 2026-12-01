# SwarmDining — Frontend (PWA)

React 19 · Vite · Tailwind 4 · TypeScript. One app, four role views: **Customer (QR)**, **Waiter**, **Kitchen KDS**, **Owner**.

## Quick start
```
npm install
npm run dev            # http://localhost:5173  (proxies /api and /ws to the backend)
```
No backend yet? Use mock mode: `http://localhost:5173/?role=waiter&mock=1`

Backend URL: copy `.env.example` to `.env` and set `VITE_BACKEND_URL` (default `http://localhost:3000`).

| Script | Purpose |
|---|---|
| `npm run dev` | dev server + backend proxy |
| `npm run build` | production PWA build → `dist/` |
| `npm test` | unit tests (vitest) |
| `npm run lint` | TypeScript check |
| `npm run sim:rush` | rush-hour dry run against a running backend (`BASE=http://localhost:8000`) |

## URLs
`/?table=4` customer QR target · `/?role=waiter` · `/?role=kds` · `/?role=owner` · append `&mock=1` for mock mode

## Backend contract
Real-time: `WS /ws` pushes `{type:"state:sync", payload: RestaurantBlackboard}` (full board on every change + each PSO tick). Client may send `{type:"state:request"}`. Types: `src/types/swarm.ts`.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | /api/state | – | RestaurantBlackboard |
| POST | /api/orders | `{tableId, items:[{menuItemId,quantity,notes}], payNow}` | `{ticket, state}` (400 on bad input) |
| POST | /api/tables/:id/request-bill | – | RestaurantBlackboard |
| POST | /api/tables/:id/pay | – | RestaurantBlackboard |
| POST | /api/waiters/:wid/tasks/:tid/complete | – | RestaurantBlackboard |
| POST | /api/waiters/:wid/tasks/:tid/delay | – | RestaurantBlackboard |
| POST | /api/kds/items/:id/plated, /delay `{minutes}` | | RestaurantBlackboard |
| POST | /api/swarm/tick, /api/demo/rush, /api/floorplan, /api/seating/recommend, /api/seating/seat | | |

## Structure
```
src/components/ui/     shared Button / Badge / Card
src/components/        CustomerView, WaiterView, KdsView, OwnerView, FloorplanCanvas, modals
src/hooks/             useBlackboardSocket (WS + cache + mock), usePWAInstall, useOnlineStatus
src/mocks/             mock backend + sample state (?mock=1)
src/types/swarm.ts     shared data contract
scripts/rush-sim.ts    Week-4 rush dry run
```
