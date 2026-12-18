package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestOpenCodePrivateProxyEnvironment(t *testing.T) {
	j := agentFixture(t, "ask")
	g, err := j.openGateway()
	if err != nil {
		t.Fatal(err)
	}
	defer g.close()
	for _, k := range []string{"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"} {
		t.Setenv(k, "must-not-inherit")
	}
	env := map[string]string{}
	for _, kv := range g.engineEnvironment(t.TempDir(), "test-nonce") {
		key, value, _ := strings.Cut(kv, "=")
		if strings.Contains(value, "must-not-inherit") || strings.Contains(value, j.in.Key) {
			t.Fatal("inherited external credentials")
		}
		env[key] = value
	}
	if env["HTTP_PROXY"] != "http://"+g.addr || env["HTTPS_PROXY"] != env["HTTP_PROXY"] || !strings.Contains(env["NO_PROXY"], "127.0.0.1,localhost,::1") {
		t.Fatal("missing private child environment")
	}
	u, _ := url.Parse(env["HTTP_PROXY"])
	c := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(u)}, Timeout: 3 * time.Second}
	defer c.CloseIdleConnections()
	// Even a valid token cannot turn the listener into a general proxy:
	// reject absolute-form loopback POST, and reject CONNECT independently.
	r, _ := http.NewRequest("POST", "http://"+g.addr+"/mcp", strings.NewReader("{}"))
	r.Header.Set("Authorization", "Bearer "+g.mcpToken)
	r.Header.Set("Content-Type", "application/json")
	res, err := c.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 403 {
		t.Fatalf("accepted forward request: %d", res.StatusCode)
	}
	if res, err := c.Get("https://forbidden.invalid"); err == nil {
		res.Body.Close()
		t.Fatal("child gateway opened a tunnel")
	}
}

func TestOpenCodeInstallProxyAndRedirectIsolation(t *testing.T) {
	var calls atomic.Int32
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != "CONNECT" || r.Host != "github.com:443" || r.Header.Get("Authorization") != "" || r.Header.Get("Referer") != "" {
			t.Error("unexpected installation tunnel")
		}
		w.WriteHeader(407)
	}))
	defer proxy.Close()
	u, _ := url.Parse(proxy.URL)
	port, _ := strconv.Atoi(u.Port())
	n := NewNetworkManager()
	if e := n.Apply(ProxyConfig{Mode: "direct", Host: u.Hostname(), Port: port, Timeout: 2, Policies: map[string]string{"agent": "proxy", "github": "direct"}}); e != nil {
		t.Fatal(e)
	}
	c := agentDownloadClient(n)
	defer c.CloseIdleConnections()
	// The test cannot access any non-loopback server even on a regression.
	c.Transport.(*networkTransport).base.(*http.Transport).DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		if addr != u.Host {
			t.Error("attempted direct download")
			return nil, errors.New("unexpected external dial")
		}
		return (&net.Dialer{}).DialContext(ctx, network, addr)
	}
	res, err := c.Get("https://github.com/anomalyco/opencode/releases/download/v" + agentPin + "/opencode-windows-x64.zip")
	if res != nil {
		res.Body.Close()
	}
	if err == nil || calls.Load() != 1 || !strings.Contains(publicNetworkError(err, "failed"), "407") {
		t.Fatal("agent download did not exclusively use agent proxy", calls.Load())
	}
	for _, raw := range []string{"http://github.com/", "https://github.com:/", "https://github.com:443/", "https://github.com.invalid/", "https://user@github.com/", "https://127.0.0.1/"} {
		// net/http parses Location with URL.Parse, not NewRequest,
		// which would silently remove an empty port before this check.
		dest, parseErr := url.Parse(raw)
		if parseErr != nil {
			t.Fatal(parseErr)
		}
		r := &http.Request{URL: dest, Method: http.MethodGet}
		if c.CheckRedirect(r, nil) == nil {
			t.Error("unsafe redirect accepted", raw)
		}
	}
	r, _ := http.NewRequest("GET", "https://release-assets.githubusercontent.com/a?signature=fixture", nil)
	for _, k := range []string{"Authorization", "Proxy-Authorization", "Cookie", "Referer"} {
		r.Header.Set(k, "credential marker")
	}
	if err := c.CheckRedirect(r, nil); err != nil || len(r.Header) != 0 {
		t.Error("official redirect rejected or leaked headers")
	}
	if c.CheckRedirect(r, make([]*http.Request, 5)) == nil {
		t.Error("excessive redirects accepted")
	}
}

// Only the ephemeral test client trusts this in-memory origin. Exercise the
// actual GET, allowlisted redirect and streamed response over two authenticated
// local CONNECT tunnels. No production CA or machine certificate is changed.
func TestOpenCodeInstallRedirectThroughAgentProxy(t *testing.T) {
	pub, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	cert := &x509.Certificate{SerialNumber: big.NewInt(1), NotBefore: time.Now().Add(-time.Minute), NotAfter: time.Now().Add(time.Hour), DNSNames: []string{"github.com", "release-assets.githubusercontent.com"}, KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, err := x509.CreateCertificate(rand.Reader, cert, cert, pub, key)
	if err != nil {
		t.Fatal(err)
	}
	origin := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.TLS == nil || r.TLS.ServerName != r.Host || r.Method != "GET" || r.Header.Get("Proxy-Authorization") != "" || r.Header.Get("Referer") != "" || r.Header.Get("Authorization") != "" {
			t.Error("release request leaked auth or lost identity")
			w.WriteHeader(403)
			return
		}
		if r.Host == "github.com" {
			http.Redirect(w, r, "https://release-assets.githubusercontent.com/asset?sig=test", 302)
			return
		}
		if r.Host != "release-assets.githubusercontent.com" || r.URL.RawQuery != "sig=test" {
			t.Error("release target or signature changed")
		}
		_, _ = io.WriteString(w, "fixture-")
		w.(http.Flusher).Flush()
		_, _ = io.WriteString(w, "payload")
	}))
	origin.TLS = &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}, MinVersion: tls.VersionTLS12}
	origin.StartTLS()
	defer origin.Close()
	n, count := publicTestProxy(t, "agent", func(ctx context.Context, network, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, origin.Listener.Addr().String())
	})
	c := agentDownloadClient(n)
	defer c.CloseIdleConnections()
	tr := c.Transport.(*networkTransport).base.(*http.Transport)
	tr.TLSClientConfig.RootCAs = origin.Client().Transport.(*http.Transport).TLSClientConfig.RootCAs
	addr := net.JoinHostPort(n.Snapshot().Host, strconv.Itoa(n.Snapshot().Port))
	tr.DialContext = func(ctx context.Context, network, target string) (net.Conn, error) {
		if target != addr {
			t.Error("unexpected direct download")
			return nil, errors.New("unexpected external dial")
		}
		return (&net.Dialer{}).DialContext(ctx, network, addr)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	r, _ := http.NewRequestWithContext(ctx, "GET", "https://github.com/anomalyco/opencode/releases/download/v"+agentPin+"/opencode-windows-x64.zip", nil)
	res, err := c.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var progress int64
	data, err := io.ReadAll(&agentDownloadCounter{source: res.Body, notify: func(n int64) { progress = n }})
	if err != nil || string(data) != "fixture-payload" || progress != int64(len(data)) || count.Load() != 2 {
		t.Fatalf("redirect/download: %v, bytes=%d, tunnels=%d", err, progress, count.Load())
	}
}
