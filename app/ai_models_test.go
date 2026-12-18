package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestAIListAndProbe(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer local-key" {
			t.Error("missing credentials")
		}
		switch r.URL.Path {
		case "/v1/models", "/openai/v1/models":
			if r.Method != "GET" || r.ContentLength > 0 {
				t.Error("listing included a body")
			}
			w.Write([]byte(`{"data":[{"id":"first"},{"id":"second"},{"id":"first"},{"id":" "},{"id":"bad\r\nheader"}]}`))
		case "/v1/chat/completions":
			var req aiRequest
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Model != "first" || r.Method != "POST" || len(req.Messages) != 1 || req.Messages[0].Content != "Reply only with OK." {
				t.Errorf("wrong test: %+v", req)
			}
			w.Write([]byte(`{"choices":[{"message":{"content":"OK"}}]}`))
		default:
			t.Errorf("path %s", r.URL.Path)
		}
	}))
	defer srv.Close()
	in := aiRequest{Action: "models", Key: "local-key", Messages: []aiMessage{{Role: "user", Content: "PRIVATE NOTE"}}}
	for _, suffix := range []string{"", "/v1/", "/v1/models", "/v1/chat/completions/", "/openai/v1"} {
		in.Endpoint = srv.URL + suffix
		got := runAI(in)
		if !got.OK || !reflect.DeepEqual(got.Models, []string{"first", "second"}) {
			t.Errorf("list %s: %+v", suffix, got)
		}
	}
	in.Action = "test"
	in.Endpoint = srv.URL + "/v1/models"
	in.Model = "first"
	if res := runAI(in); !res.OK || res.Text != "" {
		t.Fatalf("probe: %+v", res)
	}
}

func TestAIListDiagnostics(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		w.Write([]byte("oops: confidential"))
	}))
	defer srv.Close()
	for _, action := range []string{"models", "test"} {
		res := runAI(aiRequest{Action: action, Endpoint: srv.URL, Key: "confidential", Model: "test"})
		if res.OK || !strings.Contains(res.Error, "401") || strings.Contains(res.Error, "confidential") {
			t.Errorf("unsafe or unclear error: %+v", res)
		}
	}
	if res := runAI(aiRequest{Action: "delete", Endpoint: srv.URL}); res.OK || !strings.Contains(res.Error, "不支持") {
		t.Error(res)
	}
	for _, raw := range []string{`{"data":[]}`, `{"model":"bad"}`, `<html>`} {
		if res := parseAIModels([]byte(raw)); res.OK {
			t.Errorf("invalid list %q", raw)
		}
	}
}

func TestAIJobBridge(t *testing.T) {
	entered := make(chan struct{}, 2)
	gate := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		entered <- struct{}{}
		select {
		case <-gate:
			w.Write([]byte(`{"data":[{"id":"ready"}]}`))
		case <-r.Context().Done():
		}
	}))
	defer srv.Close()
	defer func() {
		select {
		case <-gate:
		default:
			close(gate)
		}
	}()
	q := &aiJobs{}
	in := aiRequest{Endpoint: srv.URL, Action: "models"}
	a := q.start(in)
	if a.Pending == "" {
		t.Fatal(a)
	}
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("job failed to start")
	}
	if q.poll(a.Pending).Pending != a.Pending || !q.cancel(a.Pending) || q.cancel(a.Pending) || q.poll(a.Pending).Pending != "" {
		t.Fatal("cancel/poll mismatch")
	}
	b := q.start(in)
	close(gate)
	for attempt := 0; attempt < 100; attempt++ {
		res := q.poll(b.Pending)
		if res.Pending == "" {
			if !res.OK || len(res.Models) != 1 || res.Models[0] != "ready" || q.poll(b.Pending).OK {
				t.Errorf("unexpected result: %+v", res)
			}
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatal("job did not finish")
}

func TestAIServiceEndpoints(t *testing.T) {
	for raw, want := range map[string]string{
		"https://api.deepseek.com":             "/chat/completions",
		"https://api.deepseek.com/":            "/chat/completions",
		"https://api.deepseek.com/v1":          "/v1/chat/completions",
		"https://api.deepseek.com/models":      "/chat/completions",
		"https://api.openai.com":               "/v1/chat/completions",
		"http://localhost:11434":               "/v1/chat/completions",
		"https://api.deepseek.com.example.com": "/v1/chat/completions",
	} {
		u, err := aiURL(raw)
		if err != nil || u.Path != want {
			t.Errorf("%s => %v, %v", raw, u, err)
		}
	}
}
