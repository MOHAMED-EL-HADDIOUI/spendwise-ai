package config

import (
	"os"
	"strings"
	"testing"
)

// allLoadVars is every environment variable Load() reads; tests isolate from
// the developer's real environment by unsetting them all first.
var allLoadVars = []string{
	"SPENDPILOT_DEV_AUTH", "SPENDPILOT_ENV", "PORT", "DATABASE_URL",
	"SPENDPILOT_JWT_SECRET", "REDIS_URL", "SANDBOX_MODE", "LOG_LEVEL", "CORS_ORIGINS",
}

// setEnvs isolates the test environment: unsets every var Load reads, then
// applies the given ones, restoring prior values on cleanup.
func setEnvs(t *testing.T, vars map[string]string) {
	t.Helper()
	for _, k := range allLoadVars {
		old, hadOld := os.LookupEnv(k)
		if v, ok := vars[k]; ok {
			os.Setenv(k, v)
		} else {
			os.Unsetenv(k)
		}
		t.Cleanup(func() {
			if hadOld {
				os.Setenv(k, old)
			} else {
				os.Unsetenv(k)
			}
		})
	}
}

// validProdEnv is the minimal complete environment for a production boot.
func validProdEnv() map[string]string {
	return map[string]string{
		"SPENDPILOT_ENV":        "production",
		"DATABASE_URL":          "postgres://prod:prod@db:5432/spendpilot?sslmode=require",
		"SPENDPILOT_JWT_SECRET": "prod-secret-value",
		"REDIS_URL":             "redis://redis:6379",
	}
}

func TestLoadRefusesDevAuthInProduction(t *testing.T) {
	env := validProdEnv()
	env["SPENDPILOT_DEV_AUTH"] = "1"
	setEnvs(t, env)

	_, err := Load()
	if err == nil {
		t.Fatal("Load() must refuse SPENDPILOT_DEV_AUTH=1 when SPENDPILOT_ENV=production")
	}
	if !strings.Contains(err.Error(), "SPENDPILOT_DEV_AUTH") {
		t.Fatalf("error should name the offending variable, got: %v", err)
	}
}

func TestLoadProductionWithCompleteEnv(t *testing.T) {
	setEnvs(t, validProdEnv())

	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load() unexpected error: %v", err)
	}
	if cfg.Env != "production" {
		t.Fatalf("Env = %q, want production", cfg.Env)
	}
	if cfg.DevAuth {
		t.Fatal("DevAuth must be false when the flag is unset")
	}
	if cfg.JWTSecret != "prod-secret-value" {
		t.Fatalf("JWTSecret not read from environment: %q", cfg.JWTSecret)
	}
}

func TestLoadDevAuthAllowedInDevelopment(t *testing.T) {
	setEnvs(t, map[string]string{
		"SPENDPILOT_DEV_AUTH": "1",
		"SPENDPILOT_ENV":      "development",
	})

	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load() unexpected error in development mode: %v", err)
	}
	if !cfg.DevAuth {
		t.Fatal("DevAuth must be true when SPENDPILOT_DEV_AUTH=1 in development")
	}
	if cfg.DatabaseURL != devOnlyDefaultDatabaseURL {
		t.Fatalf("dev-only database default not applied: %q", cfg.DatabaseURL)
	}
}

func TestLoadEnvDefaultsToDevelopment(t *testing.T) {
	setEnvs(t, map[string]string{
		"DATABASE_URL":          "postgres://x:x@localhost/db",
		"SPENDPILOT_JWT_SECRET": "s",
		"REDIS_URL":             "redis://localhost:6379",
	})

	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load() unexpected error: %v", err)
	}
	if cfg.Env != "development" {
		t.Fatalf("Env = %q, want development default", cfg.Env)
	}
}
