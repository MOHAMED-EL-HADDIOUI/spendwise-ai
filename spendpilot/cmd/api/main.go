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
	server := &http.Server{Addr: addr, Handler: router}
	if cfg.TLSCertFile != "" && cfg.TLSKeyFile != "" {
		log.Printf("SpendPilot API starting on %s (sandbox=%t, devAuth=%t, tls=on)", addr, cfg.SandboxMode, cfg.DevAuth)
		// Serve over TLS when cert/key paths are configured
		// (SPENDPILOT_TLS_CERT_FILE / SPENDPILOT_TLS_KEY_FILE).
		if err := server.ListenAndServeTLS(cfg.TLSCertFile, cfg.TLSKeyFile); err != nil {
			log.Fatalf("server failed: %v", err)
		}
		return
	}
	log.Printf("WARNING: serving plain HTTP — set SPENDPILOT_TLS_CERT_FILE and SPENDPILOT_TLS_KEY_FILE to enable TLS, or terminate TLS at a reverse proxy")
	log.Printf("SpendPilot API starting on %s (sandbox=%t, devAuth=%t, tls=off)", addr, cfg.SandboxMode, cfg.DevAuth)
	if err := server.ListenAndServe(); err != nil {
		log.Fatalf("server failed: %v", err)
	}
}
