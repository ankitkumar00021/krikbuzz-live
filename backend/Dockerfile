# Stage 1: Install full workspace dependencies, generate Prisma client, build backend
FROM node:20-alpine AS builder
WORKDIR /app

RUN apk add --no-cache openssl

COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json

RUN npm ci --maxsockets=5 --fetch-retries=5 --fetch-retry-mintimeout=2000

COPY backend/tsconfig.json backend/tsconfig.json
COPY backend/prisma backend/prisma
COPY backend/scripts backend/scripts
COPY backend/src backend/src

RUN npm run prisma:generate --workspace=backend && npm run build --workspace=backend

# Optional one-shot migrator target (runs prisma migrate deploy without shipping prisma CLI in runtime image)
FROM builder AS migrator
WORKDIR /app/backend
USER node
CMD ["node", "scripts/prisma-with-env.mjs", "migrate", "deploy"]

# Stage 2: Minimal non-root production runtime image
FROM node:20-alpine AS runner
WORKDIR /app

RUN apk add --no-cache openssl

ENV NODE_ENV=production
ENV PORT=4000

COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node backend/package.json backend/package.json
COPY --chown=node:node frontend/package.json frontend/package.json

RUN npm ci --omit=dev --ignore-scripts --maxsockets=5 --fetch-retries=5 --fetch-retry-mintimeout=2000 && npm cache clean --force

COPY --chown=node:node --from=builder /app/backend/prisma backend/prisma
COPY --chown=node:node --from=builder /app/backend/dist backend/dist
COPY --chown=node:node --from=builder /app/node_modules/.prisma node_modules/.prisma
COPY --chown=node:node --from=builder /app/node_modules/@prisma/client node_modules/@prisma/client

WORKDIR /app/backend
USER node

EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/server.js"]
