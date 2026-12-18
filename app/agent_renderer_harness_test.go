//go:build agent_fixture

package main

import (
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"testing"
	"time"
)

type agentFixtureRequest struct {
	Request agentRequest
	ID      string
	Call    string
	Result  map[string]any
}

// Spawned only by the opt-in Linux/browser integration test. This exposes the
// same native method bodies to the test client without changing the Windows app
// or relaxing renderer CSP. The fixture provider, unlike OpenCode, is scripted.
func TestAgentBrowserHarness(t *testing.T) {
	if os.Getenv("INKSTONE_AGENT_TEST_HARNESS") != "1" {
		t.Skip("opt-in browser harness")
	}
	token := os.Getenv("INKSTONE_AGENT_TEST_SECRET")
	if len(token) < 24 {
		t.Fatal("missing test-only bearer")
	}
	ln, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer ln.Close()
	q := &agentJobs{}
	defer q.close()
	var server *http.Server
	server = &http.Server{ReadHeaderTimeout: 4 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+token || r.Method != "POST" {
			http.Error(w, "not authorized", 403)
			return
		}
		var args agentFixtureRequest
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&args) != nil {
			http.Error(w, "invalid arguments", 400)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		enc := json.NewEncoder(w)
		switch r.URL.Path {
		case "/start":
			enc.Encode(q.start(args.Request))
		case "/poll":
			enc.Encode(q.poll(args.ID))
		case "/reply":
			enc.Encode(q.reply(args.ID, args.Call, args.Result))
		case "/cancel":
			enc.Encode(q.cancel(args.ID))
		case "/stop":
			enc.Encode(true)
			go func() { time.Sleep(25 * time.Millisecond); _ = server.Close() }()
		default:
			http.NotFound(w, r)
		}
	})}
	defer server.Close()
	fmt.Println("YanjiFixtureAddress http://" + ln.Addr().String())
	if e := server.Serve(ln); e != nil && e != http.ErrServerClosed {
		t.Fatal(e)
	}
}
