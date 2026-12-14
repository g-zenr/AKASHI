package logging

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"
)

func TestRedactString(t *testing.T) {
	in := "Authorization: Bearer abc.def.ghi owner@akashi.local password=hunter2"
	out := RedactString(in)
	if strings.Contains(out, "abc.def.ghi") || strings.Contains(out, "owner@akashi.local") || strings.Contains(out, "hunter2") {
		t.Fatalf("secret leaked: %s", out)
	}
}

func TestHandlerRedactsAttrs(t *testing.T) {
	var buf bytes.Buffer
	log := slog.New(NewRedactHandler(&buf, slog.LevelDebug))
	ctx := WithRequestID(context.Background(), "req-123")
	log.InfoContext(ctx, "test", "token", "supersecretvalue", "email", "a@b.co", "error", "Bearer xyz123")
	out := buf.String()
	for _, leak := range []string{"supersecretvalue", "a@b.co", "xyz123"} {
		if strings.Contains(out, leak) {
			t.Fatalf("leak %q in %s", leak, out)
		}
	}
	if !strings.Contains(out, "req-123") {
		t.Fatalf("missing request id: %s", out)
	}
}

func TestNewRequestIDIsUUIDShape(t *testing.T) {
	id := NewRequestID()
	if len(id) != 36 || id[8] != '-' || id[13] != '-' || id[18] != '-' || id[23] != '-' {
		t.Fatalf("bad uuid: %q", id)
	}
}
