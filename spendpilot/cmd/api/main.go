package main

import (
	"fmt"
	"log"
	"net/http"

	"spendpilot/internal/config"
	sphttp "spendpilot/internal/http"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		// Fail loudly at startup naming the missing/invalid environment variable.
		log.Fatalf("configuration error: %v", err)
	}

	if cfg.DevAuth {
		log.Printf("WARNING: SPENDPILOT_DEV_AUTH=1 is active — JWT verification is DISABLED and identity falls back to client-supplied headers. NEVER use this in production.")
	}

	router := sphttp.NewRouter(cfg, sphttp.NewAPI(cfg))

	addr := fmt.Sprintf(":%d", cfg.Port)
	log.Printf("SpendPilot API starting on %s (sandbox=%t, devAuth=%t)", addr, cfg.SandboxMode, cfg.DevAuth)
	if err := http.ListenAndServe(addr, router); err != nil {
		log.Fatalf("server failed: %v", err)
	}
}
