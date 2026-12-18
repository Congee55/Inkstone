package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	feed "inkstone/shell/updatefeed"
)

func waitDiagnostic(t *testing.T, s *networkSettings, q proxySettingsRequest) []proxyProbeResult {
	t.Helper()
	r := s.rpc(q)
	if !r.Pending || r.ID == "" {
		t.Fatal("no diagnosis ticket", r.Error)
	}
	end := time.Now().Add(4 * time.Second)
	for r.Pending && time.Now().Before(end) {
		time.Sleep(time.Millisecond)
		r = s.rpc(proxySettingsRequest{Action: "poll", ID: r.ID})
	}
	if r.Error != "" || r.Pending || len(r.Results) == 0 {
		t.Fatal("incomplete diagnosis", r.Error)
	}
	return r.Results
}

func TestNetworkDiagnosticsPortAndHTTPHandshake(t *testing.T) {
	s := proxySettingsFixture(t)
	const standalone = "not-a-service-account"
	const secret = "proxy-secret-synthetic"
	var hits atomic.Int32
	var reject atomic.Bool
	var unexpected atomic.Bool
	var expected atomic.Value
	expected.Store("api.github.com:443")
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.Method != "CONNECT" || r.Host != expected.Load().(string) || r.Header.Get("Proxy-Authorization") != "Basic "+base64.StdEncoding.EncodeToString([]byte(standalone+":"+secret)) ||
			r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.ContentLength > 0 {
			unexpected.Store(true)
		}
		if reject.Load() {
			w.Header().Set("Proxy-Authenticate", `Basic realm="remote-injected-secret"`)
			w.WriteHeader(http.StatusProxyAuthRequired)
			return
		}
		w.WriteHeader(200)
	}))
	defer proxy.Close()
	cfg := ProxyConfig{Mode: "http", Host: "127.0.0.1", Port: proxy.Listener.Addr().(*net.TCPAddr).Port, Username: standalone, Timeout: 2}
	out := s.rpc(proxySettingsRequest{Action: "save", Revision: "new", Config: cfg, SecretAction: "replace", Password: secret})
	if out.Error != "" {
		t.Fatal(out.Error)
	}
	probe := func(service string) proxyProbeResult {
		r := waitDiagnostic(t, s, proxySettingsRequest{Action: "probe", Revision: out.Revision, Service: service})[0]
		raw, _ := json.Marshal(r)
		for _, word := range []string{secret, standalone, "remote-injected-secret", "private-path", "private-sync-password", "Authorization"} {
			if bytes.Contains(raw, []byte(word)) {
				t.Fatal("sensitive or remote-controlled data reached result")
			}
		}
		return r
	}
	if r := probe("port"); !r.OK || r.Stage != "proxy_tcp" || r.Status != 0 || r.Reachable || hits.Load() != 0 || !strings.Contains(r.Message, "尚未验证") {
		t.Fatal("a listening port must not imply working proxy", r)
	}
	if r := probe("handshake"); !r.OK || r.Stage != "proxy_handshake" || r.Status != 200 || r.Mode != "http" || hits.Load() != 1 {
		t.Fatal("CONNECT handshake not observed", r)
	}
	reject.Store(true)
	if r := probe("handshake"); r.OK || r.Status != 407 || r.Stage != "proxy_auth" || hits.Load() != 2 {
		t.Fatal("authentication failure not classified", r)
	}
	if r := probe("github"); r.OK || r.Status != 407 || r.Stage != "proxy_auth" || hits.Load() != 3 {
		t.Fatal("github probe evaded configured proxy", r)
	}
	profiles := syncProfileStore{dir: s.root, protect: s.protect, unprotect: s.unprotect}
	if _, e := profiles.manage(inkSyncRequest{Provider: "webdav", Action: "profile-save", Remember: true, Endpoint: "https://dav.test/private-path/file.json", Username: "fixture", Password: "private-sync-password"}); e != nil {
		t.Fatal(e)
	}
	expected.Store("dav.test:443")
	if r := probe("webdav"); r.OK || r.Status != 407 || r.Stage != "proxy_auth" || hits.Load() != 4 {
		t.Fatal("WebDAV probe not routed", r)
	}
	if unexpected.Load() {
		t.Fatal("unexpected target, proxy authorization or service header")
	}
	proxy.Close()
	if r := probe("port"); r.OK || r.Stage != "proxy_tcp" || r.Status != 0 {
		t.Fatal("closed proxy incorrectly accepted", r)
	}
}

func TestNetworkDiagnosticsSOCKS5(t *testing.T) {
	t.Run("saved", func(t *testing.T) { exerciseSOCKS5Probe(t, false) })
	t.Run("draft", func(t *testing.T) { exerciseSOCKS5Probe(t, true) })
}

func exerciseSOCKS5Probe(t *testing.T, draft bool) {
	t.Helper()
	ln, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer ln.Close()
	result := make(chan error, 1)
	go func() {
		c, err := ln.Accept()
		if err != nil {
			result <- err
			return
		}
		defer c.Close()
		_ = c.SetDeadline(time.Now().Add(2 * time.Second))
		expect := func(want []byte) error {
			got := make([]byte, len(want))
			if _, e := io.ReadFull(c, got); e != nil {
				return e
			}
			if !bytes.Equal(got, want) {
				return fmt.Errorf("unexpected SOCKS5 handshake")
			}
			return nil
		}
		if e := expect([]byte{5, 1, 0}); e != nil {
			result <- e
			return
		}
		if _, e := c.Write([]byte{5, 0}); e != nil {
			result <- e
			return
		}
		want := append([]byte{5, 1, 0, 3, 14}, "api.github.com"...)
		if e := expect(append(want, 1, 187)); e != nil {
			result <- e
			return
		}
		_, err = c.Write([]byte{5, 0, 0, 1, 127, 0, 0, 1, 1, 187})
		result <- err
	}()
	s := proxySettingsFixture(t)
	cfg := ProxyConfig{Mode: "socks5", Host: "127.0.0.1", Port: ln.Addr().(*net.TCPAddr).Port, Timeout: 2}
	q := proxySettingsRequest{Action: "test-proxy", Revision: "new", Config: cfg, SecretAction: "keep"}
	if !draft {
		q.Action = "save"
		out := s.rpc(q)
		if out.Error != "" {
			t.Fatal(out.Error)
		}
		q = proxySettingsRequest{Action: "probe", Revision: out.Revision, Service: "handshake"}
	}
	r := waitDiagnostic(t, s, q)[0]
	if draft && (s.manager.Snapshot().Mode != "direct" || s.revision != "new") {
		t.Fatal("SOCKS5 draft modified the active profile")
	}
	if !r.OK || r.Mode != "socks5" || r.Stage != "proxy_handshake" || r.Status != 0 {
		t.Fatal("SOCKS5 handshake failed", r)
	}
	if e := <-result; e != nil {
		t.Fatal(e)
	}
}

func TestNetworkDiagnosticsLocalAIAndConsent(t *testing.T) {
	s := proxySettingsFixture(t)
	var calls, status atomic.Int32
	var unexpected atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != "GET" || r.URL.Path != "/v1/models" || r.URL.RawQuery != "" ||
			r.Header.Get("Authorization") != "" || r.Header.Get("Proxy-Authorization") != "" || r.Header.Get("Cookie") != "" || r.ContentLength > 0 {
			unexpected.Store(true)
		}
		w.Header().Set("Location", "/should-not-open")
		w.WriteHeader(int(status.Load()))
		_, _ = io.WriteString(w, "arbitrary-body-never-return")
	}))
	defer server.Close()
	// A forced proxy for AI may not forward the local model to that proxy.
	cfg := ProxyConfig{Mode: "http", Host: "127.0.0.1", Port: 1, Timeout: 2, Policies: map[string]string{"ai": "proxy"}}
	state := s.rpc(proxySettingsRequest{Action: "save", Revision: "new", Config: cfg, SecretAction: "keep"})
	if state.Error != "" {
		t.Fatal(state.Error)
	}
	q := proxySettingsRequest{Action: "probe", Service: "ai", AIEndpoint: server.URL + "/v1/chat/completions", Revision: state.Revision}
	for i, code := range []int{200, 302, 401, 403, 404, 405, 429, 500} {
		status.Store(int32(code))
		r := waitDiagnostic(t, s, q)[0]
		if r.Mode != "direct" || r.Reason != "local" || r.Stage != "http" || r.Status != code || r.OK != (code == 200) || !r.Reachable || r.Latency < 0 || strings.Contains(r.Message, "arbitrary-body") ||
			calls.Load() != int32(i+1) || unexpected.Load() {
			t.Fatal("invalid model check, credentials, response, method or redirect", r)
		}
	}
	q.Action = "prepare"
	p := s.rpc(q)
	if p.ID == "" || p.Target != strings.TrimPrefix(server.URL, "http://") {
		t.Fatal("comparison destination mismatch")
	}
	count := calls.Load()
	compare := proxySettingsRequest{Action: "compare", ID: p.ID, Revision: state.Revision}
	if r := s.rpc(compare); r.Error == "" || r.Pending || calls.Load() != count {
		t.Fatal("direct test without explicit permission")
	}
	compare.AllowDirect = true
	if r := s.rpc(compare); r.Error == "" {
		t.Fatal("declined challenge re-used")
	}
	compare.ID = s.rpc(q).ID
	compare.Service = "github" // ignored: exact approved destination is pinned
	status.Store(200)
	pair := waitDiagnostic(t, s, compare)
	if len(pair) != 2 || !pair[0].OK || pair[1].OK || pair[1].Stage != "proxy_config" || calls.Load() != count+1 {
		t.Fatal("local comparison should explicitly skip proxy", pair)
	}
	if r := s.rpc(compare); r.Error == "" {
		t.Fatal("approval replay")
	}
	compare.ID = s.rpc(q).ID
	s.compare.expires = time.Now().Add(-time.Second)
	if r := s.rpc(compare); r.Error == "" {
		t.Fatal("expired approval")
	}
}

func TestNetworkDiagnosticsCancellationAndTimeout(t *testing.T) {
	s := proxySettingsFixture(t)
	started := make(chan struct{}, 2)
	cancelled := make(chan struct{}, 2)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started <- struct{}{}
		select {
		case <-r.Context().Done():
			cancelled <- struct{}{}
		case <-time.After(4 * time.Second):
		}
	}))
	defer srv.Close()
	q := proxySettingsRequest{Action: "probe", Revision: "new", Service: "ai", AIEndpoint: srv.URL}
	r := s.rpc(q)
	if !r.Pending {
		t.Fatal("start blocked")
	}
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("request not started")
	}
	if s.rpc(q).Error == "" || s.rpc(proxySettingsRequest{Action: "cancel", ID: "bad-ticket"}).Error == "" {
		t.Fatal("concurrent operation or mismatched cancellation")
	}
	if stopped := s.rpc(proxySettingsRequest{Action: "cancel", ID: r.ID}); stopped.Error != "" {
		t.Fatal(stopped.Error)
	}
	select {
	case <-cancelled:
	case <-time.After(2 * time.Second):
		t.Fatal("cancellation not propagated")
	}
	target, e := s.destination(q)
	if e != nil {
		t.Fatal(e)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
	defer cancel()
	timed := probeConnection(ctx, s.manager.Snapshot(), target, "")
	if timed.OK || !strings.Contains(timed.Message, "超时") || timed.Stage != "headers" {
		t.Fatal("response timeout not classified", timed)
	}
}

func TestNetworkDiagnosticsTargetsAndTLS(t *testing.T) {
	s := proxySettingsFixture(t)
	for _, bad := range []string{"http://remote.invalid", "https://name:password@service.invalid", "https://host.invalid/?secret=...", "https://host.invalid/#fragment", "file://local"} {
		if _, e := s.destination(proxySettingsRequest{Service: "ai", AIEndpoint: bad}); e == nil {
			t.Fatal("invalid AI destination admitted")
		}
	}
	for _, service := range []string{"custom", "webdav", "s3"} {
		if r := s.rpc(proxySettingsRequest{Action: "probe", Revision: "new", Service: service}); r.Pending || r.Error == "" {
			t.Fatal("missing destination silently substituted", service)
		}
	}
	defaultTarget, err := s.destination(proxySettingsRequest{Service: "update", AIEndpoint: "http://127.0.0.1:1/injected"})
	if err != nil || defaultTarget.url.String() != githubReleaseAPI || defaultTarget.method != http.MethodHead || defaultTarget.module != "update" {
		t.Fatal("default update diagnostic must use only the pinned anonymous GitHub API")
	}
	source := feed.Source{URL: "https://updates.example.com/stable/inkstone-stable.json", Key: base64.StdEncoding.EncodeToString(make([]byte, 32))}
	release := &releaseService{root: s.root, seal: s.protect, open: s.unprotect}
	if e := release.persist(releasePrefs{Source: source}); e != nil {
		t.Fatal(e)
	}
	u, e := s.destination(proxySettingsRequest{Service: "update", AIEndpoint: "http://127.0.0.1:1/injected"})
	if e != nil || u.url.String() != source.URL || u.method != http.MethodHead || u.module != "update" {
		t.Fatal("update target not pinned to protected source")
	}
	// Real, isolated TLS service. A separate test client trusts only the fixture
	// certificate; production model probes below must reject that same CA.
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodHead || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.Header.Get("Proxy-Authorization") != "" {
			w.WriteHeader(400)
			return
		}
		w.WriteHeader(204)
	}))
	srv.Config.ErrorLog = log.New(io.Discard, "", 0)
	srv.StartTLS()
	defer srv.Close()
	u.url, _ = url.Parse(srv.URL)
	for _, name := range []string{"update", "webdav", "s3"} {
		u.service = name
		u.module = name
		c := s.manager.Client(name, srv.Client())
		r := executeServiceProbe(context.Background(), c, u, proxyProbeResult{})
		c.CloseIdleConnections()
		if !r.OK || r.Status != 204 {
			t.Fatal("isolated HTTPS service probe failed", name, r)
		}
	}
	r := waitDiagnostic(t, s, proxySettingsRequest{Action: "probe", Service: "ai", AIEndpoint: srv.URL, Revision: "new"})[0]
	if r.OK || r.Stage != "tls" || r.Status != 0 {
		t.Fatal("untrusted TLS certificate not rejected", r)
	}
}

// Compare the exact same TLS origin using the production request/response
// decoder over two real transports. DNS is replaced only in the fixture;
// every socket is constrained to the two local listeners.
func TestNetworkDiagnosticsTwoPathsSameTLSOrigin(t *testing.T) {
	var requests, tunnels atomic.Int32
	var leaked atomic.Bool
	origin := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != "example.com" || r.URL.Path != "/v1/models" || r.Header.Get("Authorization") != "" ||
			r.Header.Get("Proxy-Authorization") != "" || r.Method != "GET" {
			leaked.Store(true)
		}
		requests.Add(1)
		w.WriteHeader(204)
	}))
	defer origin.Close()
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "CONNECT" || r.Host != "example.com:443" || r.Header.Get("Proxy-Authorization") != "Basic "+base64.StdEncoding.EncodeToString([]byte("fixture:only-for-test")) {
			w.WriteHeader(407)
			return
		}
		to, e := net.DialTimeout("tcp", origin.Listener.Addr().String(), 2*time.Second)
		if e != nil {
			w.WriteHeader(502)
			return
		}
		defer to.Close()
		incoming, buf, e := w.(http.Hijacker).Hijack()
		if e != nil {
			return
		}
		defer incoming.Close()
		limit := time.Now().Add(3 * time.Second)
		_ = incoming.SetDeadline(limit)
		_ = to.SetDeadline(limit)
		_, _ = io.WriteString(incoming, "HTTP/1.1 200 Connection Established\r\n\r\n")
		tunnels.Add(1)
		done := make(chan struct{})
		go func() { _, _ = io.Copy(to, buf); _ = to.Close(); close(done) }()
		_, _ = io.Copy(incoming, to)
		_ = incoming.Close()
		<-done
	}))
	defer proxy.Close()
	cfg := ProxyConfig{Mode: "http", Host: "127.0.0.1", Port: proxy.Listener.Addr().(*net.TCPAddr).Port, Username: "fixture", Password: "only-for-test"}
	tr := origin.Client().Transport.(*http.Transport).Clone()
	tr.DisableKeepAlives = true
	tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		switch addr {
		case "example.com:443":
			addr = origin.Listener.Addr().String()
		case proxy.Listener.Addr().String():
		default:
			return nil, fmt.Errorf("unexpected test dial")
		}
		return (&net.Dialer{}).DialContext(ctx, network, addr)
	}
	n := NewNetworkManager()
	client := n.Client("ai", &http.Client{Transport: tr, Timeout: 3 * time.Second})
	defer client.CloseIdleConnections()
	s := proxySettingsFixture(t)
	target, e := s.destination(proxySettingsRequest{Service: "ai", AIEndpoint: "https://example.com/v1"})
	if e != nil {
		t.Fatal(e)
	}
	for _, path := range []string{"direct", "proxy"} {
		cfg.Policies = map[string]string{"ai": path}
		if e = n.Apply(cfg); e != nil {
			t.Fatal(e)
		}
		var selected ProxyRoute
		ctx := withNetworkRoute(t.Context(), func(r ProxyRoute) { selected = r })
		r := executeServiceProbe(ctx, client, target, proxyProbeResult{})
		if !r.OK || r.Status != 204 || selected.URL != nil || path == "direct" && selected.Mode != "direct" || path == "proxy" && selected.Mode != "http" {
			t.Fatal("incorrect route, credential leak or response", r, selected)
		}
	}
	if requests.Load() != 2 || tunnels.Load() != 1 || leaked.Load() {
		t.Fatal("unexpected service calls, redirects, or credential leak")
	}
}
