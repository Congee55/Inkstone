package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"testing"
	"time"
)

// Test-only JSON-lines adapter used by Chromium's real UI. It mimics the
// WebView2 string rejection contract; only its final TCP/TLS hop points at an
// isolated fixture. It never changes the production bridge or request client.
func TestWeb222BrowserBridge(t *testing.T) {
	if os.Getenv("INKSTONE_WEB222_BRIDGE") != "1" {
		t.Skip("browser bridge harness")
	}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.Body == nil || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.Header.Get("Referer") != "" || r.URL.RawQuery != "" {
			http.Error(w, "unexpected request", 400)
			return
		}
		switch r.URL.Path {
		case "/redirect":
			http.Redirect(w, r, "https://www.example.com/never", http.StatusFound)
		case "/login":
			w.WriteHeader(401)
			io.WriteString(w, "PRIVATE-FIXTURE-MUST-NOT-APPEAR")
		case "/article":
			select {
			case <-r.Context().Done():
				return
			case <-time.After(500 * time.Millisecond):
			}
			w.Header().Set("Content-Type", "text/html; charset=UTF-8")
			io.WriteString(w, `<script>window.__webExecuted=true</script><img src="https://other.example.com/track"><article><p>HTTPS 回环网页 222</p><p>合成内容从真实 TLS 取回。</p></article>`)
		case "/hold":
			<-r.Context().Done()
		default:
			http.Error(w, "no fixture", 404)
		}
	}))
	defer srv.Close()
	tlsURL, _ := url.Parse(srv.URL)
	client := srv.Client()
	fixtureTransport := client.Transport
	client.CheckRedirect = aiWebClient().CheckRedirect
	client.Timeout = 5 * time.Second
	client.Transport = aiWebMock(func(req *http.Request) (*http.Response, error) {
		if req.URL.Scheme != "https" || req.URL.Host != "www.example.com" || req.URL.Fragment != "" || req.Header.Get("Accept") == "" {
			return nil, fmt.Errorf("unexpected or disallowed fixture target")
		}
		mapped := req.Clone(req.Context())
		mapped.URL.Scheme = tlsURL.Scheme
		mapped.URL.Host = tlsURL.Host
		return fixtureTransport.RoundTrip(mapped)
	})
	defer client.CloseIdleConnections()
	q := &aiWebJobs{}
	input := bufio.NewScanner(os.Stdin)
	for input.Scan() {
		var msg struct {
			ID    int
			Kind  string
			Value string
		}
		if err := json.Unmarshal(input.Bytes(), &msg); err != nil {
			t.Fatal(err)
		}
		out := map[string]any{"id": msg.ID}
		switch msg.Kind {
		case "start":
			id, err := q.startWithClient(msg.Value, client)
			if err != nil {
				out["error"] = err.Error()
			} else {
				out["value"] = id
			}
		case "poll":
			out["value"] = q.poll(msg.Value)
		case "cancel":
			out["value"] = q.cancel(msg.Value)
		default:
			t.Fatal("invalid fixture action")
		}
		b, err := json.Marshal(out)
		if err != nil {
			t.Fatal(err)
		}
		fmt.Printf("INKSTONE_WEB222 %s\n", b)
	}
	if err := input.Err(); err != nil {
		t.Fatal(err)
	}
}
