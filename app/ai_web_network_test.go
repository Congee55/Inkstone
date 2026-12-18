package main

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// The CONNECT endpoint is a real loopback server. Test DNS returns a designated
// public address but only this local origin dialer can service a tunnel. No
// external DNS, real proxy, account, download or public website is contacted.
func publicTestProxy(t *testing.T, module string, origin func(context.Context, string, string) (net.Conn, error)) (*NetworkManager, *atomic.Int32) {
	t.Helper()
	count := new(atomic.Int32)
	auth := "Basic " + base64.StdEncoding.EncodeToString([]byte("reader:fixture-password"))
	p := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		expected := r.Host == "93.184.216.34:443"
		if module == "agent" {
			expected = r.Host == "github.com:443" || r.Host == "release-assets.githubusercontent.com:443"
		}
		if r.Method != http.MethodConnect || !expected || r.Header.Get("Proxy-Authorization") != auth || r.Header.Get("Authorization") != "" {
			t.Error("expected CONNECT to checked IP with only proxy authentication")
			w.WriteHeader(403)
			return
		}
		count.Add(1)
		up, err := origin(r.Context(), "tcp", "local-fixture-only")
		if err != nil {
			t.Error(err)
			w.WriteHeader(502)
			return
		}
		defer up.Close()
		down, b, err := w.(http.Hijacker).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		defer down.Close()
		_ = down.SetDeadline(time.Now().Add(8 * time.Second))
		_ = up.SetDeadline(time.Now().Add(8 * time.Second))
		_, _ = b.WriteString("HTTP/1.1 200 Connection established\r\n\r\n")
		if err = b.Flush(); err != nil {
			return
		}
		done := make(chan struct{})
		go func() { _, _ = io.Copy(up, b.Reader); _ = up.Close(); close(done) }()
		_, _ = io.Copy(down, up)
		_ = down.Close()
		<-done
	}))
	t.Cleanup(p.Close)
	u, _ := url.Parse(p.URL)
	port, _ := strconv.Atoi(u.Port())
	n := NewNetworkManager()
	if e := n.Apply(ProxyConfig{Mode: "direct", ProxyType: "http", Host: u.Hostname(), Port: port, Username: "reader", Password: "fixture-password", Timeout: 3, Policies: map[string]string{module: "proxy"}}); e != nil {
		t.Fatal(e)
	}
	return n, count
}

func publicTestClient(t *testing.T, n *NetworkManager, module string, origin *http.Client, lookup publicLookup) *http.Client {
	t.Helper()
	base := guardedPublicBase(5*time.Second, lookup)
	tr := base.Transport.(*http.Transport)
	tr.TLSClientConfig.RootCAs = origin.Transport.(*http.Transport).TLSClientConfig.RootCAs
	tr.DialContext = func(context.Context, string, string) (net.Conn, error) {
		t.Error("unexpected direct dial")
		return nil, errors.New("direct forbidden")
	}
	c := n.PublicClient(module, base, lookup.resolve)
	t.Cleanup(c.CloseIdleConnections)
	return c
}

func publicTestLookup(_ context.Context, network, host string) ([]netip.Addr, error) {
	if network != "ip" || host != "example.com" {
		return nil, errors.New("unexpected origin")
	}
	return []netip.Addr{netip.MustParseAddr("93.184.216.34")}, nil
}

func TestGuardedWebRoutedHTTPS(t *testing.T) {
	origin := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.TLS == nil || r.TLS.ServerName != "example.com" || r.Host != "example.com" || r.Header.Get("Proxy-Authorization") != "" || r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != "" {
			t.Error("origin lost host identity, TLS or credential isolation")
			w.WriteHeader(403)
			return
		}
		if r.URL.Path == "/redirect" {
			http.Redirect(w, r, "https://example.com/private", 302)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = io.WriteString(w, "公开网页测试")
	}))
	defer origin.Close()
	n, count := publicTestProxy(t, "web", func(ctx context.Context, network, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, origin.Listener.Addr().String())
	})
	c := publicTestClient(t, n, "web", origin.Client(), publicTestLookup)
	result := readAIWeb(t.Context(), c, "https://example.com/path")
	if result.State != "ready" || result.Text != "公开网页测试" || count.Load() != 1 {
		t.Fatalf("result=%+v requests=%d", result, count.Load())
	}
	result = readAIWeb(t.Context(), c, "https://example.com/redirect")
	if result.State != "error" || !strings.Contains(result.Error, "跳转") || count.Load() != 2 {
		t.Fatal("followed redirect", result)
	}
	// An already-constructed client must see the new policy immediately.
	n.Block()
	result = readAIWeb(t.Context(), c, "https://example.com/path")
	if result.State != "error" || count.Load() != 2 {
		t.Fatal("continued using stale proxy")
	}
}

func TestGuardedSignedUpdateRoutedHTTPS(t *testing.T) {
	f := fixtureRelease(t)
	n, count := publicTestProxy(t, "update", f.client.Transport.(*http.Transport).DialContext)
	c := publicTestClient(t, n, "update", f.client, publicTestLookup)
	s := f.service(t.TempDir(), "portable")
	s.client = c
	s.load()
	if e := s.configure(f.src); e != nil {
		t.Fatal(e)
	}
	if got := runRelease(t, s, false); got.State != "available" {
		t.Fatal(got)
	}
	if got := runRelease(t, s, true); got.State != "ready" || got.Received != got.Bytes || count.Load() != 3 {
		t.Fatalf("download: %+v tunnels=%d", got, count.Load())
	}
	f.set("tamper")
	if got := runRelease(t, s, false); got.State != "idle" || got.Error == "" || count.Load() != 4 {
		t.Fatal("forged update accepted", got)
	}
}

func TestGuardedWebUnsafeAnswersAndNoLeak(t *testing.T) {
	n, count := publicTestProxy(t, "web", func(context.Context, string, string) (net.Conn, error) { return nil, errors.New("unreachable") })
	for _, addresses := range [][]string{{}, {"10.0.0.1"}, {"198.18.4.88"}, {"93.184.216.34", "::1"}, {"::ffff:127.0.0.1"}, {"::ffff:93.184.216.34%zone"}, {"192.168.12.3", "2606:4700:4700::1111"}} {
		var ips []netip.Addr
		for _, ip := range addresses {
			ips = append(ips, netip.MustParseAddr(ip))
		}
		var lookup publicLookup = func(context.Context, string, string) ([]netip.Addr, error) { return ips, nil }
		for _, manager := range []*NetworkManager{n, NewNetworkManager()} {
			c := manager.PublicClient("web", guardedPublicBase(3*time.Second, lookup), lookup.resolve)
			r := readAIWeb(t.Context(), c, "https://example.com/private")
			c.CloseIdleConnections()
			if r.State != "error" || (r.Error != errNonPublicDNS.Error() && r.Error != errPublicDNS.Error()) || count.Load() != 0 {
				t.Fatalf("DNS answers: %v result: %+v", addresses, r)
			}
		}
	}
	for _, bad := range []string{"https://example.com:/", "https://example.com:0/", "https://example.com:444/"} {
		if _, err := aiWebURL(bad); err == nil {
			t.Error("accepted invalid port")
		}
	}
	secret := &url.Error{Op: "Get", URL: "https://user:secret@example.com/token?signature=secret", Err: proxyHTTPStatus(407)}
	if msg := publicNetworkError(secret, "fallback"); strings.Contains(msg, "secret") || !strings.Contains(msg, "407") {
		t.Fatal("proxy error leaked identity or lost stage")
	}
}

func TestGuardedWebCancellationFreesSlot(t *testing.T) {
	started := make(chan struct{}, 3)
	closed := make(chan struct{}, 3)
	origin := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		w.WriteHeader(200)
		w.(http.Flusher).Flush()
		started <- struct{}{}
		<-r.Context().Done()
		closed <- struct{}{}
	}))
	defer origin.Close()
	n, _ := publicTestProxy(t, "web", func(ctx context.Context, network, _ string) (net.Conn, error) {
		up, err := (&net.Dialer{}).DialContext(ctx, network, origin.Listener.Addr().String())
		return up, err
	})
	q := new(aiWebJobs)
	for i := 0; i < 3; i++ {
		c := publicTestClient(t, n, "web", origin.Client(), publicTestLookup)
		id, err := q.startWithClient("https://example.com/stream", c)
		if err != nil {
			t.Fatal(err)
		}
		select {
		case <-started:
		case <-time.After(3 * time.Second):
			t.Fatal("request not started")
		}
		if q.poll(id).State != "pending" || !q.cancel(id) || q.cancel(id) || q.poll(id).State != "error" {
			t.Fatal("canceled ticket remained usable")
		}
		select {
		case <-closed:
		case <-time.After(3 * time.Second):
			t.Fatal("cancel did not close TLS stream")
		}
	}
}
