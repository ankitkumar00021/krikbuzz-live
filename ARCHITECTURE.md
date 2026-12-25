# Krikbuzz Live — Architecture (Phase 1 Foundation)

## 1. System Overview

Krikbuzz Live is structured as an **npm workspaces monorepo** under `krikbuzz-live/` with strict separation between the client SPA (`frontend/`) and the REST + WebSocket API server (`backend/`).

```text
[React + Vite Frontend :5173]
        │
        ├── HTTP/JSON (Axios + CORS) ──▶ [Express API :4000/api]
        └── WebSocket (ws)           ──▶ [WS Server  :4000/ws]
                                                │
                                         [Prisma Client]
                                                │
                                          [PostgreSQL]
```

## 2. Backend Architecture (`backend/`)

- **Runtime & Language**: Node.js + Express + strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitReturns: true`).
- **Configuration (`src/config/env.ts`)**: Loads `.env` via `dotenv` and validates all environment variables at startup with `zod`. Fails fast on invalid types or missing production secrets (`JWT_SECRET`, `DATABASE_URL`).
- **Logging (`src/utils/logger.ts`, `src/middleware/requestLogger.ts`)**: Structured JSON logger filtered by `LOG_LEVEL`, paired with request ID propagation (`x-request-id`) and latency tracking.
- **CORS (`src/app.ts`)**: Explicit allowlist parsed from `CORS_ORIGIN`, supporting separate frontend/backend origins with credentials.
- **Validation (`src/middleware/validate.ts`)**: Reusable Zod schema validator for `req.body`, `req.query`, and `req.params`.
- **Error Handling (`src/middleware/errorHandler.ts`, `src/middleware/notFoundHandler.ts`, `src/utils/AppError.ts`)**: Centralized middleware translating `AppError`, `ZodError`, Prisma `PrismaClientKnownRequestError`, and malformed JSON errors into uniform JSON error payloads without leaking stack traces in production.
- **WebSockets (`src/ws/index.ts`)**: `ws` `WebSocketServer` bound to the shared Node HTTP server at `/ws`, ready for Phase 2 live commentary and prediction broadcasts.
- **Health Endpoint (`src/routes/health.routes.ts`)**: `GET /api/health` returning HTTP `200` with `{"status":"ok"}`.

## 3. Database Architecture (`backend/prisma/schema.prisma`)

PostgreSQL via Prisma ORM with five core domain models:

| Model | Purpose | Key Constraints & Indexes |
| --- | --- | --- |
| `User` | Accounts, roles (`USER`, `SCORER`, `ADMIN`), bcrypt password hashes | Unique `email`, `username`; indexes on `role`, `createdAt` |
| `Match` | Cricket fixtures, format (`T20`, `ODI`, `TEST`, `T10`), live scores, status | Optional unique `externalId`; indexes on `(status, scheduledAt)`, `format` |
| `Ball` | Ball-by-ball deliveries, extras, wickets, commentary, running totals | Unique `(matchId, innings, overNumber, ballNumber, sequence)`; indexes on `(matchId, innings, overNumber)`, `(matchId, createdAt)` |
| `Prediction` | User wagers and AI model predictions (`WIN_PROBABILITY`, etc.) | Unique `(matchId, userId, type, targetOver)`; indexes on `(matchId, type, status)`, `(userId, createdAt)` |
| `ChatMessage` | Per-match live chat messages with moderation/pin flags | Indexes on `(matchId, createdAt)`, `(userId, createdAt)` |

## 4. Frontend Architecture (`frontend/`)

- **Stack**: React 19, Vite, strict TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), React Router v7, Lucide React, and Axios.
- **API Integration (`src/services/api.ts`)**: Centralized Axios instance configured via `VITE_API_BASE_URL` with credentials enabled.
- **Phase 1 Scope**: Minimal `FoundationStatusPage` verifying connectivity with `GET /api/health`. Domain UI screens are deferred to subsequent phases.
