package approvals

import (
	"errors"
	"time"

	"spendpilot/internal/domain"

	"github.com/google/uuid"
)

var (
	ErrInsufficientRole = errors.New("user role does not meet minimum required role for this approval")
	ErrSelfApproval     = errors.New("requester cannot approve their own request")
	ErrAlreadyDecided   = errors.New("approval request has already been decided")
	ErrExpired          = errors.New("approval request has expired")
	ErrMaxEscalation    = errors.New("maximum escalation level reached")
)

// RoleHierarchy defines the ordering of roles for policy enforcement.
// Higher index = more authority.
var RoleHierarchy = map[domain.OrganizationRole]int{
	domain.RoleViewer:           0,
	domain.RoleAnalyst:          1,
	domain.RoleApprover:         2,
	domain.RoleProcurementAdmin: 3,
	domain.RoleFinanceAdmin:     4,
	domain.RoleOwner:            5,
}

// ThresholdPolicy defines the approval policy thresholds.
type ThresholdPolicy struct {
	// Savings below this threshold require 1 approver.
	SingleApprovalMaxMinor int64
	// Savings at or above this threshold require 2 approvers.
	DualApprovalMinMinor int64
	// Minimum role required to approve.
	MinRole domain.OrganizationRole
	// Hours before an unanswered approval expires and escalates.
	ExpirationHours int
	// Maximum escalation level before owner auto-receives.
	MaxEscalationLevel int
}

// DefaultPolicy returns the standard SpendPilot approval policy.
func DefaultPolicy() ThresholdPolicy {
	return ThresholdPolicy{
		SingleApprovalMaxMinor: 500000, // 5,000.00 in minor units
		DualApprovalMinMinor:   500000,
		MinRole:                domain.RoleFinanceAdmin,
		ExpirationHours:        72,
		MaxEscalationLevel:     2,
	}
}

// RequiredApprovals returns the number of approvers needed based on estimated savings.
func RequiredApprovals(savingsMinor int64, policy ThresholdPolicy) int {
	if savingsMinor >= policy.DualApprovalMinMinor {
		return 2
	}
	return 1
}

// CanApprove checks whether a user with the given role can approve a request
// that requires the specified minimum role.
func CanApprove(userRole domain.OrganizationRole, requiredRole domain.OrganizationRole) bool {
	return RoleHierarchy[userRole] >= RoleHierarchy[requiredRole]
}

// ValidateDecision checks all governance rules before recording a decision.
func ValidateDecision(
	request domain.ApprovalRequest,
	deciderUserID uuid.UUID,
	deciderRole domain.OrganizationRole,
	now time.Time,
) error {
	if request.Decision != "pending" {
		return ErrAlreadyDecided
	}
	if now.After(request.ExpiresAt) {
		return ErrExpired
	}
	if deciderUserID == request.RequesterUserID {
		return ErrSelfApproval
	}
	if !CanApprove(deciderRole, request.RequiredRole) {
		return ErrInsufficientRole
	}
	return nil
}

// ShouldEscalate returns true if an expired approval should be escalated
// rather than rejected outright.
func ShouldEscalate(escalationLevel int, maxLevel int) bool {
	return escalationLevel < maxLevel
}

// EscalationDeadline calculates the new expiration time after escalation.
func EscalationDeadline(from time.Time, hours int) time.Time {
	return from.Add(time.Duration(hours) * time.Hour)
}

// EscalatedRole returns the role that should receive the escalated approval.
func EscalatedRole(currentRole domain.OrganizationRole) domain.OrganizationRole {
	switch currentRole {
	case domain.RoleApprover:
		return domain.RoleFinanceAdmin
	case domain.RoleFinanceAdmin:
		return domain.RoleOwner
	case domain.RoleProcurementAdmin:
		return domain.RoleOwner
	default:
		return domain.RoleOwner
	}
}
