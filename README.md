# Krikbuzz Live — Real-Time Cricket Match Centre with AI

A mobile-first, real-time cricket match centre engineered for sub-second ball fan-out, gapless reconnect replay, live over predictions, moderated fan chat, and strictly grounded AI commentary & Q&A.

## Features Built

### Mandatory (M1–M7)
- **M1 Auth & Roles**: Salted `scrypt` password hashing, HMAC-SHA256 JWT bearer auth, timing-safe signature verification, server-enforced `fan` and `admin` roles. Public signup can never self-assign `admin`.
- **M2 Live Feed & Scorecard**: Every delivery stored with strictly increasing `seq` in SQLite (`node:sqlite`, WAL mode). Legal-ball-only overs (`4.3`), CRR/RRR, extras breakdown (`wd`, `nb`, `b`, `lb`), batting & bowling tables, and fall of wickets.
- **M3 Realtime & Replay**: Native `ws` hub at `/ws?matchId=<id>&since=<seq>` with race-free replay buffer. Reconnecting clients receive every missed ball in strict ascending `seq` order **before** live balls, with zero duplicates or gaps.
- **M4 Predictions & Leaderboard**: Pre-over bucket predictions (`0-5`, `6-10`, `11+`), locked the moment the over's first ball is recorded, enforced unique per fan per over (`UNIQUE(match_id, user_id, innings, over_num)`), scored automatically when the over ends (`10` exact / `3` adjacent / `0` miss), live leaderboard broadcast over WebSocket.
- **M5 Fan Chat**: Realtime WebSocket chat with sliding-window rate limiting (**5 messages / 10 seconds → HTTP 429** with `Retry-After`) and AI + rule-based abuse moderation (**HTTP 422**). Excited cricket banter (`SIX!`, `Get him out!`) passes cleanly.
- **M6 Grounded AI**:
  - **(a) Non-blocking commentary**: Ball is broadcast immediately over WS; one-line commentary runs asynchronously via `setImmediate`, persists to SQLite, and pushes a `commentary` WS patch without ever delaying the live feed.
  - **(b) "Ask the match"**: Computes exact stats from stored match rows and feeds only verified JSON to the LLM (or deterministic engine when no key is set). Includes a **numeric hallucination guardrail** and **explicit out-of-scope refusals** (weather, toss, future predictions, career stats, etc.).
- **M7 Product Quality**: Mobile-first broadcast UI with bottom nav on phones and dual-pane command centre on desktop, loading/empty/error states, ARIA live regions, keyboard-accessible dialogs and tabs.

### Good-to-Have & Bonus
- **G1 Multi-instance Redis Pub/Sub**: Swappable `PubSub` adapter (`server/pubsub.js`) switches seamlessly from `InMemoryPubSub` to `RedisPubSub` when `REDIS_URL` is configured. Ready-to-run `docker-compose.yml` + `nginx.conf` included for 2 instances + Redis.
- **G2 AI Innings Summary**: Automatically generates and broadcasts a 3-highlight fact-grounded summary when an innings ends.
- **Bonus — Offline PWA Scorecard**: Web app manifest + service worker (`public/sw.js`) + `localStorage` scorecard fallback so fans keep the last scorecard offline.
- **Bonus — Wicket Push Alerts**: Browser Notification API opt-in + animated visual wicket banner whenever a wicket falls.
- **Bonus — Voice "Ask the match"**: Web Speech API microphone button for hands-free questions plus text-to-speech answer playback.

## Quick Start

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`. The `demo` match simulator starts automatically, emitting a ball every **2.5 seconds** and looping forever after each 5-over thriller.

### Seeded Credentials
| Role  | Email                  | Password      |
|-------|------------------------|---------------|
| Admin | `admin@krikbuzz.live`  | `Admin@12345` |
| Fan   | `rohan@krikbuzz.live`  | `Password123` |

### Optional LLM Configuration
Works out of the box with the deterministic strictly-grounded engine. To enable a live LLM, copy `.env.example` to `.env` and set any one key (priority order):
1. `GEMINI_API_KEY` (`gemini-2.0-flash`)
2. `GROQ_API_KEY` (`llama-3.1-8b-instant`)
3. `OPENROUTER_API_KEY` (`meta-llama/llama-3.1-8b-instruct:free`)

### Multi-Instance Scaling (G1)
```bash
docker compose up --build
```
Starts `redis`, `app1` (runs simulator), `app2` (fans out via Redis pub/sub), and `nginx` on `http://localhost:8080`.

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

## Tests & Benchmark

```bash
npm test            # Unit + full contract + 50-client WS + replay tests
npm run test:load   # Standalone 50-client WebSocket fan-out latency benchmark
```

Latest verified benchmark (local single process):
- **Unit + Contract Suite**: `9/9 pass` (`1.75s`)
- **50-Client WS Fan-Out**: `50/50 delivered` · `p50: 17ms` · `p95: 18ms` · `max: 18ms` (SLA: `< 1000ms`)

## Walkthrough Q&A Notes

### 1. How does a reconnecting fan catch up without missing a ball?
1. The client stores the highest `seq` it has processed and reconnects to `/ws?matchId=demo&since=<lastSeq>`.
2. On connection, `server/wsHub.js` **immediately** inserts the socket into `matchClients` with `replaying = true` and a `pendingQueue`.
3. It queries SQLite `WHERE match_id = ? AND seq > ? ORDER BY seq ASC` and emits every missed delivery with `"type": "ball"` and ascending `seq`, tracking `client.lastSentSeq`.
4. Any live broadcast that arrived during replay was buffered in `pendingQueue`. The hub sorts, filters `evt.seq > client.lastSentSeq`, drains the queue, and flips `replaying = false`.
5. The client also performs a final dedupe check (`msg.seq <= lastSeq`). Result: **zero missed balls, zero duplicates, strict ascending order**.

### 2. How do we stop the AI from inventing stats?
1. **Data-first retrieval**: `server/ai.js` never lets an LLM read raw freeform chat or rely on training memory. We compute exact stats JSON straight from persisted SQLite deliveries (`computeMatchState`).
2. **Scope/refusal gate**: Out-of-scope questions (weather, pitch report, toss, future match predictions, career averages, off-field trivia) are intercepted and refused explicitly before the LLM is called.
3. **Numeric guardrail**: When an external LLM *is* configured, `hasUnverifiedNumbers()` extracts every integer/decimal in the LLM output and confirms it exists inside the verified `facts` JSON. Any unverified number causes an automatic fallback to the deterministic verified answer.
4. **Non-blocking isolation**: Ball commentary runs in `setImmediate()` strictly from that ball's data JSON after the live score has already fanned out to fans.

### 3. What breaks first at 100,000 concurrent fans?
1. **Single-node WebSocket memory & event-loop JSON fan-out**: 100k sockets on one Node process exhausts RAM, file descriptors (`ulimit -n`), and saturates single-core `ws.send()` loops (even pre-serialized buffers). **Fix**: Shard across ~10–20 horizontally scaled WS gateway pods behind an L4/L7 LB with Redis Pub/Sub (or NATS/Kafka) — already architected via `server/pubsub.js`!
2. **SQLite single-writer lock & full-history reads**: `node:sqlite` handles single-node demo load effortlessly, but fails under multi-node writes or heavy replay queries. **Fix**: Move persistence to **PostgreSQL** with read replicas + a **Redis sorted set / stream hot cache** holding the latest match deliveries so reconnect replays never hit disk.
3. **Full scorecard re-fetch per ball**: Currently the UI refreshes `/api/matches/:id` in the background after each ball. At 100k fans, that's a thundering herd (100k HTTP GETs every 2.5s = 40k RPS!). **Fix**: Push compact pre-computed scoreboard/batter/bowler deltas inside the single WS broadcast and put CDN micro-caching (`Cache-Control: s-maxage=1`) in front of read endpoints.
4. **External LLM rate limits & cost**: Generate **one** commentary line per ball (already done — not per fan!) and run it through an async queue with retry/fallback. Cache frequent "Ask the match" answers keyed by `(matchId, lastSeq, normalizedQuestion)`.
