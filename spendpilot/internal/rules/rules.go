package rules

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"spendpilot/internal/domain"
)

type InputSubscription struct {
	ID                   uuid.UUID
	OrganizationID       uuid.UUID
	ApplicationName      string
	NormalizedVendorName string
	SeatsPurchased       int
	UnitPriceMinor       int64
	BillingCadence       domain.BillingCadence
	Currency             string
	ActiveUsers          int
	UsageEvents          int
	AutoRenewal          bool
	NoticeDeadline       *time.Time
}

func AnnualCostMinor(sub InputSubscription) int64 {
	multiplier := int64(1)
	if sub.BillingCadence == domain.CadenceMonthly {
		multiplier = 12
	} else if sub.BillingCadence == domain.CadenceQuarterly {
		multiplier = 4
	}
	return sub.UnitPriceMinor * int64(sub.SeatsPurchased) * multiplier
}

// EvaluateSpendRules runs the deterministic detection engine.
//
// The behavior is specified in shared-rules/rules-spec.md; the TypeScript
// implementation (server/spendRules.ts) is canonical. Findings are emitted in
// a deterministic order: per-subscription rules first (unused/underutilized,
// renewal/auto-renewal) in input order, then duplicate findings per group in
// group-member order, then price-anomaly findings per group in group order.
func EvaluateSpendRules(subs []InputSubscription, now time.Time) []domain.Finding {
	findings := make([]domain.Finding, 0)
	// Ordered group tracking (map iteration order is random in Go, which would
	// make the finding order non-deterministic — the TS implementation iterates
	// insertion order and is canonical).
	dupKeys := make([]string, 0)
	dupGroups := make(map[string][]InputSubscription)
	priceKeys := make([]string, 0)
	priceGroups := make(map[string][]InputSubscription)

	for _, sub := range subs {
		annualCost := AnnualCostMinor(sub)
		var utilization float64
		if sub.SeatsPurchased > 0 {
			utilization = float64(sub.ActiveUsers) / float64(sub.SeatsPurchased)
		}

		dupKey := fmt.Sprintf("%s:%s", sub.NormalizedVendorName, strings.ToLower(strings.TrimSpace(sub.ApplicationName)))
		if _, exists := dupGroups[dupKey]; !exists {
			dupKeys = append(dupKeys, dupKey)
		}
		dupGroups[dupKey] = append(dupGroups[dupKey], sub)

		priceKey := strings.ToLower(strings.TrimSpace(sub.ApplicationName))
		if _, exists := priceGroups[priceKey]; !exists {
			priceKeys = append(priceKeys, priceKey)
		}
		priceGroups[priceKey] = append(priceGroups[priceKey], sub)

		// 1. Unused subscription
		if sub.ActiveUsers == 0 && sub.UsageEvents == 0 {
			severity := domain.SeverityMedium
			if annualCost >= 500000 {
				severity = domain.SeverityHigh
			}
			findings = append(findings, domain.Finding{
				ID:             uuid.New(),
				OrganizationID: sub.OrganizationID,
				SubscriptionID: sub.ID,
				Type:           domain.FindingUnused,
				Severity:       severity,
				Evidence: map[string]interface{}{
					"active_users":  0,
					"usage_events":  0,
					"lookback_days": 30,
				},
				CalculationInputs: map[string]interface{}{
					"annual_cost_minor": annualCost,
					"cadence":           sub.BillingCadence,
				},
				AnnualSavingsMinor: annualCost,
				Currency:           sub.Currency,
				Confidence:         0.95,
				RuleVersion:        "1.0.0",
				Status:             "open",
				CreatedAt:          now,
				UpdatedAt:          now,
			})
		} else if sub.SeatsPurchased >= 5 && utilization < 0.7 {
			// 2. Underutilized seats
			unusedSeats := sub.SeatsPurchased - sub.ActiveUsers
			if unusedSeats < 0 {
				unusedSeats = 0
			}
			severity := domain.SeverityMedium
			if utilization < 0.35 {
				severity = domain.SeverityHigh
			}
			savings := int64(math.Round(float64(annualCost) * (float64(unusedSeats) / float64(sub.SeatsPurchased))))
			findings = append(findings, domain.Finding{
				ID:             uuid.New(),
				OrganizationID: sub.OrganizationID,
				SubscriptionID: sub.ID,
				Type:           domain.FindingUnderutilized,
				Severity:       severity,
				Evidence: map[string]interface{}{
					"seats_purchased": sub.SeatsPurchased,
					"active_users":    sub.ActiveUsers,
					"utilization":     utilization,
				},
				CalculationInputs: map[string]interface{}{
					"unused_seats":      unusedSeats,
					"annual_cost_minor": annualCost,
				},
				AnnualSavingsMinor: savings,
				Currency:           sub.Currency,
				Confidence:         0.90,
				RuleVersion:        "1.0.0",
				Status:             "open",
				CreatedAt:          now,
				UpdatedAt:          now,
			})
		}

		// 3. Upcoming renewal / Auto-renewal risk
		if sub.NoticeDeadline != nil {
			daysToDeadline := int(math.Ceil(sub.NoticeDeadline.Sub(now).Hours() / 24))
			if daysToDeadline >= 0 && daysToDeadline <= 60 {
				fType := domain.FindingRenewal
				if sub.AutoRenewal {
					fType = domain.FindingAutoRenewalRisk
				}
				severity := domain.SeverityHigh
				if daysToDeadline <= 14 {
					severity = domain.SeverityCritical
				}
				findings = append(findings, domain.Finding{
					ID:             uuid.New(),
					OrganizationID: sub.OrganizationID,
					SubscriptionID: sub.ID,
					Type:           fType,
					Severity:       severity,
					Evidence: map[string]interface{}{
						"notice_deadline":  sub.NoticeDeadline.Format(time.RFC3339),
						"days_to_deadline": daysToDeadline,
						"auto_renewal":     sub.AutoRenewal,
					},
					CalculationInputs: map[string]interface{}{
						"annual_cost_minor": annualCost,
					},
					AnnualSavingsMinor: 0,
					Currency:           sub.Currency,
					Confidence:         0.98,
					RuleVersion:        "1.0.0",
					Status:             "open",
					CreatedAt:          now,
					UpdatedAt:          now,
				})
			}
		}
	}

	// 4. Duplicate software
	for _, key := range dupKeys {
		group := dupGroups[key]
		if len(group) < 2 {
			continue
		}
		matchingIDs := make([]uuid.UUID, len(group))
		for i, member := range group {
			matchingIDs[i] = member.ID
		}
		for _, dup := range group[1:] {
			cost := AnnualCostMinor(dup)
			findings = append(findings, domain.Finding{
				ID:             uuid.New(),
				OrganizationID: dup.OrganizationID,
				SubscriptionID: dup.ID,
				Type:           domain.FindingDuplicate,
				Severity:       domain.SeverityHigh,
				Evidence: map[string]interface{}{
					"matching_subscription_ids": matchingIDs,
					"matching_application":      dup.ApplicationName,
				},
				CalculationInputs: map[string]interface{}{
					"annual_cost_minor": cost,
				},
				AnnualSavingsMinor: cost,
				Currency:           dup.Currency,
				Confidence:         0.80,
				RuleVersion:        "1.0.0",
				Status:             "open",
				CreatedAt:          now,
				UpdatedAt:          now,
			})
		}
	}

	// 5. Price anomaly
	for _, key := range priceKeys {
		group := priceGroups[key]
		if len(group) < 3 {
			continue
		}
		prices := make([]int64, len(group))
		for i, item := range group {
			prices[i] = item.UnitPriceMinor
		}
		sort.Slice(prices, func(i, j int) bool { return prices[i] < prices[j] })
		median := prices[len(prices)/2]

		for _, item := range group {
			if float64(item.UnitPriceMinor) <= float64(median)*1.3 {
				continue
			}
			annualCost := AnnualCostMinor(item)
			multiplier := int64(1)
			if item.BillingCadence == domain.CadenceMonthly {
				multiplier = 12
			} else if item.BillingCadence == domain.CadenceQuarterly {
				multiplier = 4
			}
			benchmarkCost := median * int64(item.SeatsPurchased) * multiplier
			savings := annualCost - benchmarkCost
			if savings < 0 {
				savings = 0
			}

			findings = append(findings, domain.Finding{
				ID:             uuid.New(),
				OrganizationID: item.OrganizationID,
				SubscriptionID: item.ID,
				Type:           domain.FindingPriceAnomaly,
				Severity:       domain.SeverityMedium,
				Evidence: map[string]interface{}{
					"current_unit_price_minor": item.UnitPriceMinor,
					"median_unit_price_minor":  median,
					"group_size":               len(group),
				},
				CalculationInputs: map[string]interface{}{
					"annual_cost_minor":          annualCost,
					"benchmark_unit_price_minor": median,
				},
				AnnualSavingsMinor: savings,
				Currency:           item.Currency,
				Confidence:         0.70,
				RuleVersion:        "1.0.0",
				Status:             "open",
				CreatedAt:          now,
				UpdatedAt:          now,
			})
		}
	}

	return findings
}
