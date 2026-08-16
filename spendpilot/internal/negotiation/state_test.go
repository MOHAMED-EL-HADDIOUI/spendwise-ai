package negotiation

import (
	"spendpilot/internal/domain"
	"testing"
)

func TestNegotiationStateMachine(t *testing.T) {
	t.Run("advances through candidate -> draft -> review -> approved -> sent", func(t *testing.T) {
		states := []domain.NegotiationStatus{
			domain.NegotiationCandidate,
			domain.NegotiationDraft,
			domain.NegotiationReview,
			domain.NegotiationApproved,
			domain.NegotiationSent,
		}

		for i := 0; i < len(states)-1; i++ {
			current := states[i]
			target := states[i+1]
			next, err := NextState(current)
			if err != nil {
				t.Fatalf("unexpected error advancing from %s: %v", current, err)
			}
			if next != target {
				t.Fatalf("expected next state %s, got %s", target, next)
			}
		}
	})

	t.Run("rejects illegal transitions", func(t *testing.T) {
		err := ValidateAdvance(domain.NegotiationCandidate, domain.NegotiationSent, true, true)
		if err != ErrInvalidTransition {
			t.Fatalf("expected ErrInvalidTransition, got %v", err)
		}
	})

	t.Run("blocks live external email in non-dry-run mode", func(t *testing.T) {
		err := ValidateAdvance(domain.NegotiationApproved, domain.NegotiationSent, true, false)
		if err != ErrLiveEmailBlocked {
			t.Fatalf("expected ErrLiveEmailBlocked, got %v", err)
		}
	})
}
