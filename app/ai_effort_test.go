package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAIReasoningEffort(t *testing.T) {
	payloads := make(chan map[string]any, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var data map[string]any
		if err := json.NewDecoder(r.Body).Decode(&data); err != nil {
			t.Error(err)
		}
		payloads <- data
		if data["model"] == "old-model" {
			w.WriteHeader(422)
			return
		}
		fmt.Fprint(w, `{"choices":[{"message":{"content":"OK"}}]}`)
	}))
	defer srv.Close()
	input := aiRequest{Endpoint: srv.URL, Action: "chat", Model: "test-model", Messages: []aiMessage{{Role: "user", Content: "example"}}}
	for _, effort := range []string{"", "low", "medium", "high"} {
		input.Effort = effort
		if got := runAI(input); !got.OK {
			t.Fatalf("effort %q: %s", effort, got.Error)
		}
		data := <-payloads
		v, exists := data["reasoning_effort"]
		if (effort == "" && exists) || (effort != "" && v != effort) {
			t.Errorf("effort %q: %#v", effort, data)
		}
		if _, ok := data["effort"]; ok {
			t.Error("bridge field leaked")
		}
	}
	input.Action = "test"
	if got := runAI(input); !got.OK {
		t.Fatal(got.Error)
	}
	if _, ok := (<-payloads)["reasoning_effort"]; ok {
		t.Fatal("test probe should not depend on chat effort")
	}
	input.Action = "chat"
	input.Model = "old-model"
	if got := runAI(input); got.OK || !strings.Contains(got.Error, "默认") {
		t.Fatal(got)
	}
	<-payloads
	for _, invalid := range []string{"max", "unsafe", "LOW"} {
		input.Effort = invalid
		if got := runAI(input); got.OK || len(payloads) != 0 {
			t.Fatal("invalid effort accepted")
		}
	}
}

func TestAIThinkingHostIsolation(t *testing.T) {
	for _, tc := range []struct{ host, input, effort, toggle string }{
		{"api.deepseek.com", "", "", ""},
		{"api.deepseek.com", "none", "", "disabled"},
		{"api.deepseek.com", "low", "low", "enabled"},
		{"api.deepseek.com", "max", "max", "enabled"},
		{"api.deepseek.com.invalid", "high", "high", ""},
		{"api.openai.com", "medium", "medium", ""},
	} {
		data, err := encodeAIChat(aiRequest{Model: "test-model", Effort: tc.input}, tc.host)
		if err != nil {
			t.Fatal(err)
		}
		var got struct {
			Effort   string `json:"reasoning_effort"`
			Thinking struct {
				Type string `json:"type"`
			} `json:"thinking"`
		}
		if err := json.Unmarshal(data, &got); err != nil || got.Effort != tc.effort || got.Thinking.Type != tc.toggle {
			t.Fatalf("%+v => %s", tc, data)
		}
	}
}
