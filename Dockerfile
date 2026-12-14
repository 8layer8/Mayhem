# syntax=docker/dockerfile:1

# --- Build stage: install all deps and build client + server ---
FROM node:22-alpine AS build
WORKDIR /app

# Install dependencies (uses the lockfile for reproducible builds).
COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN npm ci

# Build both workspaces.
COPY . .
RUN npm run build

# Reinstall production deps for the server workspace only (drops hoisted client
# packages like react-router from the runtime node_modules tree).
RUN rm -rf node_modules && npm ci --omit=dev --workspace=@mayhem/server

# --- Runtime stage: minimal image serving the built app ---
FROM node:22-alpine AS runtime
RUN apk update && apk upgrade && apk add --no-cache tini \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
        /usr/local/lib/node_modules/corepack /usr/local/bin/corepack
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
ENV DATA_DIR=/data

# Bring in production node_modules and the built artifacts, preserving the
# workspace layout the server expects (server/dist resolves ../../client/dist).
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/server/package.json ./server/package.json
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/client/dist ./client/dist

# Persisted client identifier lives here; owned by the runtime user.
RUN mkdir -p /data && chown -R node:node /data

USER node
EXPOSE 8080
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server/dist/index.js"]
