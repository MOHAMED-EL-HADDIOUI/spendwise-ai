package domain

import (
	"time"

	"github.com/google/uuid"
)

type OrganizationRole string

const (
	RoleOwner            OrganizationRole = "owner"
	RoleFinanceAdmin     OrganizationRole = "finance_admin"
	RoleProcurementAdmin OrganizationRole = "procurement_admin"
	RoleApprover         OrganizationRole = "approver"
	RoleAnalyst          OrganizationRole = "analyst"
	RoleViewer           OrganizationRole = "viewer"
)

type BillingCadence string

const (
	CadenceMonthly   BillingCadence = "monthly"
	CadenceQuarterly BillingCadence = "quarterly"
	CadenceAnnual    BillingCadence = "annual"
)

type FindingType string

const (
	FindingUnused          FindingType = "unused"
	FindingUnderutilized   FindingType = "underutilized"
	FindingDuplicate       FindingType = "duplicate"
	FindingRenewal         FindingType = "renewal"
	FindingPriceAnomaly    FindingType = "price_anomaly"
	FindingAutoRenewalRisk FindingType = "auto_renewal_risk"
)

type Severity string

const (
	SeverityLow      Severity = "low"
	SeverityMedium   Severity = "medium"
	SeverityHigh     Severity = "high"
	SeverityCritical Severity = "critical"
)

type NegotiationStatus string

const (
	NegotiationCandidate NegotiationStatus = "candidate"
	NegotiationDraft     NegotiationStatus = "draft"
	NegotiationReview    NegotiationStatus = "review"
	NegotiationApproved  NegotiationStatus = "approved"
	NegotiationSent      NegotiationStatus = "sent"
)

type Organization struct {
	ID           uuid.UUID `json:"id"`
	Name         string    `json:"name"`
	BillingPlan  string    `json:"billing_plan"`
	BaseCurrency string    `json:"base_currency"`
	Timezone     string    `json:"timezone"`
	Status       string    `json:"status"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type User struct {
	ID             uuid.UUID        `json:"id"`
	OrganizationID uuid.UUID        `json:"organization_id"`
	Email          string           `json:"email"`
	Name           string           `json:"name"`
	Role           OrganizationRole `json:"role"`
	Status         string           `json:"status"`
	LastLogin      *time.Time       `json:"last_login,omitempty"`
	CreatedAt      time.Time        `json:"created_at"`
	UpdatedAt      time.Time        `json:"updated_at"`
}

type Vendor struct {
	ID             uuid.UUID `json:"id"`
	OrganizationID uuid.UUID `json:"organization_id"`
	CanonicalName  string    `json:"canonical_name"`
	NormalizedName string    `json:"normalized_name"`
	Domains        []string  `json:"domains"`
	Category       string    `json:"category,omitempty"`
	ContactEmail   string    `json:"contact_email,omitempty"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

type Subscription struct {
	ID             uuid.UUID      `json:"id"`
	OrganizationID uuid.UUID      `json:"organization_id"`
	VendorID       uuid.UUID      `json:"vendor_id"`
	Application    string         `json:"application_name"`
	Category       string         `json:"category,omitempty"`
	OwnerName      string         `json:"owner_name,omitempty"`
	Department     string         `json:"department,omitempty"`
	SeatsPurchased int            `json:"seats_purchased"`
	SeatsAssigned  int            `json:"seats_assigned"`
	UnitPriceMinor int64          `json:"unit_price_minor"` // Stored in minor currency units (cents)
	BillingCadence BillingCadence `json:"billing_cadence"`
	Currency       string         `json:"currency"`
	Status         string         `json:"status"`
	Source         string         `json:"source"`
	CreatedAt      time.Time      `json:"created_at"`
	UpdatedAt      time.Time      `json:"updated_at"`
}

type Contract struct {
	ID             uuid.UUID  `json:"id"`
	OrganizationID uuid.UUID  `json:"organization_id"`
	SubscriptionID uuid.UUID  `json:"subscription_id"`
	StartDate      *time.Time `json:"start_date,omitempty"`
	EndDate        *time.Time `json:"end_date,omitempty"`
	AutoRenewal    bool       `json:"auto_renewal"`
	NoticeDeadline *time.Time `json:"notice_deadline,omitempty"`
	DocumentKey    string     `json:"document_key,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at"`
}

type UsageSnapshot struct {
	ID             uuid.UUID  `json:"id"`
	OrganizationID uuid.UUID  `json:"organization_id"`
	SubscriptionID uuid.UUID  `json:"subscription_id"`
	PeriodStart    time.Time  `json:"period_start"`
	PeriodEnd      time.Time  `json:"period_end"`
	ActiveUsers    int        `json:"active_users"`
	TotalUsers     int        `json:"total_users"`
	UsageEvents    int        `json:"usage_events"`
	LastActivityAt *time.Time `json:"last_activity_at,omitempty"`
	Source         string     `json:"source"`
	IngestedAt     time.Time  `json:"ingested_at"`
}

type Finding struct {
	ID                 uuid.UUID              `json:"id"`
	OrganizationID     uuid.UUID              `json:"organization_id"`
	SubscriptionID     uuid.UUID              `json:"subscription_id"`
	Type               FindingType            `json:"type"`
	Severity           Severity               `json:"severity"`
	Evidence           map[string]interface{} `json:"evidence"`
	CalculationInputs  map[string]interface{} `json:"calculation_inputs"`
	AnnualSavingsMinor int64                  `json:"annual_savings_minor"`
	Currency           string                 `json:"currency"`
	Confidence         float64                `json:"confidence"`
	RuleVersion        string                 `json:"rule_version"`
	Status             string                 `json:"status"`
	CreatedAt          time.Time              `json:"created_at"`
	UpdatedAt          time.Time              `json:"updated_at"`
}

type Recommendation struct {
	ID                 uuid.UUID `json:"id"`
	OrganizationID     uuid.UUID `json:"organization_id"`
	FindingID          uuid.UUID `json:"finding_id"`
	ActionType         string    `json:"action_type"`
	Rationale          string    `json:"rationale"`
	Assumptions        []string  `json:"assumptions"`
	AnnualSavingsMinor int64     `json:"annual_savings_minor"`
	Currency           string    `json:"currency"`
	OwnerUserID        uuid.UUID `json:"owner_user_id,omitempty"`
	DueAt              time.Time `json:"due_at,omitempty"`
	Status             string    `json:"status"`
	CreatedAt          time.Time `json:"created_at"`
	UpdatedAt          time.Time `json:"updated_at"`
}

type ApprovalRequest struct {
	ID                uuid.UUID        `json:"id"`
	OrganizationID    uuid.UUID        `json:"organization_id"`
	RecommendationID  uuid.UUID        `json:"recommendation_id"`
	RequesterUserID   uuid.UUID        `json:"requester_user_id"`
	ApproverUserID    *uuid.UUID       `json:"approver_user_id,omitempty"`
	PolicyID          *uuid.UUID       `json:"policy_id,omitempty"`
	ParentApprovalID  *uuid.UUID       `json:"parent_approval_id,omitempty"`
	RequiredRole      OrganizationRole `json:"required_role"`
	RequiredApprovals int              `json:"required_approvals"`
	Decision          string           `json:"decision"`
	Comments          string           `json:"comments,omitempty"`
	ExpiresAt         time.Time        `json:"expires_at"`
	DecidedAt         *time.Time       `json:"decided_at,omitempty"`
	EscalationLevel   int              `json:"escalation_level"`
	EscalatedAt       *time.Time       `json:"escalated_at,omitempty"`
	CreatedAt         time.Time        `json:"created_at"`
}

type NegotiationThread struct {
	ID                   uuid.UUID         `json:"id"`
	OrganizationID       uuid.UUID         `json:"organization_id"`
	VendorID             uuid.UUID         `json:"vendor_id"`
	SubscriptionID       uuid.UUID         `json:"subscription_id"`
	Subject              string            `json:"subject"`
	Status               NegotiationStatus `json:"status"`
	SandboxMode          bool              `json:"sandbox_mode"`
	ExpectedSavingsMinor int64             `json:"expected_savings_minor"`
	Currency             string            `json:"currency"`
	CreatedByUserID      uuid.UUID         `json:"created_by_user_id"`
	CreatedAt            time.Time         `json:"created_at"`
	UpdatedAt            time.Time         `json:"updated_at"`
}

type AuditEvent struct {
	ID             uuid.UUID              `json:"id"`
	OrganizationID uuid.UUID              `json:"organization_id"`
	ActorUserID    *uuid.UUID             `json:"actor_user_id,omitempty"`
	EventType      string                 `json:"event_type"`
	EntityType     string                 `json:"entity_type"`
	EntityID       string                 `json:"entity_id"`
	BeforeJSON     map[string]interface{} `json:"before_json,omitempty"`
	AfterJSON      map[string]interface{} `json:"after_json,omitempty"`
	IPAddress      string                 `json:"ip_address,omitempty"`
	TraceID        string                 `json:"trace_id"`
	CreatedAt      time.Time              `json:"created_at"`
}
