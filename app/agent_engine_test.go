package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func agentTestInput(mode string) agentRequest {
	return agentRequest{Action: "run", Mode: mode, Prompt: "读取主题，再按授权调整主题。", Endpoint: "http://127.0.0.1:1/v1", Key: "fx-only-not-a-credential", Model: "offline-fixture", Tools: []agentTool{
		{Name: "get_setting", ReadOnly: true, Description: "读取一项设置", InputSchema: map[string]any{"type": "object", "required": []string{"id"}, "properties": map[string]any{"id": map[string]any{"type": "string", "enum": []string{"theme"}}}, "additionalProperties": false}},
		{Name: "switch_theme", Description: "切换主题", InputSchema: map[string]any{"type": "object", "required": []string{"theme"}, "properties": map[string]any{"theme": map[string]any{"type": "string", "enum": []string{"dark", "light"}}}, "additionalProperties": false}},
	}}
}
func agentFixture(t *testing.T, mode string) *agentJob {
	t.Helper()
	in := agentTestInput(mode)
	if err := in.prepare(); err != nil {
		t.Fatal(err)
	}
	tools, err := agentTools(in)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	return &agentJob{ctx: ctx, cancel: cancel, in: in, out: agentPoll{State: "running"}, tools: tools, calls: make(map[string]int)}
}
func agentAwait(t *testing.T, q *agentJobs, id string, fn func(*agentCall)) agentPoll {
	t.Helper()
	until := time.Now().Add(65 * time.Second)
	for time.Now().Before(until) {
		p := q.poll(id)
		if p.State != "running" {
			return p
		}
		if p.Call != nil && fn != nil {
			fn(p.Call)
		}
		time.Sleep(25 * time.Millisecond)
	}
	_ = q.cancel(id)
	t.Fatalf("agent timed out, %+v", q.poll(id))
	return agentPoll{}
}
func TestAgentSecurityAndScope(t *testing.T) {
	for _, mode := range []string{"ask", "plan"} {
		j := agentFixture(t, mode)
		if _, ok := j.tools["switch_theme"]; ok {
			t.Fatal("write in read-only catalog")
		}
		for _, name := range []string{"switch_theme", "execute_command", "read_file", "run_shell", "execute_sql", "get_api_key"} {
			if v := j.invoke(j.ctx, name, map[string]any{}); v["ok"] != false {
				t.Fatalf("%s should be blocked", name)
			}
		}
		if v := j.invoke(j.ctx, "get_setting", map[string]any{"id": "api_key"}); v["ok"] != false {
			t.Fatal("protected setting was accepted")
		}
	}
	in := agentTestInput("agent")
	in.Tools[1].ReadOnly = true
	if _, err := agentTools(in); err == nil {
		t.Fatal("self-upgrade possible")
	}
	in.Tools[1].Name = "shell"
	if _, err := agentTools(in); err == nil {
		t.Fatal("unknown tool accepted")
	}
	in.Mode = "chat"
	if in.prepare() == nil {
		t.Fatal("chat cannot start tool loop")
	}
	j := agentFixture(t, "agent")
	line := `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"bash","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}`
	if _, err := agentInspectSSE([]byte(line), j.tools); err == nil {
		t.Fatal("built-in tool accepted")
	}
}
func TestAgentMCPAuthAndToolBridge(t *testing.T) {
	j := agentFixture(t, "agent")
	g, err := j.openGateway()
	if err != nil {
		t.Fatal(err)
	}
	defer g.close()
	q := &agentJobs{jobs: map[string]*agentJob{"t": j}}
	rpc := func(token, origin, body string) (int, string) {
		req, _ := http.NewRequest("POST", "http://"+g.addr+"/mcp", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		res, e := http.DefaultClient.Do(req)
		if e != nil {
			return 0, ""
		}
		defer res.Body.Close()
		raw, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(raw)
	}
	status, body := rpc(g.mcpToken, "", `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}`)
	var response struct {
		Result struct {
			ServerInfo struct{ Name, Version string }
		}
	}
	if status != 200 || json.Unmarshal([]byte(body), &response) != nil || response.Result.ServerInfo.Name != "yanji" ||
		appVersion == "" || appVersion == "unknown" || response.Result.ServerInfo.Version != appVersion {
		t.Fatalf("MCP handshake did not report the packaged app version: %d %s", status, body)
	}
	const list = `{"jsonrpc":"2.0","id":2,"method":"tools/list"}`
	if status, _ := rpc("not-valid", "", list); status != 401 {
		t.Fatalf("no auth: %d", status)
	}
	if status, _ := rpc(g.modelToken, "", list); status != 401 {
		t.Fatal("provider credential accepted by MCP")
	}
	if status, _ := rpc(g.mcpToken, "https://example.invalid", list); status != 403 {
		t.Fatal("foreign origin accepted")
	}
	if status, body := rpc(g.mcpToken, "", list); status != 200 || !strings.Contains(body, "switch_theme") || strings.Contains(body, "shell") {
		t.Fatalf("catalog: %d %s", status, body)
	}
	done := make(chan string, 1)
	go func() {
		_, body := rpc(g.mcpToken, "", `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"switch_theme","arguments":{"theme":"dark"}}}`)
		done <- body
	}()
	var c *agentCall
	for range 100 {
		if c = q.poll("t").Call; c != nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if c == nil || !c.RequiresConfirmation || c.ReadOnly {
		t.Fatal("missing pending confirmation")
	}
	if q.reply("t", c.ID, map[string]any{"ok": true}).OK {
		t.Fatal("write without approval")
	}
	if q.reply("t", "wrong", map[string]any{"ok": true, "approved": true}).OK {
		t.Fatal("stale approval")
	}
	if !q.reply("t", c.ID, map[string]any{"ok": true, "approved": true, "actual": "dark"}).OK {
		t.Fatal("approval not routed")
	}
	if q.reply("t", c.ID, map[string]any{"ok": true, "approved": true}).OK {
		t.Fatal("approval replay")
	}
	if body := <-done; !strings.Contains(body, "actual") || !strings.Contains(body, "dark") {
		t.Fatal(body)
	}
	if v := j.invoke(j.ctx, "switch_theme", map[string]any{"theme": "dark"}); v["ok"] != false {
		t.Fatal("duplicated write")
	}
}
func TestAgentInstallIntegrityAndNoUnknownExecutables(t *testing.T) {
	dir := t.TempDir()
	testExe := filepath.Join(dir, "opencode.exe")
	if err := os.WriteFile(testExe, []byte("not an official executable"), 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := agentVerify(testExe, ""); err == nil {
		t.Fatal("untrusted executable accepted")
	}
	q := &agentJobs{}
	defer q.close()
	for _, path := range []string{testExe, filepath.Join(dir, "not-installed.exe")} {
		ticket := q.start(agentRequest{Action: "check", Path: path})
		got := agentAwait(t, q, ticket.ID, nil)
		if got.State != "error" || got.Error == "" {
			t.Fatal("unknown/uninstalled runtime must fail closed")
		}
	}
	fixture := func(name string) ([]byte, agentRelease) {
		var b bytes.Buffer
		z := zip.NewWriter(&b)
		file, _ := z.Create(name)
		_, _ = file.Write([]byte("test"))
		_ = z.Close()
		return b.Bytes(), agentRelease{zipHash: fmt.Sprintf("%x", sha256.Sum256(b.Bytes())), exeHash: fmt.Sprintf("%x", sha256.Sum256([]byte("test"))), zipSize: int64(b.Len()), exeSize: 4}
	}
	data, rel := fixture("opencode.exe")
	if err := agentUnpack(data, rel, io.Discard); err != nil {
		t.Fatal(err)
	}
	data[2] ^= 1
	if agentUnpack(data, rel, io.Discard) == nil {
		t.Fatal("tampered package accepted")
	}
	data, rel = fixture("../opencode.exe")
	if agentUnpack(data, rel, io.Discard) == nil {
		t.Fatal("package path traversal accepted")
	}
}
func TestAgentEnvironmentAndIsolation(t *testing.T) {
	j := agentFixture(t, "ask")
	g := &agentGateway{job: j, addr: "127.0.0.1:8989", mcpToken: "mcp-nonce", modelToken: "model-nonce"}
	t.Setenv("OPENAI_API_KEY", "other-session-credential")
	env := strings.Join(g.engineEnvironment("/private", "private"), "\n")
	for _, s := range []string{j.in.Key, j.in.Endpoint, j.in.Prompt, "other-session-credential"} {
		if strings.Contains(env, s) {
			t.Fatal("private provider, text or unrelated credential escaped into child environment")
		}
	}
	var cfg map[string]any
	if err := json.Unmarshal([]byte(g.engineConfig()), &cfg); err != nil {
		t.Fatal(err)
	}
	p := cfg["permission"].(map[string]any)
	if len(p) != 2 || p["*"] != "deny" || p["yanji_*"] != "allow" {
		t.Fatalf("unsafe permissions: %#v", p)
	}
	if len(cfg["mcp"].(map[string]any)) != 1 || len(cfg["enabled_providers"].([]any)) != 1 {
		t.Fatal("unexpected integration")
	}
}
func TestAgentOfficialWindowsPackages(t *testing.T) {
	dir := os.Getenv("YANJI_AGENT_TEST_PACKAGES")
	if dir == "" {
		t.Skip("set YANJI_AGENT_TEST_PACKAGES to trusted local ZIP directory")
	}
	for version, rel := range agentWindowsReleases {
		raw, err := os.ReadFile(filepath.Join(dir, version+"-win.zip"))
		if err != nil {
			t.Fatal(err)
		}
		if err = agentUnpack(raw, rel, io.Discard); err != nil {
			t.Fatal(version, err)
		}
	}
}
func TestAgentOfficialOpenCode(t *testing.T) {
	exe := os.Getenv("YANJI_AGENT_TEST_BINARY")
	if exe == "" {
		t.Skip("set YANJI_AGENT_TEST_BINARY to the verified official OpenCode executable")
	}
	q := &agentJobs{}
	defer q.close()
	check := q.start(agentRequest{Action: "check", Path: exe})
	result := agentAwait(t, q, check.ID, nil)
	if result.State != "done" || result.Version == "" {
		t.Fatalf("health/MCP: %+v", result)
	}
	t.Logf("health + MCP: %+v", result)
	var seen atomic.Int32
	fixture := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer fx-only-not-a-credential" {
			t.Error("wrong relay target/auth")
			w.WriteHeader(403)
			return
		}
		raw, _ := io.ReadAll(r.Body)
		var body struct {
			Tools []map[string]any `json:"tools"`
			Model string           `json:"model"`
		}
		if json.Unmarshal(raw, &body) != nil || body.Model != "offline-fixture" || len(body.Tools) != 2 || bytes.Contains(raw, []byte("fx-only-not-a-credential")) || bytes.Contains(raw, []byte("yanji-engine-")) {
			t.Error("unsafe model request or unexpected tool list")
			w.WriteHeader(400)
			return
		}
		for _, tool := range body.Tools {
			name := tool["function"].(map[string]any)["name"]
			if name != "yanji_get_setting" && name != "yanji_switch_theme" {
				t.Error("non-Yanji tool in model request")
				w.WriteHeader(400)
				return
			}
		}
		step := seen.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		var delta map[string]any
		finish := "tool_calls"
		switch step {
		case 1:
			delta = map[string]any{"role": "assistant", "tool_calls": []any{map[string]any{"index": 0, "id": "call_A", "type": "function", "function": map[string]any{"name": "yanji_get_setting", "arguments": `{"id":"theme"}`}}}}
		case 2:
			if !bytes.Contains(raw, []byte("fx_light")) {
				t.Error("read result did not reach model")
			}
			delta = map[string]any{"role": "assistant", "tool_calls": []any{map[string]any{"index": 0, "id": "call_B", "type": "function", "function": map[string]any{"name": "yanji_switch_theme", "arguments": `{"theme":"dark"}`}}}}
		case 3:
			if !bytes.Contains(raw, []byte("fx_dark")) {
				t.Error("write result did not reach model")
			}
			delta = map[string]any{"role": "assistant", "content": "fixture-complete"}
			finish = "stop"
		default:
			t.Error("unexpected model replay")
			w.WriteHeader(400)
			return
		}
		for i := 0; i < 2; i++ {
			var reason any
			if i == 1 {
				reason = finish
				delta = map[string]any{}
			}
			event, _ := json.Marshal(map[string]any{"id": "chatcmpl-fx", "object": "chat.completion.chunk", "created": 1780000000, "model": "offline-fixture", "choices": []any{map[string]any{"index": 0, "delta": delta, "finish_reason": reason}}})
			fmt.Fprintf(w, "data: %s\n\n", event)
		}
		fmt.Fprint(w, "data: {\"id\":\"chatcmpl-fx\",\"choices\":[],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":5,\"total_tokens\":15}}\n\ndata: [DONE]\n\n")
	}))
	defer fixture.Close()
	in := agentTestInput("agent")
	in.Path = exe
	in.Endpoint = fixture.URL + "/v1"
	ticket := q.start(in)
	if ticket.Error != "" {
		t.Fatal(ticket.Error)
	}
	result = agentAwait(t, q, ticket.ID, func(c *agentCall) {
		value := map[string]any{"ok": true}
		switch c.Name {
		case "get_setting":
			value["theme"] = "fx_light"
		case "switch_theme":
			if !c.RequiresConfirmation {
				t.Fatal("confirmation absent")
			}
			value["approved"] = true
			value["theme"] = "fx_dark"
		default:
			t.Fatal("unexpected tool", c.Name)
		}
		if a := q.reply(ticket.ID, c.ID, value); !a.OK {
			t.Fatal(a.Error)
		}
	})
	if result.State != "done" || result.Completed != 2 || seen.Load() != 3 || !strings.Contains(result.Text, "fixture-complete") || result.Tokens != 45 {
		t.Fatalf("model rounds=%d, result=%+v", seen.Load(), result)
	}
	t.Logf("verified official engine / local synthetic model / in-memory app adapter: %+v", result)
}
