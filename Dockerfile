# Immer auf der Architektur des Bau-Rechners bauen: Das Ergebnis ist reines JavaScript und läuft überall.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5-slim AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
# Server samt MCP-SDK zu einer Datei bündeln, damit das fertige Image ohne node_modules auskommt
RUN bun run build && bun build server/index.ts --target=bun --outfile=out/server/index.js

FROM oven/bun:1.4.5-slim
WORKDIR /app
ENV NODE_ENV=production PORT=4320
COPY --from=build /app/out/server server
COPY --from=build /app/dist dist
USER bun
EXPOSE 4320
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s \
  CMD ["bun", "-e", "process.exit((await fetch(`http://127.0.0.1:${process.env.PORT}/health`)).ok ? 0 : 1)"]
CMD ["bun", "server/index.js"]
