# Builds @smogon/calc by cloning smogon/damage-calc from GitHub at build time.
# Build context: the champions-mcp/ directory (no sibling damage-calc/ needed).
#
# Built automatically by `docker compose build` / `docker compose up --build`.
#
# Standalone:
#   docker build -f docker/calc/Dockerfile -t champions-calc:latest .
FROM node:20-alpine AS build
WORKDIR /repo
# Clone the latest damage-calc; calc/tsconfig.json extends ../tsconfig.json
# so we need the repo root present (--depth=1 keeps the layer small).
RUN apk add --no-cache git \
 && git clone --depth=1 https://github.com/smogon/damage-calc .
WORKDIR /repo/calc
# Champions mechanics lack the damage effect of items newer regulations made
# legal (Choice Band/Specs, Assault Vest); patch the source before compiling.
COPY docker/calc/patch-champions-src.js /patch-champions-src.js
RUN node /patch-champions-src.js /repo/calc/src/mechanics/champions.ts
# --ignore-scripts: skip the browser bundler; we only need `tsc`.
RUN npm ci --ignore-scripts && npx tsc -p .
# Patch each regulation's species, Mega forms and held items into the
# Champions gen-0 dataset. smogon/damage-calc may lag regulation updates; this
# is the local fix until upstream merges (entries it already has are kept).
COPY docker/calc/patch-champions.js /patch-champions.js
RUN node /patch-champions.js /repo/calc/dist
# Record which damage-calc commit was built (logged at startup, served on /health).
RUN git -C /repo rev-parse --short HEAD > /repo/calc/dist/.commit

# --- runtime stage: slim image without git/npm/tsc, just the compiled output ---
FROM node:20-alpine
WORKDIR /app
# Only the compiled library is needed at runtime (data is self-contained).
COPY --from=build /repo/calc/dist /app/calc/dist
COPY docker/calc/bridge.js /app/bridge.js
COPY docker/calc/server.js /app/server.js
COPY docker/common/log.js /app/log.js
# Default: one-shot stdin→stdout bridge (standalone use).
# Override CMD to /app/server.js for the docker-compose HTTP sidecar.
ENTRYPOINT ["node"]
CMD ["/app/bridge.js"]
