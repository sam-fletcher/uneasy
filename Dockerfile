# Multi-stage build: frontend first, then Go binary, then minimal final image.

# ── Stage 1: Build the Svelte frontend ───────────────────────────────────────
# Keep the Node major in step with frontend/.nvmrc, the `frontend` service in
# docker-compose.yml and node-version in .github/workflows/ci.yml, so CI tests
# the Node that ships.
FROM node:26-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build
# Output: /app/frontend/build/

# ── Stage 2: Build the Go binary ─────────────────────────────────────────────
# Pinned to the patch release go.mod names: the official image runs with
# GOTOOLCHAIN=local, so a floating 1.27 tag that lags a security release
# would refuse to build. Bump both together.
FROM golang:1.27.5-alpine AS go-builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
# Embed the built frontend into the binary
COPY --from=frontend-builder /app/frontend/build ./cmd/server/frontend_dist
# -s -w strips debug symbols (~30% smaller); panic stack traces still work.
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -trimpath -o server ./cmd/server

# ── Stage 3: Minimal runtime image ───────────────────────────────────────────
FROM alpine:3.24
RUN apk --no-cache add ca-certificates tzdata
WORKDIR /app
COPY --from=go-builder /app/server ./server
EXPOSE 8080
# Soft ceiling for the Go runtime's memory (heap + stacks). Idle heap is
# ~4MB and stays under ~15MB with hundreds of connections, so this is never
# hit in normal operation (zero GC overhead) — it exists so a pathological
# spike triggers GC pressure instead of ballooning the container on a
# memory-billed host. Override with -e GOMEMLIMIT=... if the app outgrows it.
ENV GOMEMLIMIT=64MiB
CMD ["./server"]
