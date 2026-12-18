package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAgentVision219Gateway(t *testing.T) {
	var raw bytes.Buffer
	if err := png.Encode(&raw, image.NewRGBA(image.Rect(0, 0, 3, 2))); err != nil {
		t.Fatal(err)
	}
	uri := "data:image/png;base64," + base64.StdEncoding.EncodeToString(raw.Bytes())
	for _, test := range []string{"ok", "ok text part", "missing", "duplicate", "untrusted-parts", "split echo", "provider refusal"} {
		t.Run(test, func(t *testing.T) {
			j := agentFixture(t, "ask")
			j.in.Images = []string{uri}
			j.in.Prompt = "Describe the approved image"
			seen := 0
			provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				seen++
				var wire struct {
					Messages []struct {
						Role    string
						Content json.RawMessage
					}
				}
				if json.NewDecoder(r.Body).Decode(&wire) != nil {
					t.Error("bad provider request")
					return
				}
				got := 0
				for _, m := range wire.Messages {
					if m.Role != "user" {
						continue
					}
					var parts []aiVisionPart
					if json.Unmarshal(m.Content, &parts) == nil && len(parts) > 0 {
						got++
						if len(parts) != 2 || parts[0].Text == nil || *parts[0].Text != j.in.Prompt || parts[1].ImageURL == nil || parts[1].ImageURL.URL != uri {
							t.Error("wrong image placement")
						}
					}
				}
				if got != 1 {
					t.Error("expected exactly one original prompt with real picture")
				}
				if test == "provider refusal" {
					w.WriteHeader(415)
					_, _ = w.Write([]byte(uri))
					return
				}
				answer := []string{"fixture answer"}
				if test == "split echo" {
					answer = []string{uri[:len(uri)/2], uri[len(uri)/2:]}
				}
				for i, chunk := range answer {
					finish := ""
					if i == len(answer)-1 {
						finish = "stop"
					}
					payload, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"delta": map[string]string{"content": chunk}, "finish_reason": finish}}})
					_, _ = w.Write(append(append([]byte("data: "), payload...), []byte("\n\n")...))
				}
			}))
			defer provider.Close()
			j.in.Endpoint = provider.URL + "/v1/chat/completions"
			g := &agentGateway{job: j, addr: "127.0.0.1:29401", modelToken: "model-token-visibility", mcpToken: "mcp-token-visibility"}
			messages := []map[string]any{{"role": "user", "content": j.in.Prompt}, {"role": "assistant", "content": "prior reply"}}
			switch test {
			case "ok text part":
				messages[0]["content"] = []map[string]any{{"type": "text", "text": j.in.Prompt}}
			case "missing":
				messages[0]["content"] = "other request"
			case "duplicate":
				messages = append(messages, messages[0])
			case "untrusted-parts":
				messages[0]["content"] = []map[string]any{{"type": "image_url", "image_url": map[string]string{"url": "https://untrusted.invalid"}}}
			}
			body, _ := json.Marshal(map[string]any{"model": "yanji-model", "stream": true, "messages": messages, "tools": []any{map[string]any{"type": "function", "function": map[string]string{"name": "yanji_get_setting"}}}})
			req := httptest.NewRequest("POST", "http://"+g.addr+"/v1/chat/completions", bytes.NewReader(body))
			req.Header.Set("Authorization", "Bearer "+g.modelToken)
			req.Header.Set("Content-Type", "application/json")
			reply := httptest.NewRecorder()
			g.ServeHTTP(reply, req)
			if test == "ok" || test == "ok text part" {
				if reply.Code != 200 || !strings.Contains(reply.Body.String(), "fixture answer") || seen != 1 {
					t.Fatalf("valid request failed %d %s", reply.Code, reply.Body.String())
				}
				return
			}
			if reply.Code != 400 || strings.Contains(reply.Body.String(), uri) {
				t.Fatal("unsafe failure")
			}
			if test == "missing" || test == "duplicate" || test == "untrusted-parts" {
				if seen != 0 {
					t.Error("unconfirmed picture left workstation")
				}
			}
		})
	}
}
