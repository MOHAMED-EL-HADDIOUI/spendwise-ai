.PHONY: dev test build lint migrate up down clean

# Development
dev:
	go run ./cmd/api

# Testing
test:
	go test ./... -v -count=1

test-cover:
	go test ./... -coverprofile=coverage.out
	go tool cover -html=coverage.out -o coverage.html

# Build
build:
	go build -o bin/spendpilot-api ./cmd/api
	go build -o bin/spendpilot-migrate ./cmd/migrate

# Lint
lint:
	golangci-lint run ./...

# Database
migrate:
	go run ./cmd/migrate

# Docker
up:
	docker compose up -d

down:
	docker compose down

logs:
	docker compose logs -f api

# Clean
clean:
	rm -rf bin/ coverage.out coverage.html
