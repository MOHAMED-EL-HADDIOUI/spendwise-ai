package http

import (
	"net/http"
	"strings"

	"spendpilot/internal/tenant"

	"github.com/go-chi/chi/v5/middleware"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

// Claims is the shape of SpendPilot access tokens. Organization identity and
// role ALWAYS come from the verified token claims — never from client headers.
type Claims struct {
	Sub   string `json:"sub"`
	OrgID string `json:"orgId"`
	Role  string `json:"role"`
	jwt.RegisteredClaims
}

// AuthMiddleware verifies HS256 JWTs presented via `Authorization: Bearer
// <token>` and derives the tenant context (organization id, user id, role)
// exclusively from the verified claims.
//
// If the client also sends X-Organization-ID, it must equal the token's orgId
// claim or the request is rejected with 403.
//
// devAuth=true disables verification entirely and falls back to header-based
// identity (X-Organization-ID, X-User-ID, X-User-Role). It is intended for
// local development only and the startup code logs a loud warning when it is
// active.
type AuthMiddleware struct {
	secret  []byte
	devAuth bool
}

// NewAuthMiddleware builds the middleware. secret is the HS256 signing key
// (typically loaded from SPENDPILOT_JWT_SECRET).
func NewAuthMiddleware(secret string, devAuth bool) *AuthMiddleware {
	return &AuthMiddleware{secret: []byte(secret), devAuth: devAuth}
}

// Handler wraps an http.Handler with authentication.
func (a *AuthMiddleware) Handler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if a.devAuth {
			a.serveDevAuth(w, r, next)
			return
		}
		a.serveVerified(w, r, next)
	})
}

// serveVerified is the production path: Bearer token required, claims trusted.
func (a *AuthMiddleware) serveVerified(w http.ResponseWriter, r *http.Request, next http.Handler) {
	authHeader := r.Header.Get("Authorization")
	if authHeader == "" {
		respondError(w, http.StatusUnauthorized, "missing Authorization header; expected: Bearer <token>")
		return
	}
	parts := strings.SplitN(authHeader, " ", 2)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") || strings.TrimSpace(parts[1]) == "" {
		respondError(w, http.StatusUnauthorized, "malformed Authorization header; expected: Bearer <token>")
		return
	}

	claims := &Claims{}
	token, err := jwt.ParseWithClaims(parts[1], claims, func(t *jwt.Token) (interface{}, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, jwt.ErrTokenSignatureInvalid
		}
		return a.secret, nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}), jwt.WithIssuedAt())
	if err != nil {
		respondError(w, http.StatusUnauthorized, "invalid or expired token")
		return
	}
	if !token.Valid {
		respondError(w, http.StatusUnauthorized, "invalid or expired token")
		return
	}

	orgID, err := uuid.Parse(claims.OrgID)
	if err != nil {
		respondError(w, http.StatusUnauthorized, "token orgId claim is not a valid organization id")
		return
	}
	if claims.Role == "" {
		respondError(w, http.StatusUnauthorized, "token role claim is required")
		return
	}

	// If the client supplies X-Organization-ID it must match the token claim.
	if headerOrg := r.Header.Get("X-Organization-ID"); headerOrg != "" {
		parsed, err := uuid.Parse(headerOrg)
		if err != nil || parsed != orgID {
			respondError(w, http.StatusForbidden, "X-Organization-ID header does not match the organization in the token")
			return
		}
	}

	userID := parseUUID(claims.Sub) // zero UUID if the subject is not a UUID

	tc := tenant.TenantContext{
		OrganizationID: orgID,
		UserID:         userID,
		UserRole:       claims.Role, // role from token claims only, never headers
		TraceID:        middleware.GetReqID(r.Context()),
	}
	next.ServeHTTP(w, r.WithContext(tenant.WithTenant(r.Context(), tc)))
}

// serveDevAuth is the dev-only bypass: identity comes from client headers.
func (a *AuthMiddleware) serveDevAuth(w http.ResponseWriter, r *http.Request, next http.Handler) {
	orgIDStr := r.Header.Get("X-Organization-ID")
	if orgIDStr == "" {
		respondError(w, http.StatusUnauthorized, "X-Organization-ID header required")
		return
	}
	orgID, err := uuid.Parse(orgIDStr)
	if err != nil {
		respondError(w, http.StatusBadRequest, "invalid organization ID")
		return
	}

	userID := parseUUID(r.Header.Get("X-User-ID"))

	tc := tenant.TenantContext{
		OrganizationID: orgID,
		UserID:         userID,
		UserRole:       r.Header.Get("X-User-Role"),
		TraceID:        middleware.GetReqID(r.Context()),
	}
	next.ServeHTTP(w, r.WithContext(tenant.WithTenant(r.Context(), tc)))
}

func parseUUID(s string) uuid.UUID {
	id, _ := uuid.Parse(s)
	return id
}
