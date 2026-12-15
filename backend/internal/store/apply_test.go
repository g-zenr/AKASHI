package store

import (
	"encoding/json"
	"testing"
)

func TestValidateItemExpenseAmountMinor(t *testing.T) {
	amount := func(v int64) *int64 { return &v }
	tests := []struct {
		name   string
		kind   string
		amount *int64
		want   string
	}{
		{"negative expense", "expense", amount(-500), "must be >= 0"},
		{"negative income", "income", amount(-100), "must be >= 0"},
		{"zero", "expense", amount(0), ""},
		{"positive", "expense", amount(500), ""},
		{"missing amount", "expense", nil, "required for expenses"},
	}
	svc := &applySvc{}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			kindB, _ := json.Marshal(tc.kind)
			currency := "PHP"
			it := &Item{
				Type:        "expense",
				Title:       "x",
				Status:      "recorded",
				AmountMinor: tc.amount,
				Currency:    &currency,
				Data:        map[string]json.RawMessage{"kind": kindB},
			}
			fields := svc.validateItem(it)
			if got := fields["amountMinor"]; got != tc.want {
				t.Fatalf("amountMinor = %q, want %q (fields: %v)", got, tc.want, fields)
			}
			if tc.want == "" && len(fields) != 0 {
				t.Fatalf("valid expense rejected: %v", fields)
			}
		})
	}
}
