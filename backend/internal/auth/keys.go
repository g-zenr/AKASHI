package auth

import (
	"crypto/elliptic"
	"encoding/base64"
	"fmt"
	"math/big"
)

func decodeB64Raw(s string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(s)
}

func bigIntFromBytes(b []byte) *big.Int {
	return new(big.Int).SetBytes(b)
}

func curveByName(name string) (elliptic.Curve, error) {
	switch name {
	case "P-256":
		return elliptic.P256(), nil
	case "P-384":
		return elliptic.P384(), nil
	case "P-521":
		return elliptic.P521(), nil
	default:
		return nil, fmt.Errorf("unsupported curve %q", name)
	}
}
