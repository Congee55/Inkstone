package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestAINativeRequest(t *testing.T) {
	for _, bad := range []string{"https://user@host/v1", "http://example.com/v1", "https://a/v1?key=abc", "file:///etc/passwd"} {
		if _, e := aiURL(bad); e == nil {
			t.Fatal("accepted", bad)
		}
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" || r.Method != "POST" || r.Header.Get("Authorization") != "Bearer mock" {
			t.Error("path/method/auth mismatch")
		}
		var d aiRequest
		if json.NewDecoder(r.Body).Decode(&d) != nil || d.Model != "mock-model" || d.Messages[0].Content != "中文测试" {
			t.Error("bad JSON")
		}
		w.Write([]byte(`{"choices":[{"message":{"content":"中文结果"}}]}`))
	}))
	defer srv.Close()
	out := runAI(aiRequest{Endpoint: srv.URL, Key: "mock", Model: "mock-model", Messages: []aiMessage{{Role: "user", Content: "中文测试"}}})
	if !out.OK || out.Text != "中文结果" {
		t.Fatalf("unexpected: %+v", out)
	}
}
func TestAINativeNoRedirect(t *testing.T) {
	second := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("followed external redirect") }))
	defer second.Close()
	first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, second.URL, 307) }))
	defer first.Close()
	out := runAI(aiRequest{Endpoint: first.URL, Model: "m", Messages: []aiMessage{{Role: "user", Content: "test"}}})
	if out.OK {
		t.Fatal("expected error")
	}
}
