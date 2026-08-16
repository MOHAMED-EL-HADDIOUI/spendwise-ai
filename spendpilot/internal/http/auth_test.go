package http

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"spendpilot/internal/tenant"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

const testSecret = "test-signing-secret"

// signToken builds an HS256 token with the given claims.
func signToken(t *testing.T, secret string, claims Claims) string {
	t.Helper()
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString([]byte(secret))
	if err != nil {
		t.Fatalf("failed to sign token: %v", err)
	}
	return signed
}

func testClaims(orgID uuid.UUID, userID, role string, exp time.Time) Claims {
	return Claims{
		Sub:   userID,
		OrgID: orgID.String(),
		Role:  role,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(exp),
			IssuedAt:  jwt.NewNumericDate(time.Now().Add(-time.Hour)),
		},
	}
}

// doAuthRequest runs a request through the middleware and returns the response
// and the tenant context the downstream handler observed.
func doAuthRequest(a *AuthMiddleware, req *http.Request) (*httptest.ResponseRecorder, tenant.TenantContext, bool) {
	var observed tenant.TenantContext
	called := false
	h := a.Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		observed = tenant.MustFromContext(r.Context())
		w.WriteHeader(http.StatusOK)
	}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec, observed, called
}

func TestAuthMiddleware_ValidToken(t *testing.T) {
	orgID := uuid.New()
	userID := uuid.New()
	now := time.Now()

	a := NewAuthMiddleware(testSecret, false)
	token := signToken(t, testSecret, testClaims(orgID, userID.String(), "finance_admin", now.Add(time.Hour)))

	req := httptest.NewRequest(http.MethodGet, "/v1/dashboard", nil)
	req.Header.Set("Authorization", "Bearer "+token)

	rec, tc, called := doAuthRequest(a, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if !called {
		t.Fatal("handler was not called")
	}
	if tc.OrganizationID != orgID {
		t.Fatalf("expected org %s from token, got %s", orgID, tc.OrganizationID)
	}
	if tc.UserID != userID {
		t.Fatalf("expected user %s from token sub, got %s", userID, tc.UserID)
	}
	if tc.UserRole != "finance_admin" {
		t.Fatalf("expected role finance_admin from token, got %q", tc.UserRole)
	}
}

func TestAuthMiddleware_ExpiredToken(t *testing.T) {
	orgID := uuid.New()
	now := time.Now()

	a := NewAuthMiddleware(testSecret, false)
	token := signToken(t, testSecret, testClaims(orgID, uuid.New().String(), "owner", now.Add(-time.Hour)))

	req := httptest.NewRequest(http.MethodGet, "/v1/dashboard", nil)
	req.Header.Set("Authorization", "Bearer "+token)

	rec, _, called := doAuthRequest(a, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for expired token, got %d", rec.Code)
	}
	if called {
		t.Fatal("handler must not be called for expired token")
	}
}

func TestAuthMiddleware_BadSignature(t *testing.T) {
	orgID := uuid.New()
	now := time.Now()

	a := NewAuthMiddleware(testSecret, false)
	// Signed with a different secret than the middleware verifies with.
	token := signToken(t, "attacker-secret", testClaims(orgID, uuid.New().String(), "owner", now.Add(time.Hour)))

	req := httptest.NewRequest(http.MethodGet, "/v1/dashboard", nil)
	req.Header.Set("Authorization", "Bearer "+token)

	rec, _, called := doAuthRequest(a, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for bad signature, got %d", rec.Code)
	}
	if called {
		t.Fatal("handler must not be called for token with bad signature")
	}
}

func TestAuthMiddleware_OrgMismatchBetweenHeaderAndClaim(t *testing.T) {
	orgID := uuid.New()
	differentOrg := uuid.New()
	now := time.Now()

	a := NewAuthMiddleware(testSecret, false)
	token := signToken(t, testSecret, testClaims(orgID, uuid.New().String(), "owner", now.Add(time.Hour)))

	req := httptest.NewRequest(http.MethodGet, "/v1/dashboard", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Organization-ID", differentOrg.String()) // spoof attempt

	rec, _, called := doAuthRequest(a, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when X-Organization-ID does not match token claim, got %d", rec.Code)
	}
	if called {
		t.Fatal("handler must not be called on org mismatch")
	}
}

func TestAuthMiddleware_RoleTakenFromTokenNotHeader(t *testing.T) {
	orgID := uuid.New()
	now := time.Now()

	a := NewAuthMiddleware(testSecret, false)
	token := signToken(t, testSecret, testClaims(orgID, uuid.New().String(), "viewer", now.Add(time.Hour)))

	req := httptest.NewRequest(http.MethodGet, "/v1/dashboard", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-User-Role", "owner") // client tries to escalate role
	req.Header.Set("X-Organization-ID", orgID.String())

	rec, tc, called := doAuthRequest(a, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	if !called {
		t.Fatal("handler was not called")
	}
	if tc.UserRole != "viewer" {
		t.Fatalf("role must come from token claims (viewer), got %q — client header was trusted", tc.UserRole)
	}
}

func TestAuthMiddleware_MissingAuthorizationHeader(t *testing.T) {
	a := NewAuthMiddleware(testSecret, false)

	req := httptest.NewRequest(http.MethodGet, "/v1/dashboard", nil)

	rec, _, called := doAuthRequest(a, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for missing Authorization header, got %d", rec.Code)
	}
	if called {
		t.Fatal("handler must not be called without Authorization header")
	}
}

func TestAuthMiddleware_MalformedAuthorizationHeader(t *testing.T) {
	a := NewAuthMiddleware(testSecret, false)

	for _, header := range []string{"Basic abc", "Bearer", "Bearer ", "not-a-scheme abc.def.ghi"} {
		req := httptest.NewRequest(http.MethodGet, "/v1/dashboard", nil)
		req.Header.Set("Authorization", header)

		rec, _, called := doAuthRequest(a, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("header %q: expected 401, got %d", header, rec.Code)
		}
		if called {
			t.Fatalf("header %q: handler must not be called", header)
		}
	}
}

func TestAuthMiddleware_MatchingOrgHeaderAccepted(t *testing.T) {
	orgID := uuid.New()
	now := time.Now()

	a := NewAuthMiddleware(testSecret, false)
	token := signToken(t, testSecret, testClaims(orgID, uuid.New().String(), "owner", now.Add(time.Hour)))

	req := httptest.NewRequest(http.MethodGet, "/v1/dashboard", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Organization-ID", orgID.String()) // matches claim

	rec, _, called := doAuthRequest(a, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 when header matches claim, got %d", rec.Code)
	}
	if !called {
		t.Fatal("handler was not called")
	}
}

func TestAuthMiddleware_DevAuthFallback(t *testing.T) {
	orgID := uuid.New()

	// devAuth=true: no token needed; identity comes from headers.
	a := NewAuthMiddleware("ignored-in-dev", true)

	req := httptest.NewRequest(http.MethodGet, "/v1/dashboard", nil)
	req.Header.Set("X-Organization-ID", orgID.String())
	req.Header.Set("X-User-ID", "11111111-1111-1111-1111-111111111111")
	req.Header.Set("X-User-Role", "analyst")

	rec, tc, called := doAuthRequest(a, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 in dev mode, got %d", rec.Code)
	}
	if !called {
		t.Fatal("handler was not called")
	}
	if tc.OrganizationID != orgID || tc.UserRole != "analyst" {
		t.Fatalf("dev mode should take identity from headers, got org=%s role=%s", tc.OrganizationID, tc.UserRole)
	}

	// Dev mode still requires the org header.
	req = httptest.NewRequest(http.MethodGet, "/v1/dashboard", nil)
	rec, _, _ = doAuthRequest(a, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("dev mode without org header: expected 401, got %d", rec.Code)
	}
}
