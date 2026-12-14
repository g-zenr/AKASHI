//go:build integration

package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"akashi/backend/internal/auth"
	"akashi/backend/internal/config"
	"akashi/backend/internal/store"
)

var (
	testServerURL string
	testAppPool   *pgxpool.Pool
	testOwnerPool *pgxpool.Pool
	testCfg       *config.Config
	testSrv       *Server
	testVerifier  *auth.Verifier

	ownerEmail, ownerPass   string
	secondEmail, secondPass = "second@akashi.local", "test-second-pass-123"
	ownerToken, secondToken string
	ownerSub, secondSub     string
	ownerInternalID         string
	secondInternalID        string
	secondWorkspaceID       string
	realSigningKey          *rsa.PrivateKey
	realKid                 string
)

func envReq(k string) string {
	v := os.Getenv(k)
	if v == "" {
		fmt.Fprintf(os.Stderr, "integration env %s is required\n", k)
		os.Exit(1)
	}
	return v
}

func findMigrations() string {
	dir, _ := os.Getwd()
	for i := 0; i < 6; i++ {
		c := filepath.Join(dir, "database", "migrations")
		if st, err := os.Stat(c); err == nil && st.IsDir() {
			return c
		}
		if filepath.Dir(dir) == dir {
			break
		}
		dir = filepath.Dir(dir)
	}
	return ""
}

func TestMain(m *testing.M) {
	adminURL := envReq("INTEGRATION_ADMIN_URL")
	ownerTmpl := envReq("INTEGRATION_OWNER_TEMPLATE")
	appTmpl := envReq("INTEGRATION_APP_TEMPLATE")
	gotrueURL := envReq("GOTRUE_URL")
	issuer := envReq("AUTH_ISSUER")
	jwksURL := envReq("AUTH_JWKS_URL")
	ownerEmail = envReq("AKASHI_OWNER_EMAIL")
	ownerPass = envReq("AKASHI_OWNER_GOTRUE_PASSWORD")
	serviceKey := envReq("SERVICE_ROLE_KEY")

	ctx := context.Background()
	adminPool, err := pgxpool.New(ctx, adminURL)
	if err != nil {
		fmt.Fprintln(os.Stderr, "admin pool:", err)
		os.Exit(1)
	}
	dbName := "akashi_test_" + randHex(4)
	if _, err := adminPool.Exec(ctx, fmt.Sprintf(`DROP DATABASE IF EXISTS %s`, quoteIdent(dbName))); err != nil {
		fmt.Fprintln(os.Stderr, "drop stale test db:", err)
		os.Exit(1)
	}
	if _, err := adminPool.Exec(ctx, fmt.Sprintf(`CREATE DATABASE %s OWNER akashi_owner`, quoteIdent(dbName))); err != nil {
		fmt.Fprintln(os.Stderr, "create test db:", err)
		os.Exit(1)
	}
	ownerURL := strings.ReplaceAll(ownerTmpl, "{db}", dbName)
	appURL := strings.ReplaceAll(appTmpl, "{db}", dbName)

	db, err := sql.Open("pgx", ownerURL)
	if err != nil {
		fmt.Fprintln(os.Stderr, "open migrations db:", err)
		os.Exit(1)
	}
	if dir := findMigrations(); dir != "" {
		if err := goose.SetDialect("postgres"); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		if err := goose.Up(db, dir); err != nil {
			fmt.Fprintln(os.Stderr, "migrations:", err)
			os.Exit(1)
		}
	} else {
		fmt.Fprintln(os.Stderr, "migrations dir not found")
		os.Exit(1)
	}
	db.Close()

	testAppPool, err = store.NewPool(ctx, appURL, 5)
	if err != nil {
		fmt.Fprintln(os.Stderr, "app pool:", err)
		os.Exit(1)
	}
	testOwnerPool, err = pgxpool.New(ctx, ownerURL)
	if err != nil {
		fmt.Fprintln(os.Stderr, "owner pool:", err)
		os.Exit(1)
	}

	// Real signing key (from setup-generated JWK) for claim-level token tests.
	if raw := os.Getenv("GOTRUE_JWT_KEYS"); raw != "" {
		if k, kid, err := parsePrivateJWK(raw); err == nil {
			realSigningKey, realKid = k, kid
		}
	}

	verifier := auth.NewVerifier(issuer, "authenticated", jwksURL)
	for i := 0; i < 30; i++ {
		if err := verifier.Load(ctx); err == nil {
			break
		}
		if i == 29 {
			fmt.Fprintln(os.Stderr, "JWKS load failed")
			os.Exit(1)
		}
		time.Sleep(time.Second)
	}
	storageEndpoint := os.Getenv("STORAGE_ENDPOINT")
	if storageEndpoint == "" {
		storageEndpoint = "http://minio:9000"
	}
	storageAccess := os.Getenv("STORAGE_ACCESS_KEY")
	if storageAccess == "" {
		storageAccess = os.Getenv("MINIO_ROOT_USER")
	}
	storageSecret := os.Getenv("STORAGE_SECRET_KEY")
	if storageSecret == "" {
		storageSecret = os.Getenv("MINIO_ROOT_PASSWORD")
	}
	storageBucket := os.Getenv("STORAGE_BUCKET")
	if storageBucket == "" {
		storageBucket = "akashi-private"
	}
	testCfg = &config.Config{
		Env: "test", HTTPAddr: ":8080", PublicAppURL: "http://127.0.0.1:5173",
		DatabaseURL: appURL, AllowedOrigins: []string{"http://127.0.0.1:5173"},
		AuthIssuer: issuer, AuthAudience: "authenticated", AuthJWKSURL: jwksURL,
		AnonKey: os.Getenv("ANON_KEY"), OwnerEmail: ownerEmail,
		GotrueURL: gotrueURL, LocalAuthProxy: true,
		StorageBucket: storageBucket, StorageEndpoint: storageEndpoint,
		StorageAccessKey: storageAccess, StorageSecretKey: storageSecret, StorageRegion: "us-east-1",
		RequestTimeout: 30 * time.Second,
	}
	testVerifier = verifier
	srv := NewServer(testCfg, testAppPool, verifier, slog.New(slog.NewTextHandler(io.Discard, nil)))
	testSrv = srv
	ts := httptest.NewServer(srv.Handler())
	testServerURL = ts.URL

	ownerToken, ownerSub = gotrueUser(gotrueURL, serviceKey, ownerEmail, ownerPass)
	secondToken, secondSub = gotrueUser(gotrueURL, serviceKey, secondEmail, secondPass)

	// Seed the second user's internal mapping + own workspace directly
	// (the API only provisions the configured owner email).
	secondInternalID, secondWorkspaceID = seedSecondUser(ctx, issuer, secondSub, secondEmail)

	code := m.Run()
	ts.Close()
	testAppPool.Close()
	testOwnerPool.Close()
	adminPool.Exec(ctx, `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1`, dbName)
	adminPool.Exec(ctx, fmt.Sprintf(`DROP DATABASE IF EXISTS %s`, quoteIdent(dbName)))
	os.Exit(code)
}

func quoteIdent(s string) string { return `"` + strings.ReplaceAll(s, `"`, "") + `"` }

func randHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return fmt.Sprintf("%x", b)
}

func gotrueUser(base, serviceKey, email, password string) (token, sub string) {
	createReq, _ := http.NewRequest("POST", base+"/admin/users", strings.NewReader(mustJSON(map[string]any{
		"email": email, "password": password, "email_confirm": true, "user_metadata": map[string]any{"name": "Test"},
	})))
	createReq.Header.Set("Content-Type", "application/json")
	createReq.Header.Set("Authorization", "Bearer "+serviceKey)
	createReq.Header.Set("apikey", serviceKey)
	res, err := http.DefaultClient.Do(createReq)
	if err != nil {
		panic(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	var created struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(body, &created)
	if res.StatusCode == 422 && strings.Contains(string(body), "email_exists") {
		req, _ := http.NewRequest("GET", base+"/admin/users?search="+email, nil)
		req.Header.Set("Authorization", "Bearer "+serviceKey)
		req.Header.Set("apikey", serviceKey)
		lres, err := http.DefaultClient.Do(req)
		if err != nil {
			panic(err)
		}
		lbody, _ := io.ReadAll(lres.Body)
		lres.Body.Close()
		var list struct {
			Users []struct {
				ID    string `json:"id"`
				Email string `json:"email"`
			} `json:"users"`
		}
		_ = json.Unmarshal(lbody, &list)
		for _, u := range list.Users {
			if u.Email == email {
				created.ID = u.ID
			}
		}
	} else if res.StatusCode != 200 && res.StatusCode != 201 {
		panic(fmt.Sprintf("gotrue create %s: %d %s", email, res.StatusCode, body))
	}
	tokRes, err := http.Post(base+"/token?grant_type=password", "application/json", strings.NewReader(mustJSON(map[string]any{
		"email": email, "password": password,
	})))
	if err != nil {
		panic(err)
	}
	tbody, _ := io.ReadAll(tokRes.Body)
	tokRes.Body.Close()
	var tok struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.Unmarshal(tbody, &tok); err != nil || tok.AccessToken == "" {
		panic(fmt.Sprintf("gotrue token %s: %s", email, tbody))
	}
	return tok.AccessToken, created.ID
}

func seedSecondUser(ctx context.Context, issuer, sub, email string) (userID, wsID string) {
	userID = store.NewUUID()
	wsID = store.NewUUID()
	tx, err := testOwnerPool.Begin(ctx)
	if err != nil {
		panic(err)
	}
	defer tx.Rollback(ctx)
	stmts := []string{
		fmt.Sprintf(`INSERT INTO users (id, issuer, subject, email) VALUES ('%s','%s','%s','%s') ON CONFLICT (issuer, subject) DO NOTHING`, userID, issuer, sub, email),
	}
	for _, s := range stmts {
		if _, err := tx.Exec(ctx, s); err != nil {
			panic(err)
		}
	}
	var existing string
	_ = tx.QueryRow(ctx, `SELECT id::text FROM users WHERE issuer=$1 AND subject=$2`, issuer, sub).Scan(&existing)
	userID = existing
	if _, err := tx.Exec(ctx, `INSERT INTO workspaces (id, owner_id, name, kind) VALUES ($1,$2,'Second','personal') ON CONFLICT (id) DO NOTHING`, wsID, userID); err != nil {
		panic(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,'owner') ON CONFLICT DO NOTHING`, wsID, userID); err != nil {
		panic(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO user_settings (user_id, default_workspace_id) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET default_workspace_id=EXCLUDED.default_workspace_id`, userID, wsID); err != nil {
		panic(err)
	}
	if err := tx.Commit(ctx); err != nil {
		panic(err)
	}
	return userID, wsID
}

// --- HTTP helpers ---

type resp struct {
	status int
	header http.Header
	body   []byte
}

func (r *resp) json(t *testing.T) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(r.body, &m); err != nil {
		t.Fatalf("response not JSON (%d): %s", r.status, r.body)
	}
	return m
}

func (r *resp) errCode(t *testing.T) string {
	t.Helper()
	m := r.json(t)
	e, _ := m["error"].(map[string]any)
	c, _ := e["code"].(string)
	return c
}

func request(t *testing.T, method, path, token string, body any, headers map[string]string) *resp {
	t.Helper()
	var rdr io.Reader
	if body != nil {
		switch b := body.(type) {
		case string:
			rdr = strings.NewReader(b)
		case []byte:
			rdr = bytes.NewReader(b)
		default:
			rdr = strings.NewReader(mustJSON(body))
		}
	}
	req, err := http.NewRequest(method, testServerURL+path, rdr)
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return &resp{status: res.StatusCode, header: res.Header, body: b}
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func ownerInternalIDFor(t *testing.T) string {
	t.Helper()
	if ownerInternalID != "" {
		return ownerInternalID
	}
	m := request(t, "GET", "/api/v1/me", ownerToken, nil, nil).json(t)
	id, _ := m["id"].(string)
	if id == "" {
		t.Fatalf("no id in /me: %v", m)
	}
	ownerInternalID = id
	return id
}

func makeWorkspace(t *testing.T, token, name string) map[string]any {
	t.Helper()
	r := request(t, "POST", "/api/v1/workspaces", token, map[string]any{"name": name}, nil)
	if r.status != 201 {
		t.Fatalf("create workspace: %d %s", r.status, r.body)
	}
	return r.json(t)
}

func wsPath(ws map[string]any, suffix string) string {
	return "/api/v1/workspaces/" + ws["id"].(string) + suffix
}

func createItem(t *testing.T, token, wsID, collection string, body map[string]any) map[string]any {
	t.Helper()
	r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/%s", wsID, collection), token, body, nil)
	if r.status != 201 {
		t.Fatalf("create %s: %d %s", collection, r.status, r.body)
	}
	return r.json(t)
}

func getItem(t *testing.T, token, wsID, collection, id string) map[string]any {
	t.Helper()
	r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/%s/%s", wsID, collection, id), token, nil, nil)
	if r.status != 200 {
		t.Fatalf("get %s: %d %s", collection, r.status, r.body)
	}
	return r.json(t)
}

func listItems(t *testing.T, token, wsID, collection, query string) []map[string]any {
	t.Helper()
	r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/%s?%s", wsID, collection, query), token, nil, nil)
	if r.status != 200 {
		t.Fatalf("list %s: %d %s", collection, r.status, r.body)
	}
	m := r.json(t)
	items, _ := m["items"].([]any)
	out := []map[string]any{}
	for _, it := range items {
		out = append(out, it.(map[string]any))
	}
	return out
}

func b64seg(s string) []byte {
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		panic(err)
	}
	return b
}

func parsePrivateJWK(raw string) (*rsa.PrivateKey, string, error) {
	// Fields are decoded loosely: setup-minted JWKs carry non-string
	// members (e.g. key_ops arrays) that a map[string]string rejects.
	var arr []map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &arr); err != nil || len(arr) == 0 {
		return nil, "", fmt.Errorf("bad jwk set")
	}
	strField := func(m map[string]json.RawMessage, k string) string {
		var s string
		_ = json.Unmarshal(m[k], &s)
		return s
	}
	j := arr[0]
	bi := func(k string) *big.Int { return new(big.Int).SetBytes(b64seg(strField(j, k))) }
	eBytes := b64seg(strField(j, "e"))
	e := 0
	for _, b := range eBytes {
		e = e<<8 | int(b)
	}
	priv := &rsa.PrivateKey{
		PublicKey: rsa.PublicKey{N: bi("n"), E: e},
		D:         bi("d"),
		Primes:    []*big.Int{bi("p"), bi("q")},
	}
	priv.Precompute()
	return priv, strField(j, "kid"), nil
}

// signReal mints a token with GoTrue's real private key (claim-level tests).
func signReal(claims jwt.MapClaims) string {
	if realSigningKey == nil {
		return ""
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	tok.Header["kid"] = realKid
	s, err := tok.SignedString(realSigningKey)
	if err != nil {
		panic(err)
	}
	return s
}

func TestAuthRejections(t *testing.T) {
	// Anonymous.
	r := request(t, "GET", "/api/v1/me", "", nil, nil)
	if r.status != 401 || r.errCode(t) != "unauthorized" {
		t.Fatalf("anon: %d %s", r.status, r.body)
	}
	// Garbage token.
	r = request(t, "GET", "/api/v1/me", "not-a-jwt", nil, nil)
	if r.status != 401 {
		t.Fatalf("garbage: %d", r.status)
	}
	// Correctly signed but expired / wrong audience / wrong issuer (real key).
	if realSigningKey != nil {
		now := time.Now()
		base := jwt.MapClaims{
			"iss": os.Getenv("AUTH_ISSUER"), "aud": "authenticated",
			"sub": ownerSub, "exp": now.Add(time.Hour).Unix(), "iat": now.Unix(),
			"email": ownerEmail,
		}
		expired := jwt.MapClaims{}
		for k, v := range base {
			expired[k] = v
		}
		expired["exp"] = now.Add(-2 * time.Hour).Unix()
		if r := request(t, "GET", "/api/v1/me", signReal(expired), nil, nil); r.status != 401 {
			t.Fatalf("expired signed token: %d %s", r.status, r.body)
		}
		wrongAud := jwt.MapClaims{}
		for k, v := range base {
			wrongAud[k] = v
		}
		wrongAud["aud"] = "anon"
		if r := request(t, "GET", "/api/v1/me", signReal(wrongAud), nil, nil); r.status != 401 {
			t.Fatalf("wrong-aud token: %d %s", r.status, r.body)
		}
		wrongIss := jwt.MapClaims{}
		for k, v := range base {
			wrongIss[k] = v
		}
		wrongIss["iss"] = "https://evil.example.com/auth/v1"
		if r := request(t, "GET", "/api/v1/me", signReal(wrongIss), nil, nil); r.status != 401 {
			t.Fatalf("wrong-iss token: %d %s", r.status, r.body)
		}
		// Service-role style token without subject must not authenticate a user.
		noSub := jwt.MapClaims{"iss": base["iss"], "aud": "authenticated", "role": "service_role",
			"exp": now.Add(time.Hour).Unix(), "iat": now.Unix()}
		if r := request(t, "GET", "/api/v1/me", signReal(noSub), nil, nil); r.status != 401 {
			t.Fatalf("no-sub token: %d %s", r.status, r.body)
		}
	}
	// Forged: attacker key with GoTrue's kid.
	atk, _ := rsa.GenerateKey(rand.Reader, 2048)
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{
		"iss": os.Getenv("AUTH_ISSUER"), "aud": "authenticated", "sub": ownerSub,
		"exp": time.Now().Add(time.Hour).Unix(), "email": ownerEmail,
	})
	tok.Header["kid"] = realKid
	forged, _ := tok.SignedString(atk)
	if r := request(t, "GET", "/api/v1/me", forged, nil, nil); r.status != 401 {
		t.Fatalf("forged token: %d %s", r.status, r.body)
	}
}

func TestMeProvisioningAndSettings(t *testing.T) {
	id := ownerInternalIDFor(t)
	if id == "" {
		t.Fatal("empty owner id")
	}
	ws := makeWorkspace(t, ownerToken, "Settings WS")
	r := request(t, "PATCH", "/api/v1/me", ownerToken, map[string]any{
		"theme": "light", "locale": "en-PH", "defaultWorkspaceId": ws["id"],
	}, nil)
	if r.status != 200 {
		t.Fatalf("patch me: %d %s", r.status, r.body)
	}
	settings := r.json(t)["settings"].(map[string]any)
	if settings["theme"] != "light" || settings["defaultWorkspaceId"] != ws["id"] {
		t.Fatalf("settings not applied: %v", settings)
	}
	// Restore defaults for later tests that assume a sane profile.
	_ = request(t, "PATCH", "/api/v1/me", ownerToken, map[string]any{"theme": "dark"}, nil)
	r = request(t, "PATCH", "/api/v1/me", ownerToken, map[string]any{"theme": "neon"}, nil)
	if r.status != 422 {
		t.Fatalf("bad theme: %d %s", r.status, r.body)
	}
	r = request(t, "PATCH", "/api/v1/me", ownerToken, map[string]any{"defaultWorkspaceId": secondWorkspaceID}, nil)
	if r.status != 422 {
		t.Fatalf("foreign default workspace: %d %s", r.status, r.body)
	}
}

func TestNotProvisionedThirdUser(t *testing.T) {
	gotrueURL := os.Getenv("GOTRUE_URL")
	serviceKey := os.Getenv("SERVICE_ROLE_KEY")
	tok, _ := gotrueUser(gotrueURL, serviceKey, "carol@akashi.local", "test-carol-pass-123")
	r := request(t, "GET", "/api/v1/me", tok, nil, nil)
	if r.status != 403 || r.errCode(t) != "not_provisioned" {
		t.Fatalf("third user: %d %s", r.status, r.body)
	}
}
