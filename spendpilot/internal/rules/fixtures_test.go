package rules

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"spendpilot/internal/domain"

	"github.com/google/uuid"
)

// Canonical conformance fixtures (audit finding S-14).
//
// shared-rules/fixtures/*.json are the language-neutral contract between the
// TypeScript engine (server/spendRules.ts, canonical) and this Go engine; the
// format and comparison rules are specified in shared-rules/rules-spec.md.
// Every fixture scenario must produce exactly the expected findings, in the
// canonical deterministic order.

type fixtureSubscription struct {
	ID                   string  `json:"id"`
	ApplicationName      string  `json:"application_name"`
	NormalizedVendorName string  `json:"normalized_vendor_name"`
	SeatsPurchased       int     `json:"seats_purchased"`
	UnitPriceMinor       int64   `json:"unit_price_minor"`
	BillingCadence       string  `json:"billing_cadence"`
	Currency             string  `json:"currency"`
	ActiveUsers          int     `json:"active_users"`
	UsageEvents          int     `json:"usage_events"`
	AutoRenewal          bool    `json:"auto_renewal"`
	NoticeDeadline       *string `json:"notice_deadline"`
}

type fixtureFinding struct {
	SubscriptionID     string                 `json:"subscription_id"`
	Type               string                 `json:"type"`
	Severity           string                 `json:"severity"`
	AnnualSavingsMinor int64                  `json:"annual_savings_minor"`
	Currency           string                 `json:"currency"`
	Confidence         float64                `json:"confidence"`
	Evidence           map[string]interface{} `json:"evidence"`
	CalculationInputs  map[string]interface{} `json:"calculation_inputs"`
}

type fixtureFile struct {
	Name        string                `json:"name"`
	Description string                `json:"description"`
	RuleVersion string                `json:"rule_version"`
	Now         string                `json:"now"`
	Input       []fixtureSubscription `json:"input"`
	Expected    []fixtureFinding      `json:"expected"`
}

// fixtureOrgID is injected by the test harness; fixtures omit organization_id.
var fixtureOrgID = uuid.MustParse("11111111-2222-3333-4444-555555555555")

func loadFixtures(t *testing.T) []fixtureFile {
	t.Helper()
	// From spendpilot/internal/rules/ the fixtures live at the repo root:
	// ../../../shared-rules/fixtures/*.json
	pattern := filepath.Join("..", "..", "..", "shared-rules", "fixtures", "*.json")
	paths, err := filepath.Glob(pattern)
	if err != nil {
		t.Fatalf("globbing fixtures %s: %v", pattern, err)
	}
	if len(paths) == 0 {
		t.Fatalf("no conformance fixtures found under %s", pattern)
	}
	fixtures := make([]fixtureFile, 0, len(paths))
	for _, p := range paths {
		data, err := os.ReadFile(p)
		if err != nil {
			t.Fatalf("reading fixture %s: %v", p, err)
		}
		var fx fixtureFile
		if err := json.Unmarshal(data, &fx); err != nil {
			t.Fatalf("parsing fixture %s: %v", p, err)
		}
		if fx.Name == "" {
			t.Fatalf("fixture %s has no name", p)
		}
		fixtures = append(fixtures, fx)
	}
	return fixtures
}

func TestSharedRulesFixtures(t *testing.T) {
	for _, fx := range loadFixtures(t) {
		fx := fx
		t.Run(fx.Name, func(t *testing.T) {
			now, err := time.Parse(time.RFC3339, fx.Now)
			if err != nil {
				t.Fatalf("parsing now %q: %v", fx.Now, err)
			}

			subs := make([]InputSubscription, 0, len(fx.Input))
			for _, in := range fx.Input {
				sub := InputSubscription{
					ID:                   uuid.MustParse(in.ID),
					OrganizationID:       fixtureOrgID,
					ApplicationName:      in.ApplicationName,
					NormalizedVendorName: in.NormalizedVendorName,
					SeatsPurchased:       in.SeatsPurchased,
					UnitPriceMinor:       in.UnitPriceMinor,
					BillingCadence:       domain.BillingCadence(in.BillingCadence),
					Currency:             in.Currency,
					ActiveUsers:          in.ActiveUsers,
					UsageEvents:          in.UsageEvents,
					AutoRenewal:          in.AutoRenewal,
				}
				if in.NoticeDeadline != nil {
					deadline, err := time.Parse(time.RFC3339, *in.NoticeDeadline)
					if err != nil {
						t.Fatalf("parsing notice_deadline %q: %v", *in.NoticeDeadline, err)
					}
					sub.NoticeDeadline = &deadline
				}
				subs = append(subs, sub)
			}

			got := EvaluateSpendRules(subs, now)

			if len(got) != len(fx.Expected) {
				gotKeys := make([]string, len(got))
				for i, f := range got {
					gotKeys[i] = f.SubscriptionID.String() + ":" + string(f.Type)
				}
				wantKeys := make([]string, len(fx.Expected))
				for i, f := range fx.Expected {
					wantKeys[i] = f.SubscriptionID + ":" + f.Type
				}
				t.Fatalf("finding count mismatch: got %d %v, want %d %v",
					len(got), gotKeys, len(fx.Expected), wantKeys)
			}

			// Findings must match in canonical deterministic order (see
			// rules-spec.md "Determinism and ordering").
			for i, want := range fx.Expected {
				g := got[i]
				ctx := fmt.Sprintf("finding[%d] (%s, %s)", i, want.SubscriptionID, want.Type)

				if g.SubscriptionID.String() != want.SubscriptionID {
					t.Errorf("%s: subscription_id = %s, want %s", ctx, g.SubscriptionID, want.SubscriptionID)
					continue
				}
				if string(g.Type) != want.Type {
					t.Errorf("%s: type = %s, want %s", ctx, g.Type, want.Type)
					continue
				}
				if string(g.Severity) != want.Severity {
					t.Errorf("%s: severity = %s, want %s", ctx, g.Severity, want.Severity)
				}
				if g.AnnualSavingsMinor != want.AnnualSavingsMinor {
					t.Errorf("%s: annual_savings_minor = %d, want %d", ctx, g.AnnualSavingsMinor, want.AnnualSavingsMinor)
				}
				if g.Currency != want.Currency {
					t.Errorf("%s: currency = %s, want %s", ctx, g.Currency, want.Currency)
				}
				if math.Abs(g.Confidence-want.Confidence) > 1e-9 {
					t.Errorf("%s: confidence = %v, want %v (±1e-9)", ctx, g.Confidence, want.Confidence)
				}

				assertCanonicalMap(t, ctx+" evidence", g.Evidence, want.Evidence)
				assertCanonicalMap(t, ctx+" calculation_inputs", g.CalculationInputs, want.CalculationInputs)
			}
		})
	}
}

// assertCanonicalMap compares a rule-emitted map against a fixture map per the
// conformance rules: keys are compared case-insensitively (TS emits camelCase,
// Go snake_case; snake_case is canonical) and numeric types are coerced to a
// common representation.
func assertCanonicalMap(t *testing.T, label string, got, want map[string]interface{}) {
	t.Helper()
	g := canonicalizeMap(got)
	w := canonicalizeMap(want)
	if !reflect.DeepEqual(g, w) {
		t.Errorf("%s mismatch:\n  got:  %#v\n  want: %#v", label, g, w)
	}
}

func canonicalizeMap(m map[string]interface{}) map[string]interface{} {
	out := make(map[string]interface{}, len(m))
	for k, v := range m {
		out[strings.ToLower(k)] = canonicalizeValue(v)
	}
	return out
}

func canonicalizeValue(v interface{}) interface{} {
	switch val := v.(type) {
	case nil:
		return nil
	case bool:
		return val
	case string:
		return val
	case int:
		return float64(val)
	case int32:
		return float64(val)
	case int64:
		return float64(val)
	case float32:
		return float64(val)
	case float64:
		return val
	case uuid.UUID:
		return val.String()
	case time.Time:
		return val.Format(time.RFC3339)
	case domain.BillingCadence:
		return string(val)
	case []uuid.UUID:
		out := make([]interface{}, len(val))
		for i, u := range val {
			out[i] = u.String()
		}
		return out
	case []interface{}:
		out := make([]interface{}, len(val))
		for i, item := range val {
			out[i] = canonicalizeValue(item)
		}
		return out
	default:
		return fmt.Sprintf("%v", val)
	}
}
