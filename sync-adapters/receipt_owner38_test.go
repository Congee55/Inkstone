package syncadapters

import (
	"context"
	"errors"
	c "inkstone/synccore"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

// The caller holds an already-confirmed exclusive MKCOL. A lost owner PUT reply
// may be reconciled by an exact scoped GET, never inferred or retransmitted.
func TestOwnerReceipt38(t *testing.T) {
	for _, tc := range []struct {
		name, back string
		status     int
		want       error
	}{{"lost_match", "only-this-nonce", 0, nil}, {"lost_foreign", "a-different-nonce", 0, c.ErrIntegrity}, {"lost_missing", "", 0, c.ErrNotFound}, {"precondition", "only-this-nonce", 412, ErrDAVClaim}} {
		t.Run(tc.name, func(t *testing.T) {
			var puts, gets atomic.Int32
			srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/fixture/r-0000000000000001/owner" {
					t.Errorf("path outside test scope")
					http.NotFound(w, r)
					return
				}
				switch r.Method {
				case "PUT":
					puts.Add(1)
					b, _ := io.ReadAll(r.Body)
					if string(b) != "only-this-nonce" || r.Header.Get("If-None-Match") != "*" {
						t.Error("not create-only")
					}
					if tc.status != 0 {
						w.WriteHeader(tc.status)
						return
					}
					conn, _, err := w.(http.Hijacker).Hijack()
					if err != nil {
						t.Error(err)
						return
					}
					conn.Close()
				case "GET":
					gets.Add(1)
					if tc.back == "" {
						http.NotFound(w, r)
						return
					}
					io.WriteString(w, tc.back)
				default:
					t.Errorf("unexpected %s", r.Method)
					http.Error(w, "unexpected", 405)
				}
			}))
			defer srv.Close()
			dav, e := NewWebDAV(srv.URL+"/fixture", "fixture", "ephemeral")
			if e != nil {
				t.Fatal(e)
			}
			dav.client = srv.Client()
			slots := &davSlots{w: dav}
			e = slots.setOwner(context.Background(), "r-0000000000000001", "only-this-nonce")
			if !errors.Is(e, tc.want) || puts.Load() != 1 || (tc.status == 0 && gets.Load() != 1) || (tc.status != 0 && gets.Load() != 0) {
				t.Fatalf("result=%v puts=%d gets=%d", e, puts.Load(), gets.Load())
			}
		})
	}
}
