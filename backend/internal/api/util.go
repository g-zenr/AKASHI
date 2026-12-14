package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"

	"akashi/backend/internal/httpx"
	"akashi/backend/internal/store"
)

func httpxDecodeStrict(r *http.Request, v any) error {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return &httpx.APIError{Status: 413, Code: "payload_too_large", Message: "request body too large"}
		}
		return httpx.Validation("invalid JSON body", nil)
	}
	return nil
}

// scanSearchRow scans item columns + rank + excerpt + updated text.
func scanSearchRow(rows pgx.Rows) (*store.Item, float64, string, string, error) {
	return store.ScanSearchRow(rows)
}

func locOrUTC(name string) *time.Location {
	if loc, err := time.LoadLocation(name); err == nil {
		return loc
	}
	return time.UTC
}

func scanItemWithSeq(rows pgx.Rows) (*store.Item, int64, error) {
	return store.ScanItemRowWithSeq(rows)
}
