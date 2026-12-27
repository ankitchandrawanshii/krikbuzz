# Krikbuzz Live — Real-Time Cricket Match Centre with AI

Separated **frontend** (`frontend/`) and **backend** (`backend/`) connected via REST (`/api`) and WebSocket (`/ws`).

## Folder Structure

```text
krikbuzz-live/
├── backend/                # Layered Express API, WebSocket replay hub, SQLite (WAL), simulator, grounded AI
│   ├── package.json
│   ├── .env                # Local env (gitignored, auto-loaded from backend/.env)
│   ├── .env.example        # Env template
│   ├── Dockerfile
│   ├── src/
│   │   ├── index.js        # Entrypoint: server.listen + graceful SIGINT/SIGTERM shutdown
│   │   ├── app.js          # Express app wiring, CORS, middleware & route mounting
│   │   ├── config/
│   │   │   └── env.js      # Explicit dotenv loader + typed config
│   │   ├── db/
│   │   │   └── database.js # SQLite schema, WAL mode, repository & seeded matches
│   │   ├── middleware/
│   │   │   ├── auth.js     # Salted scrypt + HMAC-SHA256 JWT + role guards
│   │   │   └── errorHandler.js
│   │   ├── routes/
│   │   │   ├── health.routes.js
│   │   │   ├── auth.routes.js
│   │   │   ├── matches.routes.js
│   │   │   ├── predictions.routes.js
│   │   │   ├── chat.routes.js
│   │   │   ├── ask.routes.js
│   │   │   └── notifications.routes.js
│   │   ├── services/
│   │   │   ├── ai.service.js        # Grounded commentary, Ask AI + numeric guard, 422 moderation, G2 summary
│   │   │   ├── cricket.service.js   # Scorecard math, overs, CRR/RRR, prediction locking/scoring
│   │   │   ├── simulator.service.js # Always-live demo match simulator
│   │   │   └── pubsub.service.js    # In-memory default + Redis pub/sub adapter (G1)
│   │   ├── utils/
│   │   │   └── rateLimiter.js       # Sliding-window rate limit (5 msgs / 10s -> 429)
│   │   └── ws/
│   │       └── wsHub.js             # Race-free WS replay buffer (/ws?matchId=...&since=...)
│   └── tests/
│       ├── unit.test.js
│       ├── contract.test.js
│       └── load-50-clients.js
├── frontend/               # Mobile-first React 19 + Vite 6 + Tailwind v4 PWA
│   ├── package.json
│   ├── .env                # Local env (gitignored)
│   ├── .env.example        # VITE_API_URL, VITE_WS_URL, VITE_PROXY_TARGET
│   ├── vite.config.js      # Dev proxy forwarding /api and /ws -> backend:3000
│   ├── Dockerfile
│   ├── nginx.conf          # Production Nginx serving dist/ & proxying /api + /ws
│   ├── public/             # manifest.webmanifest, sw.js (offline scorecard), icon.svg
│   └── src/
│       ├── config/env.js   # Centralized frontend env constants
│       ├── lib/api.js      # REST client using API_BASE (or Vite proxy)
│       ├── lib/ws.js       # Auto-reconnecting WS client using WS_BASE (or same-origin)
│       └── components/     # Scoreboard, BallFeed, Predictions, Chat, AskMatch (Voice), Auth, Admin
├── docker-compose.yml      # redis + backend1 + backend2 + frontend (http://localhost:8080)
└── package.json            # Root convenience scripts
```

## How Frontend & Backend Connect

1. **Local Development (two separate terminals — recommended):**
   - **Backend** runs on `http://localhost:3000` (with `CORS_ORIGIN=http://localhost:5173`).
   - **Frontend** runs on `http://localhost:5173` via Vite. By default, Vite proxies `/api/*` → `http://localhost:3000` and `/ws` → `ws://localhost:3000` (no extra env needed!).
   - To connect directly without the proxy (or across separate domains), copy `frontend/.env.example` to `frontend/.env` and set:
     ```env
     VITE_API_URL=http://localhost:3000
     VITE_WS_URL=ws://localhost:3000/ws
     ```
2. **Single-port Production Mode:**
   - Build frontend (`npm run build`), then run `npm start`. The backend automatically serves `frontend/dist` at `http://localhost:3000`.
3. **Multi-container Production Mode (G1 Redis Pub/Sub):**
   - `docker compose up --build` runs `redis`, `backend1`, `backend2`, and `frontend` (Nginx on `http://localhost:8080`).

## Quick Start

```bash
# 1. Install dependencies for both frontend & backend
npm run install:all

# 2. Run Backend (Terminal 1)
cd backend
npm run dev

# 3. Run Frontend (Terminal 2)
cd frontend
npm run dev
```

Open **http://localhost:5173** (connected to backend on **http://localhost:3000**).

Or build & serve everything on one port (`http://localhost:3000`):
```bash
npm run build
npm start
```

### Seeded Credentials
| Role  | Email                  | Password      |
|-------|------------------------|---------------|
| Admin | `admin@krikbuzz.live`  | `Admin@12345` |
| Fan   | `rohan@krikbuzz.live`  | `Password123` |

### Optional LLM Configuration
Copy `backend/.env.example` to `backend/.env` and set any one key (priority order):
1. `GEMINI_API_KEY` (`gemini-2.0-flash`)
2. `GROQ_API_KEY` (`llama-3.1-8b-instant`)
3. `OPENROUTER_API_KEY` (`meta-llama/llama-3.1-8b-instruct:free`)

Without a key, the built-in strictly-grounded deterministic engine handles commentary, Q&A, innings summaries, and moderation automatically.

## Tests & Benchmark

```bash
cd backend
npm test            # Unit + full contract + 50-client WS + replay tests
npm run test:load   # Standalone 50-client WebSocket fan-out latency benchmark
```

Or from root: `npm test` and `npm run test:load`.

## API Contract Reference

| Method & Path | Auth | Description |
|---|---|---|
| `GET /api/health` | Public | `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (role always `fan`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET /api/matches` | Public | Lists matches including always-live `demo` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ "balls": [...] }` every ball with `seq > since` |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays missed balls in order, then streams live `{ type: "ball", seq, ... }` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`). `409` if locked/duplicate |
| `GET /api/matches/:id/leaderboard` | Public | Ranked fan scores (`10` exact, `3` adjacent) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }`. `429` over 5 msgs/10s, `422` if abusive |
| `POST /api/matches/:id/ask` | Public | `{ question }` → `{ answer, grounded, refused }` |
| `POST /api/matches/:id/simulate` | Admin | `{ action: "step"|"burst"|"pause"|"start"|"reset", count }` |

## Walkthrough Notes

1. **Reconnect replay (`backend/src/wsHub.js`)**: Client reconnects with `?matchId=demo&since=<lastSeq>`. The hub marks the client `replaying = true`, buffers live broadcasts into `pendingQueue`, sends every persisted ball with `seq > since` in ascending order, drains queued events with `seq > lastSentSeq`, and flips `replaying = false`. Zero gaps, zero duplicates.
2. **Preventing hallucinated stats (`backend/src/ai.js`)**: Exact stats JSON is computed from SQLite before answering. Out-of-scope questions are refused immediately. Any LLM response is passed through `hasUnverifiedNumbers()` and falls back to the deterministic verified answer if an invented number appears.
3. **What breaks first at 100,000 fans**: Single-node WS sockets/event-loop fan-out (shard behind Redis Pub/Sub — already implemented via `backend/src/pubsub.js`), SQLite single-writer lock (move to Postgres + Redis hot replay cache), per-ball HTTP scorecard refreshes (push deltas over WS + CDN `s-maxage=1`), and external LLM rate limits (async queue + response cache).
