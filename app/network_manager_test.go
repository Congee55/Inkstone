package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"runtime"
	"strings"
	"testing"
)

func networkTestURL(t *testing.T, s string) *url.URL {
	t.Helper()
	u, err := url.Parse(s)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func networkTestProfile(t *testing.T, n *NetworkManager, c ProxyConfig) {
	t.Helper()
	if err := n.Apply(c); err != nil {
		t.Fatal(err)
	}
}

func TestNetworkRoutesAndSnapshots(t *testing.T) {
	ctx := context.Background()
	n := NewNetworkManager()
	cfg := ProxyConfig{Mode: "http", Host: "[::1]", Port: 7890, Username: "test", Password: "not-a-real-pass:/@",
		Bypass:   []string{"10.2.3.4/8", "<local>", "*.private.example", ".private.example", "nas.lan", "[fded::1]"},
		Policies: map[string]string{"ai": "direct", "webdav": "proxy", "s3": "global"}}
	networkTestProfile(t, n, cfg)
	cfg.Policies["ai"] = "proxy"
	cfg.Bypass[0] = "outside.example"
	copied := n.Snapshot()
	if copied.Timeout != 15 || copied.Host != "::1" || len(copied.Bypass) != 5 || copied.Bypass[0] != "10.0.0.0/8" {
		t.Fatal("snapshot not normalized")
	}
	copied.Policies["ai"] = "global"
	copied.Bypass[0] = "another.example"
	for _, tc := range []struct{ module, host, mode, reason string }{
		{"ai", "outside.example", "direct", "policy"},
		{"webdav", "127.91.0.1", "direct", "local"},
		{"webdav", "[::ffff:127.0.0.1]", "direct", "local"},
		{"agent", "[::1]", "direct", "local"},
		{"webview", "portal.localhost.", "direct", "local"},
		{"webview", "LOCALHOST", "direct", "local"},
		{"github", "192.168.1.2", "http", "manual"},
		{"webdav", "10.4.5.6", "direct", "bypass"},
		{"s3", "nas.lan", "direct", "bypass"},
		{"webdav", "[fded::1]", "direct", "bypass"},
		{"git", "intranet", "direct", "bypass"},
		{"webdav", "private.example", "direct", "bypass"},
		{"s3", "nested.private.example.", "direct", "bypass"},
		{"gitee", "notprivate.example", "http", "manual"},
		{"r2", "outside.example", "http", "manual"},
		{"update", "another.example", "http", "manual"},
		{"web", "outside.example", "http", "manual"},
	} {
		r, e := n.Route(ctx, tc.module, networkTestURL(t, "https://"+tc.host+"/"))
		if e != nil || r.Mode != tc.mode || r.Reason != tc.reason {
			t.Fatalf("%s / %s: %v %v", tc.module, tc.host, r, e)
		}
		if r.URL != nil {
			if r.URL.Host != "[::1]:7890" || r.URL.User.Username() != "test" {
				t.Fatal("wrong proxy endpoint")
			}
			for _, v := range []any{copied, r} {
				b, _ := json.Marshal(v)
				if strings.Contains(string(b)+fmt.Sprintf("%#v %+v", v, v), "not-a-real-pass") {
					t.Fatal("secret serialized")
				}
			}
		}
	}
	cfg = ProxyConfig{Mode: "direct", ProxyType: "socks5", Host: "127.0.0.1", Port: 1080,
		Policies: map[string]string{"ai": "proxy"}, Bypass: []string{"<lan>"}}
	networkTestProfile(t, n, cfg)
	for _, tc := range []struct{ module, host, want string }{
		{"ai", "service.example", "socks5"}, {"agent", "service.example", "direct"},
		{"ai", "[fd00::4]", "direct"}, {"ai", "192.168.0.33", "direct"}, {"ai", "169.254.1.4", "direct"},
	} {
		got, e := n.Route(ctx, tc.module, networkTestURL(t, "https://"+tc.host))
		if e != nil || got.Mode != tc.want {
			t.Fatalf("unexpected route %s %s: %v (%v)", tc.module, tc.host, got, e)
		}
	}
	for _, s := range []string{"file:///tmp/test", "https://user:secret@service.example", "http://x:65536", "http://x:0"} {
		if _, e := n.Route(ctx, "ai", networkTestURL(t, s)); e == nil || strings.Contains(e.Error(), "secret") {
			t.Errorf("invalid target not safely rejected")
		}
	}
	u := networkTestURL(t, "https://service.example")
	if _, e := n.Route(ctx, "unknown", u); e == nil {
		t.Error("unknown module allowed")
	}
	stopped, cancel := context.WithCancel(ctx)
	cancel()
	if _, e := n.Route(stopped, "ai", u); !errors.Is(e, context.Canceled) {
		t.Error("cancel ignored")
	}
	n.Block()
	if _, e := n.Route(ctx, "ai", u); e == nil {
		t.Error("unreadable settings silently went direct")
	}
	if r, e := n.Route(ctx, "agent", networkTestURL(t, "http://127.0.0.1:29999")); e != nil || r.Mode != "direct" {
		t.Error("loopback unavailable")
	}
	networkTestProfile(t, n, cfg)
	if r, e := n.Route(ctx, "ai", u); e != nil || r.Mode != "socks5" {
		t.Error("valid profile did not recover")
	}
}

func TestNetworkInvalidProfileAtomic(t *testing.T) {
	n := NewNetworkManager()
	networkTestProfile(t, n, ProxyConfig{Mode: "http", Host: "127.0.0.1", Port: 7890})
	before := n.current()
	for _, bad := range []ProxyConfig{
		{Mode: "unknown"}, {Mode: "http", Host: "bad host", Port: 2}, {Mode: "http", Host: "x", Port: 65536},
		{Mode: "http", Host: "http://user:secret@proxy.invalid", Port: 2}, {Mode: "http", Host: "example.org"},
		{Mode: "socks5", Host: "proxy", Port: 1080, Username: "u"},
		{Password: "secret"}, {Username: "a:b"}, {Username: "a", Password: "\r\n"},
		{Username: strings.Repeat("x", 256)}, {Timeout: -1}, {Timeout: 121},
		{Policies: map[string]string{"agent": "proxy"}}, {Policies: map[string]string{"wrong": "global"}},
		{Policies: map[string]string{"ai": "anything"}}, {Bypass: []string{"*"}}, {Bypass: []string{"0.0.0.0/0"}},
		{Bypass: []string{"*.127.0.0.1"}}, {Bypass: []string{"test.invalid:80"}}, {Bypass: []string{"10.0.0.0/33"}},
	} {
		err := n.Apply(bad)
		if err == nil || n.current() != before || strings.Contains(err.Error(), "secret") {
			t.Fatalf("invalid input accepted or leaked: %v", bad)
		}
	}
}

func TestNetworkWindowsStaticPolicy(t *testing.T) {
	// The parser and routing are exercised cross-platform, not a claim of
	// Windows or PAC execution on this host.
	for _, tc := range []struct {
		name      string
		info      windowsProxyInfo
		host      string
		force     bool
		mode, why string
	}{
		{"no proxy", windowsProxyInfo{}, "cloud.example", false, "direct", "system_direct"},
		{"forced no proxy", windowsProxyInfo{}, "cloud.example", true, "", ""},
		{"pac wins", windowsProxyInfo{static: "localhost:8080", pac: true}, "cloud.example", false, "", ""},
		{"wpad only", windowsProxyInfo{autoDetect: true}, "cloud.example", false, "", ""},
		{"static and detection", windowsProxyInfo{static: "127.0.0.1:7890", autoDetect: true}, "cloud.example", false, "http", "system_static_no_wpad"},
		{"per scheme", windowsProxyInfo{static: "http=wrong:2;https=127.0.0.1:7890;ftp=other:6"}, "cloud.example", true, "http", "system"},
		{"socks5 explicit", windowsProxyInfo{static: "socks5://127.0.0.1:7890"}, "cloud.example", true, "socks5", "system"},
		{"ambiguous socks", windowsProxyInfo{static: "socks=127.0.0.1:7890"}, "cloud.example", true, "", ""},
		{"missing https", windowsProxyInfo{static: "http=127.0.0.1:7890"}, "cloud.example", false, "", ""},
		{"chain", windowsProxyInfo{static: "127.0.0.1:7890;127.0.0.1:8080"}, "cloud.example", false, "", ""},
		{"conflict", windowsProxyInfo{static: "https=127.0.0.1:7890;https=evil:80"}, "cloud.example", false, "", ""},
		{"credentials", windowsProxyInfo{static: "http://foo:secret@127.0.0.1:7890"}, "cloud.example", false, "", ""},
		{"suffix rule", windowsProxyInfo{static: "127.0.0.1:7890", bypass: "*.example;<local>"}, "cloud.example", false, "direct", "system_bypass"},
		{"single label", windowsProxyInfo{static: "127.0.0.1:7890", bypass: "<local>"}, "intranet", false, "direct", "system_bypass"},
		{"ip rule", windowsProxyInfo{static: "127.0.0.1:7890", bypass: "10.*;192.168.*"}, "192.168.1.9", false, "direct", "system_bypass"},
		{"port specific", windowsProxyInfo{static: "127.0.0.1:7890", bypass: "*.example:80"}, "cloud.example", false, "http", "system"},
		{"proxy bypass conflict", windowsProxyInfo{static: "127.0.0.1:7890", bypass: "10.*"}, "10.1.2.3", true, "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			n := NewNetworkManager()
			c := ProxyConfig{Mode: "system"}
			if tc.force {
				c.Policies = map[string]string{"webdav": "proxy"}
			}
			networkTestProfile(t, n, c)
			n.current().readSystem = func() (windowsProxyInfo, error) { return tc.info, nil }
			u := networkTestURL(t, "https://"+tc.host+"/a/signed/path?access_token=secret")
			r, e := n.Route(context.Background(), "webdav", u)
			if tc.mode == "" {
				if e == nil || strings.Contains(networkUserError(e), "secret") {
					t.Fatal("unsafe fallback or unredacted error")
				}
				return
			}
			if e != nil || r.Mode != tc.mode || r.Reason != tc.why {
				t.Fatalf("route %v, err %v", r, e)
			}
			if r.URL != nil && (r.URL.Host != "127.0.0.1:7890" || r.URL.User != nil || r.URL.RawQuery != "") {
				t.Fatal("invalid endpoint or credentials")
			}
		})
	}
	if runtime.GOOS != "windows" {
		n := NewNetworkManager()
		networkTestProfile(t, n, ProxyConfig{Mode: "system"})
		if _, e := n.Route(context.Background(), "ai", networkTestURL(t, "https://example.invalid")); e == nil {
			t.Fatal("non-Windows silently went direct")
		}
	}
}

type networkTestReadCloser struct{ closed bool }

func (c *networkTestReadCloser) Read([]byte) (int, error) {
	return 0, errors.New("must not read rejected body")
}
func (c *networkTestReadCloser) Close() error { c.closed = true; return nil }

func TestNetworkRejectedFileCloses(t *testing.T) {
	n := NewNetworkManager()
	n.Block()
	body := &networkTestReadCloser{}
	req, err := http.NewRequest("PUT", "https://example.invalid/a", body)
	if err != nil {
		t.Fatal(err)
	}
	_, err = n.Client("webdav", nil).Do(req)
	var pe *ProxyError
	if !errors.As(err, &pe) || !pe.Permanent || !body.closed {
		t.Fatal("transport left a blocked upload open")
	}
}
