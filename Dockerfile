# MSM QC Inspection System - production image.
#
#   docker build -t msm-qc:1.0.0 .
#
# Three stages: install dependencies, build, and a small runtime image that
# holds only the standalone Next.js server (next.config.ts: output 'standalone')
# and the maintenance commands. It runs as the unprivileged "node" user.

ARG NODE_IMAGE=node:26-bookworm-slim

# ---- dependencies ------------------------------------------------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# ---- build -------------------------------------------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# No database is needed, or reachable, during the build.
RUN mkdir -p public && npm run build
RUN test -f .next/standalone/server.js \
 || { echo "No .next/standalone/server.js after the build: next.config.ts must set output: 'standalone'." >&2; exit 1; }
# The maintenance commands as single files, so that the runtime image needs
# neither the sources nor the development dependencies.
RUN npx esbuild \
      scripts/db-migrate.ts scripts/db-seed.ts scripts/db-schema.ts scripts/user-reset-password.ts \
      --bundle --platform=node --target=node22 --format=cjs \
      --outdir=tools --out-extension:.js=.cjs \
      --external:pg-native --external:pg-cloudflare \
      --log-level=warning

# ---- runtime -----------------------------------------------------------------
FROM ${NODE_IMAGE} AS run
ARG VERSION=1.0.0
LABEL org.opencontainers.image.title="MSM QC Inspection System" \
      org.opencontainers.image.description="Quality control inspection records for the Medium Sections Mill" \
      org.opencontainers.image.version="${VERSION}"
WORKDIR /app
# HOSTNAME is set here on purpose: Docker would otherwise set it to the
# container's name, and the server would listen on that address only.
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/tools ./tools
USER node
EXPOSE 3000
# Healthy while /api/health answers: it reads from the database, so an
# unreachable database (an answer of 500) counts as unhealthy.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.status < 500 ? 0 : 1), () => process.exit(1))"
CMD ["node", "server.js"]
