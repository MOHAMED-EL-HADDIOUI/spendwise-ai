package http

import (
	"net/http"
	"strings"

	"spendpilot/internal/config"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
)

// NewRouter builds the Chi HTTP router with all middleware and route groups.
//
// Every /v1 route is protected by AuthMiddleware: organization id and role are
// taken from the verified JWT claims (BearerAuth), never from client headers.
// Only /healthz is unauthenticated.
func NewRouter(cfg config.Config, api *API) chi.Router {
	r := chi.NewRouter()

	// Global middleware
	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(middleware.Logger)
	r.Use(middleware.Recoverer)
	r.Use(middleware.Compress(5))
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   strings.Split(cfg.CORSOrigins, ","),
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type", "X-Organization-ID"},
		ExposedHeaders:   []string{"X-Request-Id"},
		AllowCredentials: true,
		MaxAge:           300,
	}))

	// Health check (no auth)
	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		w.Write([]byte(`{"status":"ok","version":"1.0.0"}`))
	})

	auth := NewAuthMiddleware(cfg.JWTSecret, cfg.DevAuth)

	// API v1 routes (tenant-scoped via verified JWT claims)
	r.Route("/v1", func(r chi.Router) {
		r.Use(auth.Handler)

		r.Get("/dashboard", api.HandleDashboard)
		r.Get("/subscriptions", api.HandleListSubscriptions)
		r.Post("/subscriptions", api.HandleCreateSubscription)
		r.Get("/findings", api.HandleListFindings)
		r.Post("/findings/evaluate", api.HandleEvaluateRules)
		r.Get("/approvals", api.HandleListApprovals)
		r.Post("/approvals", api.HandleCreateApproval)
		r.Post("/approvals/{id}/decide", api.HandleDecideApproval)
		r.Get("/negotiations", api.HandleListNegotiations)
		r.Post("/negotiations/{id}/advance", api.HandleAdvanceNegotiation)
		r.Get("/audit", api.HandleListAuditEvents)
	})

	return r
}
