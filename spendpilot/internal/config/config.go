package config

import (
	"fmt"
	"os"
	"strconv"
)

// Config holds all environment-driven configuration for SpendPilot.
//
// Secrets (JWT secret, database connection string) have NO defaults in code:
// they must be supplied via the environment, and Load fails loudly naming the
// missing variable. The only dev-only default values (a documented local
// Postgres DSN and local Redis URL) are allowed exclusively behind
// SPENDPILOT_DEV_AUTH=1, and that flag is itself refused outright when
// SPENDPILOT_ENV=production (F-07).
type Config struct {
	// Env names the deployment environment (SPENDPILOT_ENV): "development"
	// (default) or "production". Production refuses unsafe dev-only settings.
	Env         string
	Port        int
	DatabaseURL string
	RedisURL    string
	JWTSecret   string
	SandboxMode bool
	LogLevel    string
	CORSOrigins string
	// DevAuth enables header-based identity bypassing JWT verification.
	// Default off; requires explicit SPENDPILOT_DEV_AUTH=1.
	DevAuth bool
	// TLSCertFile / TLSKeyFile point at PEM files for serving HTTP over TLS.
	// When both are set the API listens with TLS; otherwise plain HTTP
	// (intended for local dev or when TLS terminates at a reverse proxy).
	TLSCertFile string
	TLSKeyFile  string
}

// devOnlyDefaultDatabaseURL is the ONLY hardcoded credential-like value left in
// the codebase. It is a documented, dev-only connection string for the local
// docker-compose stack and is used only when SPENDPILOT_DEV_AUTH=1. It must
// never be used in production configuration.
const devOnlyDefaultDatabaseURL = "postgres://spendpilot:spendpilot@localhost:5432/spendpilot?sslmode=disable"

// Load reads configuration from environment variables. It returns an error
// naming any missing required variable instead of falling back to secrets.
func Load() (Config, error) {
	devAuth := os.Getenv("SPENDPILOT_DEV_AUTH") == "1"
	env := getEnv("SPENDPILOT_ENV", "development")

	// F-07: the dev-auth flag disables JWT verification entirely and trusts
	// client-supplied identity headers. Refuse to boot in production rather
	// than rely on operators never flipping the flag.
	if devAuth && env == "production" {
		return Config{}, fmt.Errorf("SPENDPILOT_DEV_AUTH=1 is forbidden when SPENDPILOT_ENV=production: it disables JWT verification and trusts client-supplied identity headers")
	}

	port, err := strconv.Atoi(getEnv("PORT", "8080"))
	if err != nil {
		return Config{}, fmt.Errorf("invalid PORT value: %w", err)
	}

	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		if devAuth {
			// Documented dev-only default, allowed only behind the dev flag.
			databaseURL = devOnlyDefaultDatabaseURL
		} else {
			return Config{}, fmt.Errorf("missing required environment variable DATABASE_URL (PostgreSQL connection string)")
		}
	}

	jwtSecret := os.Getenv("SPENDPILOT_JWT_SECRET")
	if jwtSecret == "" {
		if devAuth {
			// With dev auth bypass active there is no token verification, so a
			// placeholder secret is acceptable. This value is NOT a secret and
			// is never used to verify real tokens.
			jwtSecret = "dev-only-placeholder-not-a-secret"
		} else {
			return Config{}, fmt.Errorf("missing required environment variable SPENDPILOT_JWT_SECRET (HS256 signing secret for Bearer tokens)")
		}
	}

	redisURL := os.Getenv("REDIS_URL")
	if redisURL == "" {
		if devAuth {
			redisURL = "redis://localhost:6379"
		} else {
			return Config{}, fmt.Errorf("missing required environment variable REDIS_URL")
		}
	}

	return Config{
		Env:         env,
		Port:        port,
		DatabaseURL: databaseURL,
		RedisURL:    redisURL,
		JWTSecret:   jwtSecret,
		SandboxMode: getEnv("SANDBOX_MODE", "true") == "true",
		LogLevel:    getEnv("LOG_LEVEL", "info"),
		CORSOrigins: getEnv("CORS_ORIGINS", "http://localhost:5173"),
		DevAuth:     devAuth,
		TLSCertFile: os.Getenv("SPENDPILOT_TLS_CERT_FILE"),
		TLSKeyFile:  os.Getenv("SPENDPILOT_TLS_KEY_FILE"),
	}, nil
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
