package storage

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

type fakeS3 struct {
	mu      sync.Mutex
	objects map[string][]byte
	lastPut http.Header
	lastGet http.Header
}

func (f *fakeS3) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		// path: /bucket/key...
		parts := strings.SplitN(strings.TrimPrefix(r.URL.Path, "/"), "/", 2)
		if len(parts) < 2 {
			w.WriteHeader(400)
			return
		}
		key := parts[1]
		switch r.Method {
		case http.MethodPut:
			f.lastPut = r.Header.Clone()
			b, _ := io.ReadAll(r.Body)
			if f.objects == nil {
				f.objects = map[string][]byte{}
			}
			f.objects[key] = b
			w.Header().Set("ETag", `"abc"`)
			w.WriteHeader(200)
		case http.MethodGet:
			f.lastGet = r.Header.Clone()
			b, ok := f.objects[key]
			if !ok {
				w.Header().Set("Content-Type", "application/xml")
				w.WriteHeader(404)
				_, _ = w.Write([]byte(`<?xml version="1.0"?><Error><Code>NoSuchKey</Code><Message>missing</Message></Error>`))
				return
			}
			w.Header().Set("Content-Type", "text/plain")
			w.Header().Set("x-amz-meta-sha256", "deadbeef")
			_, _ = w.Write(b)
		case http.MethodDelete:
			delete(f.objects, key)
			w.WriteHeader(204)
		default:
			w.WriteHeader(405)
		}
	})
}

func TestPutGetDeleteRoundTrip(t *testing.T) {
	fake := &fakeS3{objects: map[string][]byte{}}
	srv := httptest.NewServer(fake.handler())
	defer srv.Close()
	c := New(srv.URL, "bucket", "akid", "secret", "us-east-1")
	ctx := context.Background()
	payload := "hello object storage"
	err := c.PutObject(ctx, PutInput{
		Key: "ws1/documents/doc1", ContentType: "text/plain",
		Body: strings.NewReader(payload), Size: int64(len(payload)),
		SHA256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
	})
	if err != nil {
		t.Fatal(err)
	}
	auth := fake.lastPut.Get("Authorization")
	if !strings.Contains(auth, "AWS4-HMAC-SHA256") || !strings.Contains(auth, "Credential=akid/") {
		t.Fatalf("bad authorization header: %q", auth)
	}
	if !strings.Contains(auth, "x-amz-content-sha256") {
		t.Fatalf("payload hash not signed: %q", auth)
	}
	body, info, err := c.GetObject(ctx, "ws1/documents/doc1")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(body)
	body.Close()
	if string(b) != payload {
		t.Fatalf("got %q", b)
	}
	if info.ContentType != "text/plain" || info.Metadata["sha256"] != "deadbeef" {
		t.Fatalf("info = %+v", info)
	}
	if err := c.DeleteObject(ctx, "ws1/documents/doc1"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := c.GetObject(ctx, "ws1/documents/doc1"); !IsNotFound(err) {
		t.Fatalf("missing get err = %v", err)
	}
	// Delete of a missing key is idempotent.
	if err := c.DeleteObject(ctx, "ws1/documents/doc1"); err != nil {
		t.Fatalf("idempotent delete: %v", err)
	}
}

func TestUnconfiguredClient(t *testing.T) {
	c := New("", "", "", "", "")
	if c.Configured() {
		t.Fatal("empty client reported configured")
	}
	if err := c.DeleteObject(context.Background(), "k"); err == nil {
		t.Fatal("unconfigured delete should fail")
	}
}
