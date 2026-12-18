package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Two actual loopback listeners distinguish an unsaved port and password
// from the profile in use. Neither listener ever forwards a request.
func TestNetworkDiagnosticsDraftIsolation(t *testing.T) {
	s := proxySettingsFixture(t)
	var previous, fresh, unsafe atomic.Int32
	const oldSecret = "fixture-password-old"
	const draftSecret = "fixture-password-new"
	listener := func(counter *atomic.Int32, password string) *httptest.Server {
		return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			counter.Add(1)
			if r.Method != http.MethodConnect || r.Host != "api.github.com:443" || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.ContentLength > 0 {
				unsafe.Add(1)
			}
			if r.Header.Get("Proxy-Authorization") != "Basic "+base64.StdEncoding.EncodeToString([]byte("fixture-user:"+password)) {
				w.Header().Set("Proxy-Authenticate", "Basic realm=must-not-echo")
				w.WriteHeader(407)
				return
			}
			w.WriteHeader(200)
		}))
	}
	saved := listener(&previous, oldSecret)
	defer saved.Close()
	unsaved := listener(&fresh, draftSecret)
	defer unsaved.Close()
	cfg := ProxyConfig{Mode: "http", Host: "127.0.0.1", Port: saved.Listener.Addr().(*net.TCPAddr).Port, Username: "fixture-user", Timeout: 2}
	state := s.rpc(proxySettingsRequest{Action: "save", Revision: "new", SecretAction: "replace", Config: cfg, Password: oldSecret})
	if state.Error != "" {
		t.Fatal(state.Error)
	}
	before, err := os.ReadFile(s.file())
	if err != nil {
		t.Fatal(err)
	}
	live := s.manager.current()
	marker := &http.Transport{}
	key := networkPoolKey{base: marker, module: "ai"}
	s.manager.pools[key] = marker
	q := proxySettingsRequest{Action: "test-proxy", Revision: state.Revision, SecretAction: "keep", Config: *state.Config}
	check := func(req proxySettingsRequest, want int) {
		t.Helper()
		results := waitDiagnostic(t, s, req)
		raw, _ := json.Marshal(results)
		if len(results) != 1 || results[0].Status != want || results[0].OK != (want == 200) || results[0].Mode != "http" {
			t.Fatal("wrong handshake result")
		}
		for _, v := range []string{oldSecret, draftSecret, "fixture-user", "must-not-echo", "Authorization"} {
			if bytes.Contains(raw, []byte(v)) {
				t.Fatal("credential or remote text leaked in diagnostic")
			}
		}
	}
	check(q, 200)
	q.Config.Port = unsaved.Listener.Addr().(*net.TCPAddr).Port
	if r := s.rpc(q); r.Error == "" || r.Pending || !strings.Contains(r.Error, "密码") {
		t.Fatal("old credential was not bound to old port")
	}
	if previous.Load() != 1 || fresh.Load() != 0 {
		t.Fatal("changed target received old password")
	}
	q.SecretAction = "replace"
	q.Password = draftSecret
	check(q, 200)
	q.Password = "intentionally-wrong"
	check(q, 407)
	q.SecretAction = "forget"
	q.Config.Username = ""
	q.Password = ""
	check(q, 407)
	q.Config.Bypass = []string{"api.github.com"}
	if r := waitDiagnostic(t, s, q)[0]; r.OK || r.Stage != "proxy_config" || !strings.Contains(r.Message, "未发起代理请求") {
		t.Fatal("bypass was treated as a successful proxy handshake")
	}
	if previous.Load() != 1 || fresh.Load() != 3 || unsafe.Load() != 0 {
		t.Fatal("unexpected listener, credentials or method")
	}
	after, err := os.ReadFile(s.file())
	if err != nil || !bytes.Equal(before, after) || s.revision != state.Revision || s.manager.current() != live || s.manager.pools[key] != marker || s.manager.Snapshot().Password != oldSecret {
		t.Fatal("draft affected active policy, credentials, profile, or pool")
	}
	check(proxySettingsRequest{Action: "probe", Revision: state.Revision, Service: "handshake"}, 200)
	if previous.Load() != 2 {
		t.Fatal("saved diagnosis used draft target")
	}
}

func TestNetworkDiagnosticsDraftBoundsAndCancel(t *testing.T) {
	s := proxySettingsFixture(t)
	started := make(chan struct{}, 1)
	done := make(chan struct{}, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started <- struct{}{}
		select {
		case <-r.Context().Done():
			done <- struct{}{}
		case <-time.After(4 * time.Second):
		}
	}))
	defer srv.Close()
	q := proxySettingsRequest{Action: "test-proxy", Revision: "new", SecretAction: "keep", Config: ProxyConfig{
		Mode: "direct", Policies: map[string]string{"webdav": "proxy"}, Host: "127.0.0.1", Port: srv.Listener.Addr().(*net.TCPAddr).Port, Timeout: 3,
	}}
	for _, change := range []func(*proxySettingsRequest){
		func(r *proxySettingsRequest) { r.Revision = "stale" },
		func(r *proxySettingsRequest) { r.Config.Port = 65536 },
		func(r *proxySettingsRequest) { r.Config.Host = "http://bad.example/" },
		func(r *proxySettingsRequest) { r.Config.Policies = nil },
		func(r *proxySettingsRequest) { r.Service = "ai" },
		func(r *proxySettingsRequest) { r.AIEndpoint = srv.URL },
		func(r *proxySettingsRequest) { r.AllowDirect = true },
		func(r *proxySettingsRequest) { r.ReplaceDamaged = true },
		func(r *proxySettingsRequest) { r.ID = "untrusted" },
		func(r *proxySettingsRequest) { r.Password = "do-not-echo" },
	} {
		bad := q
		change(&bad)
		if r := s.rpc(bad); r.Pending || r.Error == "" || strings.Contains(r.Error, "do-not-echo") {
			t.Fatal("invalid draft accepted or unsafe error")
		}
	}
	if len(started) > 0 {
		t.Fatal("invalid draft reached network")
	}
	r := s.rpc(q)
	if !r.Pending || r.ID == "" {
		t.Fatal("valid independent proxy did not start", r.Error)
	}
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("no actual handshake")
	}
	if s.rpc(q).Error == "" {
		t.Fatal("two diagnostics overlapped")
	}
	if r := s.rpc(proxySettingsRequest{Action: "cancel", ID: r.ID}); r.Error != "" {
		t.Fatal(r.Error)
	}
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("cancel did not close draft socket")
	}
	if _, err := os.Stat(s.file()); !os.IsNotExist(err) {
		t.Fatal("draft persisted a profile")
	}
	if err := os.WriteFile(s.file(), []byte("changed externally"), 0600); err != nil {
		t.Fatal(err)
	}
	if r := s.rpc(q); r.Pending || r.Error != proxyChangedText || !r.Reload {
		t.Fatal("changed profile not rejected")
	}
	s.rpc(proxySettingsRequest{Action: "reload"})
	if r := s.rpc(q); r.Pending || r.Error != proxyBlockedText {
		t.Fatal("a draft bypassed a blocked profile")
	}
}
