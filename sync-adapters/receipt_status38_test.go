package syncadapters

import (
	"errors"
	c "inkstone/synccore"
	"testing"
)

func TestReceiptGateway38(t *testing.T) {
	for _, code := range []int{401, 403, 409, 412, 423, 429, 500, 502, 503, 504, 507} {
		for _, m := range []string{"GET", "MOVE", "PUT", "PROPFIND"} {
			target := m == "GET" && (code == 502 || code == 504)
			got := c.ReadLost38(&DAVStatus38{Code: code, Method: m})
			if got != target {
				t.Fatalf("%s %d => %v", m, code, got)
			}
		}
	}
	if c.ReadLost38(errors.New("untrusted")) {
		t.Fatal("unclassified error retried")
	}
}
