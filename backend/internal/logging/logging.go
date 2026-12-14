package logging

import (
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"log/slog"
	"regexp"
	"strings"
)

type ctxKey struct{}

func WithRequestID(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, ctxKey{}, id)
}

func RequestID(ctx context.Context) string {
	if v, ok := ctx.Value(ctxKey{}).(string); ok {
		return v
	}
	return ""
}

func NewRequestID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("%d", 0)
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x",
		b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

var (
	bearerRe = regexp.MustCompile(`(?i)Bearer\s+[A-Za-z0-9._\-]+`)
	emailRe  = regexp.MustCompile(`[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}`)
	secretRe = regexp.MustCompile(`(?i)(password|secret|token|api[_-]?key|authorization)\s*[:=]\s*\S+`)
)

func RedactString(s string) string {
	s = bearerRe.ReplaceAllString(s, "Bearer [REDACTED]")
	s = secretRe.ReplaceAllString(s, "$1=[REDACTED]")
	s = emailRe.ReplaceAllString(s, "[REDACTED]")
	return s
}

func sensitiveKey(k string) bool {
	k = strings.ToLower(k)
	for _, sub := range []string{"password", "secret", "token", "authorization", "api_key", "apikey", "cookie", "email", "body", "content"} {
		if strings.Contains(k, sub) {
			return true
		}
	}
	return false
}

// RedactHandler wraps a slog handler and strips secret-bearing attributes.
type RedactHandler struct{ inner slog.Handler }

func NewRedactHandler(w io.Writer, level slog.Level) slog.Handler {
	return &RedactHandler{inner: slog.NewJSONHandler(w, &slog.HandlerOptions{Level: level})}
}

func (h *RedactHandler) Enabled(ctx context.Context, l slog.Level) bool {
	return h.inner.Enabled(ctx, l)
}

func (h *RedactHandler) Handle(ctx context.Context, r slog.Record) error {
	out := slog.NewRecord(r.Time, r.Level, RedactString(r.Message), r.PC)
	if id := RequestID(ctx); id != "" {
		out.AddAttrs(slog.String("request_id", id))
	}
	r.Attrs(func(a slog.Attr) bool {
		if sensitiveKey(a.Key) {
			out.AddAttrs(slog.String(a.Key, "[REDACTED]"))
			return true
		}
		v := a.Value
		if v.Kind() == slog.KindString {
			out.AddAttrs(slog.String(a.Key, RedactString(v.String())))
		} else if v.Kind() == slog.KindAny {
			out.AddAttrs(slog.Any(a.Key, RedactAny(v.Any())))
		} else {
			out.AddAttrs(a)
		}
		return true
	})
	return h.inner.Handle(ctx, out)
}

func RedactAny(v any) any {
	switch t := v.(type) {
	case string:
		return RedactString(t)
	case error:
		return RedactString(t.Error())
	default:
		return v
	}
}

func (h *RedactHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return &RedactHandler{inner: h.inner.WithAttrs(attrs)}
}

func (h *RedactHandler) WithGroup(name string) slog.Handler {
	return &RedactHandler{inner: h.inner.WithGroup(name)}
}

func New(w io.Writer, levelStr string) *slog.Logger {
	level := slog.LevelInfo
	switch strings.ToLower(levelStr) {
	case "debug":
		level = slog.LevelDebug
	case "warn":
		level = slog.LevelWarn
	case "error":
		level = slog.LevelError
	}
	return slog.New(NewRedactHandler(w, level))
}

// FromContext returns the request-scoped logger (with request_id) if present.
func FromContext(ctx context.Context, base *slog.Logger) *slog.Logger {
	return base
}
