# Krikbuzz Live

Full-stack foundation for **Krikbuzz Live** (India AI Open Round 2).

## Project Structure

```text
krikbuzz-live/
├── backend/                # Express + TypeScript + Prisma + ws API server
│   ├── prisma/
│   │   └── schema.prisma   # PostgreSQL schema (User, Match, Ball, Prediction, ChatMessage)
│   ├── src/
│   │   ├── config/         # Zod-validated env config & Prisma client singleton
│   │   ├── middleware/     # Request logger, Zod validation, 404 & error handlers
│   │   ├── routes/         # API router & /api/health endpoint
│   │   ├── scripts/        # Non-destructive DB verification script (verifyDb.ts)
│   │   ├── utils/          # Structured JSON logger & AppError class
│   │   ├── ws/             # WebSocket server setup (/ws)
│   │   ├── app.ts          # Express application factory
│   │   └── server.ts       # HTTP/WS server bootstrap & graceful shutdown
│   ├── package.json
│   └── tsconfig.json
├── frontend/               # React + Vite + TypeScript + Tailwind CSS client
│   ├── src/
│   │   ├── pages/          # Minimal Phase 1 foundation status page
│   │   ├── services/       # Axios API client
│   │   ├── App.tsx
│   │   ├── index.css
│   │   └── main.tsx
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   ├── tsconfig.app.json
│   ├── tsconfig.node.json
│   └── vite.config.ts
├── scripts/
│   └── dev.mjs             # Concurrent dev runner for backend & frontend
├── .env.example
├── .gitignore
├── ARCHITECTURE.md
├── docker-compose.yml      # PostgreSQL 16 service with persistent volume & healthcheck
├── package.json            # npm workspaces root
└── README.md
```

## Prerequisites

- **Node.js** `>= 20.0.0` (verified on `v24.21.0`)
- **npm** `>= 10.0.0`
- **PostgreSQL 16** via Docker Desktop (`docker compose`) **or** a local/managed PostgreSQL instance

## Installation & Environment Setup

1. Install all workspace dependencies from `krikbuzz-live/`:

   ```bash
   npm install
   ```

2. Create your local `.env` file from `.env.example` (never commit `.env`):

   ```powershell
   Copy-Item .env.example .env
   ```

   Edit `.env` and set strong local values for:
   - `POSTGRES_PASSWORD` (and matching password inside `DATABASE_URL`)
   - `JWT_SECRET` (kept separate from database credentials; minimum 32 chars in production)

## PostgreSQL Setup

### Option A: Docker Compose (Recommended)

1. Ensure **Docker Desktop** is running.
2. Start PostgreSQL 16 in the background:

   ```bash
   npm run db:up
   ```

3. Check container status and logs:

   ```bash
   npm run db:status
   npm run db:logs
   ```

4. Stop PostgreSQL (preserving data in the named volume `krikbuzz_live_pgdata`):

   ```bash
   npm run db:down
   ```

### Option B: Windows Native PostgreSQL or Managed PostgreSQL

If Docker is unavailable on Windows:

1. **Install PostgreSQL 16 natively**:
   - Using `winget`:
     ```powershell
     winget install PostgreSQL.PostgreSQL.16
     ```
     Or download the official Windows installer from https://www.postgresql.org/download/windows/.
   - During setup, keep port `5432`, remember the superuser password, and start the Windows `postgresql-x64-16` service.
   - Create the application role and database (run in `psql -U postgres`):
     ```sql
     CREATE USER krikbuzz WITH PASSWORD 'YOUR_LOCAL_PASSWORD';
     CREATE DATABASE krikbuzz_live OWNER krikbuzz;
     ```
   - Set `DATABASE_URL` in `.env` to match:
     ```env
     DATABASE_URL=postgresql://krikbuzz:YOUR_LOCAL_PASSWORD@localhost:5432/krikbuzz_live?schema=public
     ```

2. **Or connect a managed PostgreSQL instance** (Neon, Supabase, RDS, etc.):
   - Set `DATABASE_URL` in `.env` to your provider's connection string (including `?sslmode=require` if required).

## Prisma & Database Verification

Once PostgreSQL is running and `.env` is configured:

```bash
npm run prisma:validate
npm run prisma:generate
npm run prisma:migrate
npm run db:verify
```

## Running the Application

### Development (Backend + Frontend)

```bash
npm run dev
```

Or run them separately:

```bash
npm run dev:backend   # http://localhost:4000 (API) & ws://localhost:4000/ws
npm run dev:frontend  # http://localhost:5173
```

### Production Build & Start

```bash
npm run build
npm run start
```

### Verification Commands

```bash
npm run typecheck
npm test
npm run prisma:validate
curl http://localhost:4000/api/health
```

Expected health response:

```json
{"status":"ok"}
```

## Phase 2 API Endpoints

### Authentication
- `POST /api/auth/signup` — Register a `FAN` account (`{ email, password, username?, displayName?, name? }`). Public signup forbids `ADMIN` role assignment (`403`). Returns `{ token, user }`.
- `POST /api/auth/login` — Authenticate (`{ email, password }`). Returns `{ token, user }`.

### Matches & Deliveries
- `GET /api/matches` — List matches (including mandatory `demo` match) with stats derived strictly from persisted deliveries.
- `GET /api/matches/:id` — Get single match with derived stats.
- `GET /api/matches/:id/balls?since=<seq>` — Return all balls for match `:id` with `seq > since`, ordered by `seq` ascending.

### Admin Simulation (`ADMIN` JWT required)
- `POST /api/matches/:id/simulate` — Requires header `Authorization: Bearer <admin-jwt>`.

Exact request body schema (all fields optional; `{}` generates 1 weighted random cricket delivery):

```json
{
  "outcome": "DOT | SINGLE | TWO | THREE | FOUR | SIX | WICKET | WIDE | NO_BALL | BYE | LEG_BYE",
  "count": 1,
  "runsScored": 0,
  "extras": 0,
  "extraType": "NONE | WIDE | NO_BALL | BYE | LEG_BYE | PENALTY",
  "isWicket": false,
  "wicketType": "NONE | BOWLED | CAUGHT | LBW | RUN_OUT | STUMPED | HIT_WICKET | RETIRED_HURT | OBSTRUCTING_FIELD",
  "dismissedPlayer": "string",
  "batsmanName": "string",
  "nonStrikerName": "string",
  "bowlerName": "string",
  "commentary": "string",
  "resetIfCompleted": false
}
```

Rules:
- Provide either `outcome` preset **or** custom delivery fields (`runsScored`, `extras`, `extraType`, `isWicket`, `wicketType`), not both.
- `count` accepts integers `1..20` (default `1`); custom delivery fields are only permitted when `count` is `1`.
- Returns `201 Created` with `{ match, balls, latestBall }`.

### Predictions & Leaderboard (Phase 4)
- `POST /api/matches/:id/predictions` — `FAN` JWT required (`ADMIN` rejected with `403`). Request: `{ innings: 1 | 2, over: 0..maxOvers-1, bucket: "0-5" | "6-10" | "11+" }`. Locked once the first ball of the target over is recorded (`409`).
- `GET /api/matches/:id/leaderboard` — Returns deterministic match leaderboard sorted by `totalPoints DESC`, `exactPredictions DESC`, `adjacentPredictions DESC`, `displayName ASC`, `userId ASC`.

### Real-Time WebSocket Stream (Phase 3 & 5)
- `ws://localhost:4000/ws?matchId=<id>&since=<seq>` — Replays persisted balls with `seq > since` and transitions gaplessly to live `{ type: "ball" }`, `{ type: "commentary" }`, and `{ type: "chat" }` events.

### Fan Chat & AI Engine (Phase 5)
- `POST /api/matches/:id/ask` — Grounded match Q&A (`{ question }`) computed from PostgreSQL records (`{ answer }`).
- `GET /api/matches/:id/chat` — Returns persisted match chat messages.
- `POST /api/matches/:id/chat` — Authenticated user chat (`{ text }`, max 300 chars), protected by per-user rate limiting (5 messages / 10s → `429`) and AI/deterministic moderation (`422` on abuse/harassment/hate/threats).

