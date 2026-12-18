package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestAgentCancelAtWriteConfirmation(t *testing.T) {
	j := agentFixture(t, "agent")
	q := &agentJobs{jobs: map[string]*agentJob{"task": j}}
	stop := make(chan map[string]any, 1)
	go func() { stop <- j.invoke(context.Background(), "switch_theme", map[string]any{"theme": "dark"}) }()
	var call *agentCall
	for range 100 {
		call = q.poll("task").Call
		if call != nil {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if call == nil || !q.cancel("task").OK {
		t.Fatal("no pending call")
	}
	if q.poll("task").Call != nil || q.reply("task", call.ID, map[string]any{"ok": true, "approved": true}).OK {
		t.Fatal("stale confirmation accepted")
	}
	select {
	case result := <-stop:
		if result["ok"] != false {
			t.Fatal("cancelled mutation reported successful")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("cancel failed to stop pending action")
	}
	if j.invoke(j.ctx, "get_setting", map[string]any{"id": "theme"})["ok"] != false {
		t.Fatal("operation proceeded after cancel")
	}
}

func TestAgentProviderFailureClosed(t *testing.T) {
	for _, name := range []string{"unsupported", "network", "untrusted-tool", "sensitive", "budget", "nonstream"} {
		t.Run(name, func(t *testing.T) {
			j := agentFixture(t, "ask")
			var requests atomic.Int32
			provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				requests.Add(1)
				raw, _ := io.ReadAll(r.Body)
				if strings.Contains(string(raw), "forbidden-host-path") || strings.Contains(string(raw), "shell") || strings.Contains(string(raw), j.in.Key) {
					t.Error("provider saw unrelated data")
				}
				switch name {
				case "unsupported":
					w.WriteHeader(422)
					_, _ = io.WriteString(w, j.in.Key)
				case "untrusted-tool":
					_, _ = io.WriteString(w, `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"yanji_switch_theme","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}`)
				case "budget":
					_, _ = io.WriteString(w, `data: {"choices":[{"delta":{"content":"not allowed"},"finish_reason":"stop"}],"usage":{"completion_tokens":99999}}`)
				case "nonstream":
					_, _ = io.WriteString(w, `{"choices":[{"message":{"content":"cannot stream"}}]}`)
				default:
					t.Error("provider should not be called")
				}
			}))
			defer provider.Close()
			j.in.Endpoint = provider.URL + "/v1/chat/completions"
			if name == "network" {
				provider.Close()
			}
			g := &agentGateway{job: j, addr: "127.0.0.1:29401", modelToken: "provider-only-token", mcpToken: "mcp-only-token"}
			content := "test"
			if name == "sensitive" {
				content = "redact " + j.in.Key
			}
			body, _ := json.Marshal(map[string]any{"model": "yanji-model", "stream": true, "messages": []any{
				map[string]any{"role": "system", "content": "forbidden-host-path"}, map[string]any{"role": "user", "content": content}},
				"tools": []any{map[string]any{"type": "function", "function": map[string]string{"name": "shell"}}, map[string]any{"type": "function", "function": map[string]string{"name": "yanji_get_setting"}}}})
			for range 2 {
				req := httptest.NewRequest("POST", "http://"+g.addr+"/v1/chat/completions", strings.NewReader(string(body)))
				req.Header.Set("Authorization", "Bearer "+g.modelToken)
				req.Header.Set("Content-Type", "application/json")
				reply := httptest.NewRecorder()
				g.ServeHTTP(reply, req)
				if reply.Code != 400 || j.modelError == "" || strings.Contains(reply.Body.String(), j.in.Key) {
					t.Fatalf("unsafe failure: %d", reply.Code)
				}
			}
			if requests.Load() > 1 {
				t.Fatal("replayed model request")
			}
		})
	}
}
func TestAgentNoPlaintextInChat(t *testing.T) {
	const secret = "for-testing-not-an-api-key"
	var seen atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen.Add(1)
		if strings.HasSuffix(r.URL.Path, "/models") {
			_ = json.NewEncoder(w).Encode(map[string]any{"data": []any{map[string]string{"id": secret}}})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": "returned: " + secret}}}})
	}))
	defer provider.Close()
	in := aiRequest{Action: "chat", Endpoint: provider.URL, Key: secret, Model: "test", Messages: []aiMessage{{Role: "user", Content: "do not send " + secret}}}
	if res := runAI(in); res.OK || seen.Load() != 0 || strings.Contains(res.Error, secret) {
		t.Fatal("credential paste was sent")
	}
	in.Messages[0].Content = "ordinary message"
	if res := runAI(in); res.OK || res.Text != "" || strings.Contains(res.Error, secret) {
		t.Fatal("credential echo was returned")
	}
	in.Action = "models"
	if res := runAI(in); res.OK || len(res.Models) != 0 || strings.Contains(res.Error, secret) {
		t.Fatal("credential in model list was returned")
	}
}
