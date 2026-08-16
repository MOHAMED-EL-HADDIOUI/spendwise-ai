# syntax=docker/dockerfile:1

# --- Build stage -----------------------------------------------------------
FROM golang:1.24-alpine AS builder

WORKDIR /src

# Cache the module download layer separately from source changes.
COPY go.mod go.sum ./
RUN go mod download

COPY . .

# Static binary, no CGO required.
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/spendpilot-api ./cmd/api

# --- Runtime stage ----------------------------------------------------------
FROM alpine:3.20

RUN apk add --no-cache ca-certificates tzdata wget \
    && addgroup -S spendpilot \
    && adduser -S -G spendpilot spendpilot

COPY --from=builder /out/spendpilot-api /usr/local/bin/spendpilot-api

USER spendpilot

ENV PORT=8080
EXPOSE 8080

# wget is available in the runtime image for the health probe.
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD wget -q --spider http://127.0.0.1:8080/healthz || exit 1

ENTRYPOINT ["spendpilot-api"]
