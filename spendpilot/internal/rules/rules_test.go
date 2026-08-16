package rules

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"spendpilot/internal/domain"
)

func TestEvaluateSpendRules(t *testing.T) {
	orgID := uuid.New()
	now := time.Date(2026, 8, 15, 0, 0, 0, 0, time.UTC)

	baseSub := InputSubscription{
		ID:                   uuid.New(),
		OrganizationID:       orgID,
		ApplicationName:      "CloudDesk",
		NormalizedVendorName: "cloud desk",
		SeatsPurchased:       10,
		UnitPriceMinor:       2000,
		BillingCadence:       domain.CadenceMonthly,
		Currency:             "EUR",
		ActiveUsers:          0,
		UsageEvents:          0,
		AutoRenewal:          false,
	}

	t.Run("calculates annual cost in minor units", func(t *testing.T) {
		cost := AnnualCostMinor(baseSub)
		if cost != 240000 {
			t.Fatalf("expected 240000 minor units (2,400.00 EUR), got %d", cost)
		}
	})

	t.Run("detects unused subscription", func(t *testing.T) {
		findings := EvaluateSpendRules([]InputSubscription{baseSub}, now)
		if len(findings) != 1 {
			t.Fatalf("expected 1 finding, got %d", len(findings))
		}
		if findings[0].Type != domain.FindingUnused {
			t.Fatalf("expected finding type %s, got %s", domain.FindingUnused, findings[0].Type)
		}
		if findings[0].AnnualSavingsMinor != 240000 {
			t.Fatalf("expected annual savings 240000, got %d", findings[0].AnnualSavingsMinor)
		}
	})

	t.Run("detects auto-renewal risk near deadline", func(t *testing.T) {
		deadline := now.Add(10 * 24 * time.Hour)
		sub := baseSub
		sub.ActiveUsers = 8
		sub.UsageEvents = 20
		sub.AutoRenewal = true
		sub.NoticeDeadline = &deadline

		findings := EvaluateSpendRules([]InputSubscription{sub}, now)
		found := false
		for _, f := range findings {
			if f.Type == domain.FindingAutoRenewalRisk && f.Severity == domain.SeverityCritical {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("expected critical auto_renewal_risk finding")
		}
	})

	t.Run("detects underutilized seats", func(t *testing.T) {
		sub := baseSub
		sub.SeatsPurchased = 50
		sub.ActiveUsers = 12
		sub.UsageEvents = 100
		sub.UnitPriceMinor = 7500 // 75 EUR/mo

		findings := EvaluateSpendRules([]InputSubscription{sub}, now)
		var underutilized *domain.Finding
		for _, f := range findings {
			if f.Type == domain.FindingUnderutilized {
				underutilized = &f
				break
			}
		}
		if underutilized == nil {
			t.Fatalf("expected underutilized finding")
		}
		expectedSavings := int64(3420000) // 38 unused * 75 * 12 = 34,200 EUR
		if underutilized.AnnualSavingsMinor != expectedSavings {
			t.Fatalf("expected savings %d, got %d", expectedSavings, underutilized.AnnualSavingsMinor)
		}
	})
}
