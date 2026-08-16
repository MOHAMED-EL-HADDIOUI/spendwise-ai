package approvals

import (
	"testing"
	"time"

	"spendpilot/internal/domain"

	"github.com/google/uuid"
)

func TestRequiredApprovals(t *testing.T) {
	policy := DefaultPolicy()

	t.Run("savings below threshold need 1 approver", func(t *testing.T) {
		n := RequiredApprovals(100000, policy) // 1,000 EUR
		if n != 1 {
			t.Fatalf("expected 1, got %d", n)
		}
	})

	t.Run("savings at or above threshold need 2 approvers", func(t *testing.T) {
		n := RequiredApprovals(500000, policy) // 5,000 EUR
		if n != 2 {
			t.Fatalf("expected 2, got %d", n)
		}
		n = RequiredApprovals(3420000, policy) // 34,200 EUR
		if n != 2 {
			t.Fatalf("expected 2, got %d", n)
		}
	})
}

func TestCanApprove(t *testing.T) {
	t.Run("finance_admin can approve finance_admin-level requests", func(t *testing.T) {
		if !CanApprove(domain.RoleFinanceAdmin, domain.RoleFinanceAdmin) {
			t.Fatal("finance_admin should be able to approve finance_admin requests")
		}
	})

	t.Run("analyst cannot approve finance_admin-level requests", func(t *testing.T) {
		if CanApprove(domain.RoleAnalyst, domain.RoleFinanceAdmin) {
			t.Fatal("analyst should NOT be able to approve finance_admin requests")
		}
	})

	t.Run("owner can approve any request", func(t *testing.T) {
		if !CanApprove(domain.RoleOwner, domain.RoleFinanceAdmin) {
			t.Fatal("owner should be able to approve any request")
		}
	})
}

func TestValidateDecision(t *testing.T) {
	requester := uuid.New()
	approver := uuid.New()
	now := time.Date(2026, 8, 15, 12, 0, 0, 0, time.UTC)

	baseReq := domain.ApprovalRequest{
		ID:              uuid.New(),
		RequesterUserID: requester,
		RequiredRole:    domain.RoleFinanceAdmin,
		Decision:        "pending",
		ExpiresAt:       now.Add(72 * time.Hour),
		EscalationLevel: 0,
	}

	t.Run("rejects self-approval", func(t *testing.T) {
		err := ValidateDecision(baseReq, requester, domain.RoleOwner, now)
		if err != ErrSelfApproval {
			t.Fatalf("expected ErrSelfApproval, got %v", err)
		}
	})

	t.Run("rejects expired request", func(t *testing.T) {
		expired := baseReq
		expired.ExpiresAt = now.Add(-1 * time.Hour)
		err := ValidateDecision(expired, approver, domain.RoleOwner, now)
		if err != ErrExpired {
			t.Fatalf("expected ErrExpired, got %v", err)
		}
	})

	t.Run("rejects insufficient role", func(t *testing.T) {
		err := ValidateDecision(baseReq, approver, domain.RoleAnalyst, now)
		if err != ErrInsufficientRole {
			t.Fatalf("expected ErrInsufficientRole, got %v", err)
		}
	})

	t.Run("accepts valid decision", func(t *testing.T) {
		err := ValidateDecision(baseReq, approver, domain.RoleFinanceAdmin, now)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
	})
}

func TestEscalation(t *testing.T) {
	t.Run("should escalate when below max level", func(t *testing.T) {
		if !ShouldEscalate(0, 2) {
			t.Fatal("expected escalation at level 0")
		}
		if !ShouldEscalate(1, 2) {
			t.Fatal("expected escalation at level 1")
		}
	})

	t.Run("should not escalate at max level", func(t *testing.T) {
		if ShouldEscalate(2, 2) {
			t.Fatal("should NOT escalate at max level")
		}
	})

	t.Run("escalation deadline adds hours correctly", func(t *testing.T) {
		now := time.Date(2026, 8, 15, 0, 0, 0, 0, time.UTC)
		deadline := EscalationDeadline(now, 72)
		expected := time.Date(2026, 8, 18, 0, 0, 0, 0, time.UTC)
		if !deadline.Equal(expected) {
			t.Fatalf("expected %v, got %v", expected, deadline)
		}
	})

	t.Run("escalated role from finance_admin goes to owner", func(t *testing.T) {
		role := EscalatedRole(domain.RoleFinanceAdmin)
		if role != domain.RoleOwner {
			t.Fatalf("expected owner, got %s", role)
		}
	})
}
