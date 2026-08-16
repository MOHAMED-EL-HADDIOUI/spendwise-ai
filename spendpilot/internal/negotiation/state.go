package negotiation

import (
	"errors"
	"spendpilot/internal/domain"
)

var (
	ErrInvalidTransition = errors.New("invalid negotiation status transition")
	ErrSandboxRequired   = errors.New("sandbox mode must be enabled for email actions")
	ErrLiveEmailBlocked  = errors.New("live external email delivery is blocked in this version")
)

var nextAllowedState = map[domain.NegotiationStatus]domain.NegotiationStatus{
	domain.NegotiationCandidate: domain.NegotiationDraft,
	domain.NegotiationDraft:     domain.NegotiationReview,
	domain.NegotiationReview:    domain.NegotiationApproved,
	domain.NegotiationApproved:  domain.NegotiationSent,
}

func NextState(current domain.NegotiationStatus) (domain.NegotiationStatus, error) {
	next, exists := nextAllowedState[current]
	if !exists {
		return "", ErrInvalidTransition
	}
	return next, nil
}

func ValidateAdvance(current domain.NegotiationStatus, next domain.NegotiationStatus, sandboxMode bool, isDryRun bool) error {
	expectedNext, err := NextState(current)
	if err != nil || expectedNext != next {
		return ErrInvalidTransition
	}
	if next == domain.NegotiationSent && !sandboxMode {
		return ErrSandboxRequired
	}
	if next == domain.NegotiationSent && !isDryRun {
		return ErrLiveEmailBlocked
	}
	return nil
}
