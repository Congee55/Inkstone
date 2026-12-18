package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// The endpoint is a disposable TLS server. Its error body deliberately
// reflects credential-looking strings; they must not cross the UI bridge.
func TestDelta28DiagnosticPrivacy(t *testing.T) {
	const u = "fixture-private-user"
	const p = "fixture-private-password"
	const body = "fixture-private-body-from-server"
	s := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, pass, ok := r.BasicAuth()
		if !ok || user != u || pass != p {
			t.Error("test request did not use isolated credentials")
		}
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte("<error><Code>" + body + "</Code><Message>Authorization: " + p + "</Message></error>"))
	}))
	defer s.Close()
	m := newSyncMeter(false)
	ctx := m.context(context.Background())
	d, err := openDeltaObject(ctx, s.Client(), inkSyncRequest{Provider: "webdav", Endpoint: s.URL + "/dav/inkstone.json", Username: u, Password: p})
	if err != nil {
		t.Fatal(err)
	}
	_, _, _, err = d.get("manifest.json", deltaLimit)
	if err == nil {
		t.Fatal("expected rejection")
	}
	m.finish()
	full := m.snapshot(true)
	if len(full.History) == 0 {
		t.Fatal("no trace for HTTP rejection")
	}
	found := false
	for _, e := range full.History {
		if e.Method == "GET" && e.Status == 403 {
			found = true
		}
	}
	if !found {
		t.Fatalf("missing GET/403 event: %+v", full.History)
	}
	raw, err2 := json.Marshal(full)
	if err2 != nil {
		t.Fatal(err2)
	}
	for _, secret := range []string{u, p, body, s.URL, "Authorization"} {
		if strings.Contains(string(raw), secret) || strings.Contains(err.Error(), secret) {
			t.Fatal("a private request or response field crossed the boundary")
		}
	}
	if len(m.snapshot(false).History) != 0 {
		t.Fatal("poll returned full diagnostics without request")
	}
}
