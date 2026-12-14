package httpx

import (
	"encoding/json"
	"errors"
	"net/http"

	"akashi/backend/internal/logging"
)

type APIError struct {
	Status  int               `json:"-"`
	Code    string            `json:"code"`
	Message string            `json:"message"`
	Fields  map[string]string `json:"fields,omitempty"`
	Item    json.RawMessage   `json:"item,omitempty"`
}

func (e *APIError) Error() string { return e.Code + ": " + e.Message }

func New(status int, code, message string) *APIError {
	return &APIError{Status: status, Code: code, Message: message}
}

func Validation(message string, fields map[string]string) *APIError {
	return &APIError{Status: 422, Code: "validation_failed", Message: message, Fields: fields}
}

func NotFound(message string) *APIError {
	return &APIError{Status: 404, Code: "not_found", Message: message}
}

func Unauthorized(message string) *APIError {
	return &APIError{Status: 401, Code: "unauthorized", Message: message}
}

func Forbidden(message string) *APIError {
	return &APIError{Status: 403, Code: "forbidden", Message: message}
}

func Conflict(code, message string) *APIError {
	return &APIError{Status: 409, Code: code, Message: message}
}

func Internal() *APIError {
	return &APIError{Status: 500, Code: "internal_error", Message: "internal error"}
}

type errorBody struct {
	Error struct {
		Code      string            `json:"code"`
		Message   string            `json:"message"`
		RequestID string            `json:"requestId"`
		Fields    map[string]string `json:"fields,omitempty"`
		Item      json.RawMessage   `json:"item,omitempty"`
	} `json:"error"`
}

func WriteError(w http.ResponseWriter, r *http.Request, err error) {
	var apiErr *APIError
	if !errors.As(err, &apiErr) {
		apiErr = Internal()
	}
	var body errorBody
	body.Error.Code = apiErr.Code
	body.Error.Message = apiErr.Message
	body.Error.RequestID = logging.RequestID(r.Context())
	body.Error.Fields = apiErr.Fields
	body.Error.Item = apiErr.Item
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(apiErr.Status)
	_ = json.NewEncoder(w).Encode(body)
}

func WriteJSON(w http.ResponseWriter, r *http.Request, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// DecodeJSON decodes a request body, mapping syntax errors to 422 and
// oversize bodies (enforced by middleware) to 413.
func DecodeJSON(r *http.Request, v any) error {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return &APIError{Status: 413, Code: "payload_too_large", Message: "request body too large"}
		}
		return Validation("invalid JSON body", nil)
	}
	return nil
}
