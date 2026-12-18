package main

import (
	"context"
	"io"
	"net/http"
	"net/netip"
	"strings"
	"testing"
)

type aiWebMock func(*http.Request) (*http.Response, error)

func (f aiWebMock) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestAIWebRejectsUnsafeAddresses(t *testing.T) {
	for _, raw := range []string{
		"http://example.org", "https://root:pw@example.org", "https://example.org?secret=1", "https://example.org#fragment", "https://a.local", "https://127.0.0.1", "https://foo", "https://[::1]", "https://example.org:8443", "https://example.org\\@foo.org",
	} {
		if _, e := aiWebURL(raw); e == nil {
			t.Errorf("accepted %q", raw)
		}
	}
	for _, raw := range []string{"https://example.org/article", "https://example.org:443/article", "https://EXAMPLE.org/中文"} {
		if _, e := aiWebURL(raw); e != nil {
			t.Errorf("rejected %q: %v", raw, e)
		}
	}
	for _, a := range []string{"127.1.0.1", "10.0.4.1", "169.254.169.254", "100.92.20.5", "192.0.2.1", "198.18.1.1", "ff00::1", "::ffff:127.0.0.1", "64:ff9b::127.0.0.1", "fd00:ec2::254", "2002:7f00:1::", "2001:db8::1"} {
		if aiWebPublicIP(netip.MustParseAddr(a)) {
			t.Errorf("address allowed: %s", a)
		}
	}
	for _, a := range []string{"1.1.1.1", "93.184.216.34", "2606:4700:4700::1111"} {
		if !aiWebPublicIP(netip.MustParseAddr(a)) {
			t.Errorf("public address blocked: %s", a)
		}
	}
}
func TestAIWebReadOnly(t *testing.T) {
	for _, tc := range []struct {
		code                int
		kind, content, want string
	}{
		{200, "text/html; charset=utf-8", "<p>public text</p>", "ready"}, {200, "text/plain", "plain", "ready"}, {302, "text/html", "redirect", "error"},
		{200, "text/html; charset=gbk", "body", "error"}, {200, "application/pdf", "body", "error"}, {200, "text/plain", strings.Repeat("A", maxAIWebBytes+1), "error"},
		{401, "text/html", "private response or token string", "error"},
	} {
		called := 0
		client := &http.Client{Transport: aiWebMock(func(r *http.Request) (*http.Response, error) {
			called++
			if r.URL.Host != "example.org" || r.URL.Path != "/article" || r.Method != "GET" || r.Body != nil || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
				t.Errorf("unexpected request: %v", r)
			}
			headers := http.Header{"Content-Type": {tc.kind}}
			if tc.code == 302 {
				headers.Set("Location", "https://elsewhere.org")
			}
			return &http.Response{StatusCode: tc.code, Header: headers, Body: io.NopCloser(strings.NewReader(tc.content))}, nil
		}), CheckRedirect: aiWebClient().CheckRedirect}
		got := readAIWeb(context.Background(), client, "https://example.org/article")
		if called != 1 || got.State != tc.want || strings.Contains(got.Error, "token string") {
			t.Errorf("unexpected result: %d %s %s", called, got.State, got.Error)
		}
	}
}
