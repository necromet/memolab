FROM node:26-bookworm-slim AS base
WORKDIR /app

# Native build deps for sharp / canvas-less tooling if needed
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*

COPY package.json ./
COPY packages/config/package.json ./packages/config/
COPY packages/ui/package.json ./packages/ui/

RUN npm install --no-audit --no-fund

COPY . .

RUN npm run build

FROM node:26-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV SERVER_HOST=0.0.0.0
ENV SERVER_PORT=3101

COPY --from=base /app/package.json ./
COPY --from=base /app/node_modules ./node_modules
COPY --from=base /app/packages ./packages
COPY --from=base /app/server ./server
COPY --from=base /app/lib ./lib
COPY --from=base /app/components ./components
COPY --from=base /app/tsconfig.json ./tsconfig.json
COPY --from=base /app/skills ./skills
COPY --from=base /app/dist ./dist

RUN mkdir -p /app/data/storage/objects /app/data/storage/spool

EXPOSE 3101
CMD ["npx", "tsx", "server/index.ts"]
