package http

import (
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"time"

	"spendpilot/internal/config"
	"spendpilot/internal/domain"
	"spendpilot/internal/rules"
	"spendpilot/internal/tenant"

	"github.com/google/uuid"
)

// respondJSON writes a JSON response with the given status code.
func respondJSON(w http.ResponseWriter, status int, data interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(data)
}

// respondError writes a JSON error response.
func respondError(w http.ResponseWriter, status int, message string) {
	respondJSON(w, status, map[string]string{"error": message})
}

// respondNotImplemented writes an honest 501 for endpoints that are not yet
// backed by real functionality. Documentation (openapi.yaml / README) marks
// these endpoints as unimplemented as well.
func respondNotImplemented(w http.ResponseWriter, what string) {
	respondJSON(w, http.StatusNotImplemented, map[string]string{
		"error":   "not_implemented",
		"message": what + " is not implemented in this build. It requires the PostgreSQL persistence layer, which is not yet wired into the API server.",
	})
}

// subscriptionRecord pairs a subscription with its contract data (auto-renewal
// and notice deadline live on the contracts table in the SQL schema) and the
// normalized vendor name captured at creation time.
type subscriptionRecord struct {
	sub              domain.Subscription
	vendorNormalized string
	autoRenewal      bool
	noticeDeadline   *time.Time
}

// API holds the HTTP handlers and an in-memory backing store. Persistence is
// process-local: data created through this API is served back faithfully, but
// it is not shared across processes or restarts. Endpoints that require the
// PostgreSQL layer without any in-memory equivalent return an honest 501.
type API struct {
	mu       sync.RWMutex
	cfg      config.Config
	vendors  map[string]uuid.UUID // normalized vendor name -> generated vendor id
	subs     []subscriptionRecord
	findings []domain.Finding
	audit    []domain.AuditEvent
}

// NewAPI builds the handler set with an empty in-memory store.
func NewAPI(cfg config.Config) *API {
	return &API{
		cfg:      cfg,
		vendors:  make(map[string]uuid.UUID),
		subs:     []subscriptionRecord{},
		findings: []domain.Finding{},
		audit:    []domain.AuditEvent{},
	}
}

// recordAudit appends an immutable audit event for the tenant (in-memory).
func (a *API) recordAudit(tc tenant.TenantContext, eventType, entityType, entityID string, before, after map[string]interface{}) {
	a.audit = append(a.audit, domain.AuditEvent{
		ID:             uuid.New(),
		OrganizationID: tc.OrganizationID,
		ActorUserID:    &tc.UserID,
		EventType:      eventType,
		EntityType:     entityType,
		EntityID:       entityID,
		BeforeJSON:     before,
		AfterJSON:      after,
		TraceID:        tc.TraceID,
		CreatedAt:      time.Now().UTC(),
	})
}

// HandleDashboard returns an aggregated dashboard summary computed from the
// tenant's in-memory data.
func (a *API) HandleDashboard(w http.ResponseWriter, r *http.Request) {
	tc := tenant.MustFromContext(r.Context())
	a.mu.RLock()
	defer a.mu.RUnlock()

	var annualSpend int64
	for _, rec := range a.subs {
		if rec.sub.OrganizationID != tc.OrganizationID || rec.sub.Status != "active" {
			continue
		}
		annualSpend += rules.AnnualCostMinor(toRuleInput(rec))
	}

	var potentialSavings int64
	criticalAlerts := 0
	renewalsSoon := 0
	for _, f := range a.findings {
		if f.OrganizationID != tc.OrganizationID || f.Status != "open" {
			continue
		}
		potentialSavings += f.AnnualSavingsMinor
		if f.Severity == domain.SeverityCritical {
			criticalAlerts++
		}
		if f.Type == domain.FindingRenewal || f.Type == domain.FindingAutoRenewalRisk {
			renewalsSoon++
		}
	}

	respondJSON(w, http.StatusOK, map[string]interface{}{
		"organization_id":         tc.OrganizationID,
		"annual_spend_minor":      annualSpend,
		"potential_savings_minor": potentialSavings,
		"critical_alerts":         criticalAlerts,
		"renewals_soon":           renewalsSoon,
		"currency":                "EUR",
	})
}

// HandleListSubscriptions returns subscriptions for the tenant.
func (a *API) HandleListSubscriptions(w http.ResponseWriter, r *http.Request) {
	tc := tenant.MustFromContext(r.Context())
	a.mu.RLock()
	defer a.mu.RUnlock()

	out := []domain.Subscription{}
	for _, rec := range a.subs {
		if rec.sub.OrganizationID == tc.OrganizationID {
			out = append(out, rec.sub)
		}
	}
	respondJSON(w, http.StatusOK, map[string]interface{}{
		"organization_id": tc.OrganizationID,
		"subscriptions":   out,
		"total":           len(out),
	})
}

type createSubscriptionRequest struct {
	VendorName      string                `json:"vendor_name"`
	ApplicationName string                `json:"application_name"`
	SeatsPurchased  int                   `json:"seats_purchased"`
	SeatsAssigned   int                   `json:"seats_assigned"`
	UnitPriceMinor  int64                 `json:"unit_price_minor"`
	BillingCadence  domain.BillingCadence `json:"billing_cadence"`
	Currency        string                `json:"currency"`
	Category        string                `json:"category"`
	OwnerName       string                `json:"owner_name"`
	Department      string                `json:"department"`
	Status          string                `json:"status"`
	Source          string                `json:"source"`
	AutoRenewal     bool                  `json:"auto_renewal"`
	NoticeDeadline  *time.Time            `json:"notice_deadline"`
}

// HandleCreateSubscription creates a subscription in the in-memory store.
func (a *API) HandleCreateSubscription(w http.ResponseWriter, r *http.Request) {
	tc := tenant.MustFromContext(r.Context())

	var req createSubscriptionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "invalid JSON request body")
		return
	}
	if req.VendorName == "" || req.ApplicationName == "" {
		respondError(w, http.StatusBadRequest, "vendor_name and application_name are required")
		return
	}
	if req.SeatsPurchased < 0 || req.UnitPriceMinor < 0 {
		respondError(w, http.StatusBadRequest, "seats_purchased and unit_price_minor must be non-negative")
		return
	}
	switch req.BillingCadence {
	case domain.CadenceMonthly, domain.CadenceQuarterly, domain.CadenceAnnual:
	default:
		respondError(w, http.StatusBadRequest, "billing_cadence must be one of: monthly, quarterly, annual")
		return
	}
	if req.Currency == "" {
		req.Currency = "EUR"
	}
	if req.Status == "" {
		req.Status = "active"
	}
	if req.Source == "" {
		req.Source = "manual"
	}

	now := time.Now().UTC()
	a.mu.Lock()
	defer a.mu.Unlock()

	vendorNormalized := normalizeVendorName(req.VendorName)
	vendorID, ok := a.vendors[vendorNormalized]
	if !ok {
		vendorID = uuid.New()
		a.vendors[vendorNormalized] = vendorID
	}

	sub := domain.Subscription{
		ID:             uuid.New(),
		OrganizationID: tc.OrganizationID,
		VendorID:       vendorID,
		Application:    req.ApplicationName,
		Category:       req.Category,
		OwnerName:      req.OwnerName,
		Department:     req.Department,
		SeatsPurchased: req.SeatsPurchased,
		SeatsAssigned:  req.SeatsAssigned,
		UnitPriceMinor: req.UnitPriceMinor,
		BillingCadence: req.BillingCadence,
		Currency:       req.Currency,
		Status:         req.Status,
		Source:         req.Source,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	a.subs = append(a.subs, subscriptionRecord{
		sub:              sub,
		vendorNormalized: vendorNormalized,
		autoRenewal:      req.AutoRenewal,
		noticeDeadline:   req.NoticeDeadline,
	})
	a.recordAudit(tc, "subscription.created", "subscription", sub.ID.String(), nil, map[string]interface{}{
		"application_name": sub.Application,
		"seats_purchased":  sub.SeatsPurchased,
		"unit_price_minor": sub.UnitPriceMinor,
		"billing_cadence":  sub.BillingCadence,
	})

	respondJSON(w, http.StatusCreated, sub)
}

// HandleListFindings returns findings for the tenant.
func (a *API) HandleListFindings(w http.ResponseWriter, r *http.Request) {
	tc := tenant.MustFromContext(r.Context())
	a.mu.RLock()
	defer a.mu.RUnlock()

	out := []domain.Finding{}
	for _, f := range a.findings {
		if f.OrganizationID == tc.OrganizationID {
			out = append(out, f)
		}
	}
	respondJSON(w, http.StatusOK, map[string]interface{}{
		"organization_id": tc.OrganizationID,
		"findings":        out,
		"total":           len(out),
	})
}

type evaluateRequest struct {
	DryRun *bool `json:"dry_run"`
}

// HandleEvaluateRules runs the deterministic detection engine over the
// tenant's subscriptions. With dry_run (default true) findings are returned
// but not stored; otherwise they are persisted to the in-memory store.
func (a *API) HandleEvaluateRules(w http.ResponseWriter, r *http.Request) {
	tc := tenant.MustFromContext(r.Context())

	dryRun := true
	if r.Body != nil {
		var req evaluateRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err == nil && req.DryRun != nil {
			dryRun = *req.DryRun
		}
	}

	now := time.Now().UTC()
	a.mu.Lock()
	defer a.mu.Unlock()

	inputs := []rules.InputSubscription{}
	for _, rec := range a.subs {
		if rec.sub.OrganizationID == tc.OrganizationID {
			inputs = append(inputs, toRuleInput(rec))
		}
	}

	findings := rules.EvaluateSpendRules(inputs, now)

	if !dryRun {
		a.findings = append(a.findings, findings...)
		a.recordAudit(tc, "findings.evaluated", "finding_batch", now.Format(time.RFC3339), nil, map[string]interface{}{
			"evaluated_subscriptions": len(inputs),
			"findings_created":        len(findings),
			"dry_run":                 false,
		})
	}

	respondJSON(w, http.StatusOK, map[string]interface{}{
		"organization_id":         tc.OrganizationID,
		"findings":                findings,
		"evaluated_subscriptions": len(inputs),
		"dry_run":                 dryRun,
		"rule_version":            "1.0.0",
	})
}

// toRuleInput converts a stored subscription record into a rules engine input.
func toRuleInput(rec subscriptionRecord) rules.InputSubscription {
	return rules.InputSubscription{
		ID:                   rec.sub.ID,
		OrganizationID:       rec.sub.OrganizationID,
		ApplicationName:      rec.sub.Application,
		NormalizedVendorName: rec.vendorNormalized,
		SeatsPurchased:       rec.sub.SeatsPurchased,
		UnitPriceMinor:       rec.sub.UnitPriceMinor,
		BillingCadence:       rec.sub.BillingCadence,
		Currency:             rec.sub.Currency,
		ActiveUsers:          rec.sub.SeatsAssigned, // no usage pipeline in-memory; assigned seats stand in for active users
		UsageEvents:          0,
		AutoRenewal:          rec.autoRenewal,
		NoticeDeadline:       rec.noticeDeadline,
	}
}

// HandleListApprovals is not implemented (requires PostgreSQL).
func (a *API) HandleListApprovals(w http.ResponseWriter, r *http.Request) {
	respondNotImplemented(w, "Listing approval requests")
}

// HandleCreateApproval is not implemented (requires PostgreSQL).
func (a *API) HandleCreateApproval(w http.ResponseWriter, r *http.Request) {
	respondNotImplemented(w, "Creating approval requests")
}

// HandleDecideApproval is not implemented (requires PostgreSQL).
func (a *API) HandleDecideApproval(w http.ResponseWriter, r *http.Request) {
	respondNotImplemented(w, "Recording approval decisions")
}

// HandleListNegotiations is not implemented (requires PostgreSQL).
func (a *API) HandleListNegotiations(w http.ResponseWriter, r *http.Request) {
	respondNotImplemented(w, "Listing negotiation threads")
}

// HandleAdvanceNegotiation is not implemented (requires PostgreSQL).
func (a *API) HandleAdvanceNegotiation(w http.ResponseWriter, r *http.Request) {
	respondNotImplemented(w, "Advancing negotiation state")
}

// HandleListAuditEvents returns audit events recorded by this process.
// Note: events live in the in-memory store, not in the immutable
// PostgreSQL audit_events table, which is not yet wired in.
func (a *API) HandleListAuditEvents(w http.ResponseWriter, r *http.Request) {
	tc := tenant.MustFromContext(r.Context())
	a.mu.RLock()
	defer a.mu.RUnlock()

	out := []domain.AuditEvent{}
	for _, ev := range a.audit {
		if ev.OrganizationID == tc.OrganizationID {
			out = append(out, ev)
		}
	}
	respondJSON(w, http.StatusOK, map[string]interface{}{
		"organization_id": tc.OrganizationID,
		"events":          out,
		"total":           len(out),
	})
}

// normalizeVendorName lowercases and trims a vendor name so that the duplicate
// rule groups vendors consistently. This mirrors the TS canonical behavior.
func normalizeVendorName(name string) string {
	return strings.ToLower(strings.TrimSpace(name))
}
