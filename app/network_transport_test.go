package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// All fixtures are loopback-only. No requests touch the user's proxy,
// operating-system configuration, credentials, DNS, or an external service.
func TestNetworkForwardProxyHotPoolAndRedaction(t *testing.T) {
	const secret = "demo#/:@not-real"
	const target = "http://origin.invalid/resource"
	var direct, proxied, env, connections atomic.Int32
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		direct.Add(1)
		if len(r.Header.Values("Proxy-Authorization")) != 0 {
			t.Error("proxy credential sent to origin")
		}
		_, _ = io.WriteString(w, "direct")
	}))
	defer origin.Close()
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		proxied.Add(1)
		if r.URL.String() != target || len(r.Header.Values("Proxy-Authorization")) != 1 ||
			r.Header.Get("Proxy-Authorization") != "Basic "+base64.StdEncoding.EncodeToString([]byte("test:"+secret)) {
			w.WriteHeader(407)
			_, _ = io.WriteString(w, secret)
			return
		}
		_, _ = io.WriteString(w, "http")
	}))
	defer proxy.Close()
	n := NewNetworkManager()
	tr := &http.Transport{
		Proxy: func(*http.Request) (*url.URL, error) { env.Add(1); return nil, errors.New("must ignore ambient proxy") },
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			connections.Add(1)
			switch addr {
			case "origin.invalid:80":
				addr = origin.Listener.Addr().String()
			case proxy.Listener.Addr().String():
			default:
				return nil, errors.New("not an isolated destination")
			}
			return (&net.Dialer{}).DialContext(ctx, network, addr)
		},
	}
	client := n.Client("ai", &http.Client{Transport: tr, Timeout: 3 * time.Second})
	defer client.CloseIdleConnections()
	one := func(want string) {
		t.Helper()
		var route ProxyRoute
		ctx := withNetworkRoute(t.Context(), func(r ProxyRoute) { route = r })
		req, _ := http.NewRequestWithContext(ctx, "GET", target, nil)
		req.Header["prOxy-authorization"] = []string{"malicious"}
		req.Header["Proxy-Authorization"] = []string{"", "later"}
		resp, err := client.Do(req)
		if route.URL != nil {
			t.Fatal("diagnostic callback exposed credentials")
		}
		if want == "reject" {
			var pe *ProxyError
			if !errors.As(err, &pe) || pe.Status != 407 || !pe.Permanent || strings.Contains(networkUserError(err), secret) {
				t.Fatalf("auth failure: %v", err)
			}
			return
		}
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil || string(b) != want || route.Mode != want || len(req.Header["Proxy-Authorization"]) != 2 || req.Header["prOxy-authorization"][0] != "malicious" {
			t.Fatalf("wrong response, route or input mutation: %q %v", string(b), route)
		}
	}
	one("direct")
	one("direct")
	cfg := ProxyConfig{Mode: "http", Host: "127.0.0.1", Port: proxy.Listener.Addr().(*net.TCPAddr).Port, Username: "test", Password: secret}
	networkTestProfile(t, n, cfg)
	one("http")
	one("http")
	if connections.Load() != 2 {
		t.Fatal("connections not reused")
	}
	cfg.Password = "wrong"
	networkTestProfile(t, n, cfg)
	one("reject")
	networkTestProfile(t, n, ProxyConfig{})
	one("direct")
	if env.Load() != 0 || direct.Load() != 3 || proxied.Load() != 3 || connections.Load() != 4 {
		t.Fatalf("unexpected fallback or stale pool: direct=%d proxy=%d connections=%d", direct.Load(), proxied.Load(), connections.Load())
	}
}

func networkTestListener(t *testing.T, kind string, serve func(net.Conn)) ProxyConfig {
	t.Helper()
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			wg.Add(1)
			go func() { defer wg.Done(); defer c.Close(); c.SetDeadline(time.Now().Add(5 * time.Second)); serve(c) }()
		}
	}()
	t.Cleanup(func() { ln.Close(); wg.Wait() })
	return ProxyConfig{Mode: kind, Host: "127.0.0.1", Port: ln.Addr().(*net.TCPAddr).Port, Timeout: 1}
}

func TestNetworkPortVersusRealCONNECT(t *testing.T) {
	n := NewNetworkManager()
	target := networkTestURL(t, "https://example.invalid/path?access_token=hidden-test")
	var accepted, handshakes atomic.Int32
	cfg := networkTestListener(t, "http", func(c net.Conn) {
		accepted.Add(1)
		req, err := http.ReadRequest(bufio.NewReader(c))
		if errors.Is(err, io.EOF) {
			return
		} // raw port probe only
		if err != nil || req.Method != "CONNECT" || req.RequestURI != "example.invalid:443" || req.Header.Get("Authorization") != "" || req.Header.Get("Proxy-Authorization") != "" {
			t.Error("invalid CONNECT or target data disclosed")
			return
		}
		switch handshakes.Add(1) {
		case 1:
			io.WriteString(c, "HTTP/1.1 200 Established\r\n\r\n")
		case 2:
			io.WriteString(c, "HTTP/1.1 407 hidden-test\r\n\r\n")
		default:
			io.WriteString(c, "hidden-test\r\n\r\n")
		}
	})
	networkTestProfile(t, n, cfg)
	if r, e := n.ProxyPortProbe(t.Context(), "github", target); e != nil || r.Mode != "http" {
		t.Errorf("TCP probe: %v", e)
	}
	if _, stage, e := n.ProxyProbe(t.Context(), "github", target); e != nil || stage != "proxy_handshake" {
		t.Errorf("CONNECT probe: %s %v", stage, e)
	}
	if _, stage, e := n.ProxyProbe(t.Context(), "github", target); e == nil || stage != "proxy_auth" || strings.Contains(e.Error(), "hidden-test") {
		t.Errorf("407 not isolated: %s %v", stage, e)
	}
	if _, _, e := n.ProxyProbe(t.Context(), "github", target); e == nil || strings.Contains(e.Error(), "hidden-test") {
		t.Errorf("malformed proxy accepted or echoed: %v", e)
	}
	if handshakes.Load() != 3 || accepted.Load() != 4 {
		t.Error("TCP and handshake probes conflated")
	}
	networkTestProfile(t, n, ProxyConfig{})
	if _, _, e := n.ProxyProbe(t.Context(), "github", target); e == nil {
		t.Error("direct mode masqueraded as proxy success")
	}
}

func TestNetworkSOCKS5Protocol(t *testing.T) {
	for _, tc := range []struct {
		name, host string
		address    []byte
		downgrade  bool
	}{
		{"domain", "test.invalid", append([]byte{3, 12}, []byte("test.invalid")...), false},
		{"IPv4", "192.0.2.7", []byte{1, 192, 0, 2, 7}, false},
		{"IPv6", "[2001:db8::9]", append([]byte{4}, net.ParseIP("2001:db8::9")...), false},
		{"downgrade", "test.invalid", nil, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			n := NewNetworkManager()
			cfg := networkTestListener(t, "socks5", func(c net.Conn) {
				var hello [3]byte
				expected := byte(0)
				if tc.downgrade {
					expected = 2
				}
				if _, e := io.ReadFull(c, hello[:]); e != nil || hello != [3]byte{5, 1, expected} {
					t.Error("unexpected method offer")
					return
				}
				_, _ = c.Write([]byte{5, 0})
				if tc.downgrade {
					return
				}
				want := append([]byte{5, 1, 0}, tc.address...)
				want = append(want, 1, 187)
				b := make([]byte, len(want))
				if _, e := io.ReadFull(c, b); e != nil || !bytes.Equal(b, want) {
					t.Errorf("wrong CONNECT authority: %x", b)
					return
				}
				_, _ = c.Write([]byte{5, 0, 0, 3, 3, 'l', 'a', 'b', 1, 187})
			})
			if tc.downgrade {
				cfg.Username = "test"
				cfg.Password = "demo"
			}
			networkTestProfile(t, n, cfg)
			_, stage, e := n.ProxyProbe(t.Context(), "ai", networkTestURL(t, "https://"+tc.host+"/private"))
			if tc.downgrade {
				if e == nil || stage != "proxy_auth" {
					t.Error("silent auth downgrade")
				}
			} else if e != nil {
				t.Fatal(e)
			}
		})
	}
}

func TestNetworkProxyDeadlineCancellationAndRefusal(t *testing.T) {
	for _, kind := range []string{"http", "socks5"} {
		t.Run(kind, func(t *testing.T) {
			n := NewNetworkManager()
			started := make(chan struct{}, 2)
			closed := make(chan struct{}, 2)
			cfg := networkTestListener(t, kind, func(c net.Conn) {
				var first [1]byte
				if _, e := io.ReadFull(c, first[:]); e == nil {
					started <- struct{}{}
				}
				_, _ = io.Copy(io.Discard, c)
				closed <- struct{}{}
			})
			networkTestProfile(t, n, cfg)
			var escaped atomic.Bool
			base := &http.Transport{DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
				if addr != net.JoinHostPort("127.0.0.1", strconv.Itoa(cfg.Port)) {
					escaped.Store(true)
					return nil, errors.New("no external requests")
				}
				return (&net.Dialer{}).DialContext(ctx, network, addr)
			}}
			c := n.Client("ai", &http.Client{Transport: base, Timeout: 5 * time.Second})
			defer c.CloseIdleConnections()
			const target = "https://never.invalid/test"
			start := time.Now()
			_, e := c.Get(target)
			var pe *ProxyError
			if !errors.As(e, &pe) || !pe.Timeout() || pe.Stage != "proxy_handshake" || time.Since(start) > 4*time.Second {
				t.Fatalf("proxy deadline not enforced: %v", e)
			}
			wait := func(ch chan struct{}) {
				t.Helper()
				select {
				case <-ch:
				case <-time.After(2 * time.Second):
					t.Fatal("proxy socket did not reach expected state")
				}
			}
			wait(started)
			wait(closed)
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			req, _ := http.NewRequestWithContext(ctx, "GET", target, nil)
			done := make(chan error, 1)
			go func() { _, e := c.Do(req); done <- e }()
			wait(started)
			cancel()
			if e = <-done; !errors.Is(e, context.Canceled) {
				t.Errorf("cancellation lost: %v", e)
			}
			wait(closed)
			// A fresh, immediately closed
			// loopback TCP socket avoids any fixed or third-party port.
			bad, e := net.Listen("tcp4", "127.0.0.1:0")
			if e != nil {
				t.Fatal(e)
			}
			port := bad.Addr().(*net.TCPAddr).Port
			bad.Close()
			refused := cfg
			refused.Port = port
			networkTestProfile(t, n, refused)
			_, stage, e := n.ProxyProbe(t.Context(), "ai", networkTestURL(t, target))
			if e == nil || stage != "proxy_tcp" || escaped.Load() {
				t.Fatalf("wrong port or silent bypass: %v", e)
			}
		})
	}
}

func TestNetworkConcurrentApplyAndLocalModel(t *testing.T) {
	n := NewNetworkManager()
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(204) }))
	defer origin.Close()
	client := n.Client("ai", &http.Client{Timeout: 4 * time.Second})
	defer client.CloseIdleConnections()
	var wg sync.WaitGroup
	for id := 0; id < 4; id++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 18; i++ {
				if id == 0 {
					if i%2 == 0 {
						n.Block()
					} else if err := n.Apply(ProxyConfig{Mode: "http", Host: "127.0.0.1", Port: 1}); err != nil {
						t.Error(err)
					}
					continue
				}
				resp, e := client.Get(origin.URL)
				if e != nil {
					t.Error(e)
					return
				}
				resp.Body.Close()
				if resp.StatusCode != 204 {
					t.Error("local request not delivered")
				}
			}
		}()
	}
	wg.Wait()
}
