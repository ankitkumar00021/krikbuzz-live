# Krikbuzz Live — Production & Competition Architecture

## 1. System Overview

Krikbuzz Live is an **npm workspaces monorepo** under `krikbuzz-live/` separating the React 19 SPA (`frontend/`) from the Express + WebSocket API (`backend/`), backed by PostgreSQL 16 + Prisma ORM.

```text
                        ┌─────────────────────────────────────────┐
                        │  Nginx Reverse Proxy / SPA (:8080/443)  │
                        │  - Static Vite bundle + SPA fallback    │
                        │  - /api/* -> http://backend:4000        │
                        │  - /ws    -> ws://backend:4000 (Upgrade)│
                        └───────────────┬─────────────────────────┘
                                        │
                        ┌───────────────▼─────────────────────────┐
                        │    Express + WS Backend (:4000)         │
                        │  - Security headers + strict CORS       │
                        │  - JWT (HS256) + bcrypt + Zod           │
                        │  - Sliding-window rate limiters         │
                        │  - Singleton Demo Match Simulator       │
                        │  - AI Commentary / Moderation / Ask QA  │
                        └───────┬─────────────────────┬───────────┘
                                │                     │ (optional Redis profile
                        ┌───────▼───────┐     ┌───────▼───────┐  for multi-instance)
                        │ PostgreSQL 16 │     │    Redis 7    │
                        │ (Prisma ORM)  │     └───────────────┘
                        └───────────────┘
```

## 2. Backend Security & Configuration (`backend/`)

- **Environment Validation (`src/config/env.ts`)**: Fails fast at startup if `NODE_ENV=production` is missing `DATABASE_URL`, explicit valid `CORS_ORIGIN` (wildcards `*` rejected), or a non-placeholder `JWT_SECRET` (`>= 32` characters).
- **HTTP Hardening (`src/app.ts`, `src/middleware/securityHeaders.ts`)**: Disables `x-powered-by`, enforces `100kb` request body limit, configures `TRUST_PROXY`, applies `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Content-Security-Policy`, and production `Strict-Transport-Security` over HTTPS.
- **Authentication & RBAC (`src/services/auth.service.ts`, `src/middleware/auth.ts`)**: `bcrypt` password hashing, `HS256`-pinned JWT signing/verification, public signup restricted strictly to `FAN` (`403` on privilege escalation), `ADMIN`-only delivery simulation, and `FAN`-only predictions.
- **Rate Limiting (`src/middleware/rateLimit.ts`)**: Bounded sliding-window limiters with stale-key pruning:
  - Fan Chat (`POST /api/matches/:id/chat`): `5` requests per `10s` per authenticated `userId` (`429` + `Retry-After`).
  - Auth endpoints (`POST /api/auth/signup`, `/login`): `AUTH_RATE_LIMIT_MAX` (`60` default) per `60s` per IP.
  - Ask the Match (`POST /api/matches/:id/ask`): `ASK_RATE_LIMIT_MAX` (`40` default) per `60s` per IP.
- **Readiness & Graceful Shutdown (`src/routes/health.routes.ts`, `src/server.ts`)**:
  - `GET /api/health` returns `200 {"status":"ok"}`.
  - `GET /api/ready` checks PostgreSQL (`SELECT 1`) and simulator status (`200` / `503`).
  - Startup retries PostgreSQL connection cleanly (`DB_RETRY_ATTEMPTS`, `DB_RETRY_DELAY_MS`) and auto-recovers the demo simulator; `SIGINT`/`SIGTERM` stops the simulator, closes WebSockets, flushes pending async commentary tasks, closes HTTP keep-alives, and disconnects Prisma.

## 3. Real-Time WebSockets & Scalability Trade-offs

- **Gapless Replay-to-Live (`src/ws/index.ts`, `src/events/matchEventBus.ts`)**: Clients subscribe to `MatchEventBus` **before** querying PostgreSQL `Ball` records (`seq > since`), buffering concurrent live events and reconciling any sequence gaps from PostgreSQL before entering live delivery.
- **Security & Resource Bounds**: Validates browser `Origin` headers against `CORS_ORIGIN`, ignores/rejects client-sent event injection (`READ_ONLY_STREAM`), enforces `16KB` `maxPayload`, `1MB` backpressure termination, `30s` ping/pong heartbeats, total `WS_MAX_CONNECTIONS` (`1000`), and per-IP `WS_MAX_CONNECTIONS_PER_IP` (`200`).
- **Single-Instance vs Multi-Instance (Redis)**:
  - **Current single-instance architecture:** Uses `InMemoryMatchEventBus` and process-local sliding-window rate limiters, which is sufficient for single-VPS competition deployment with zero extra operational hops and sub-30ms WS fan-out latency.
  - **Multi-instance scaling path:** `MatchEventBus` is already behind an interface (`publishBall`, `publishCommentary`, `publishChat`, `subscribeMatchStream`), and `docker-compose.prod.yml` includes an optional `redis` profile (`redis:7-alpine`). Scaling beyond one backend replica requires replacing `InMemoryMatchEventBus` with a Redis Pub/Sub adapter, moving `createSlidingWindowRateLimiter` counters to Redis (`INCR`/`ZSET`), and running the demo simulator as a dedicated single worker or PostgreSQL advisory-lock leader.

## 4. Database & Data Integrity (`backend/prisma/schema.prisma`)

- Transactional `Match` row locking (`SELECT ... FOR UPDATE`) serializes `recordBallTransaction` and `submitOverPrediction` in identical lock order, preventing deadlocks, sequence gaps (`@@unique([matchId, sequence])`), and race conditions between over-start deliveries and predictions.
- `Prediction` enforces `@@unique([matchId, cycle, userId, type, innings, targetOver])` and awards points (`10` exact, `3` adjacent, `0` incorrect) only after over completion inside the ball commit transaction.

## 5. Production Deployment (`docker-compose.prod.yml`)

- **`backend/Dockerfile`**: Multi-stage Node 20 Alpine build with `migrator` target (`prisma migrate deploy`) and minimal non-root `runner` (`USER node`) excluding Prisma CLI devDependencies.
- **`frontend/Dockerfile` + `frontend/nginx.conf`**: Multi-stage Vite build defaulting to same-origin `/api` and `/ws` in production builds (`import.meta.env.PROD`), served by unprivileged `nginx:1.27-alpine` (`USER nginx`, port `8080`) proxying `/api/` and `/ws` to `backend:4000`.
