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
npm run prisma:validate
curl http://localhost:4000/api/health
```

Expected health response:

```json
{"status":"ok"}
```
