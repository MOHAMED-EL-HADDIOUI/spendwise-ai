package tenant

import (
	"context"
	"errors"

	"github.com/google/uuid"
)

type contextKey string

const tenantKey contextKey = "tenant_context"

var ErrNoTenant = errors.New("no tenant context found in request")

// TenantContext holds the current request's tenant isolation data.
type TenantContext struct {
	OrganizationID uuid.UUID
	UserID         uuid.UUID
	UserRole       string
	TraceID        string
}

// WithTenant stores tenant context in a Go context.
func WithTenant(ctx context.Context, tc TenantContext) context.Context {
	return context.WithValue(ctx, tenantKey, tc)
}

// FromContext extracts tenant context; returns ErrNoTenant if absent.
func FromContext(ctx context.Context) (TenantContext, error) {
	tc, ok := ctx.Value(tenantKey).(TenantContext)
	if !ok {
		return TenantContext{}, ErrNoTenant
	}
	return tc, nil
}

// MustFromContext extracts tenant context or panics (use in middleware-guarded handlers).
func MustFromContext(ctx context.Context) TenantContext {
	tc, err := FromContext(ctx)
	if err != nil {
		panic(err)
	}
	return tc
}
