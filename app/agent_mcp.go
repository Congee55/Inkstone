package main

// Stateless MCP Streamable HTTP. Each run owns a new 127.0.0.1 listener,
// bearer token and command catalog. No browser origins, CORS or GET streams.
// POST responses are single JSON-RPC objects; notifications receive HTTP 202.
import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"slices"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

// The app UI imports the same file. A separate literal version here quickly
// drifts from what the user installed when we ship a new release.
//
//go:embed package.json
var applicationPackageJSON string

var appVersion = func() string {
	var manifest struct {
		Version string `json:"version"`
	}
	if json.Unmarshal([]byte(applicationPackageJSON), &manifest) != nil || manifest.Version == "" {
		return "unknown"
	}
	return manifest.Version
}()

const agentReadIDs = `get_app_state get_app_info list_commands search_commands get_command_schema list_settings search_settings get_setting get_settings get_layout search_notes read_note read_note_blocks read_notes get_current_note list_recent_notes get_note_metadata get_note_statistics find_duplicate_notes get_editor_state get_selection get_cursor_position list_folders get_folder_tree list_folder_notes list_tags get_backlinks get_outgoing_links find_related_notes find_broken_links get_knowledge_graph list_tasks list_attachments search_attachments read_attachment get_image_info get_operation_history read_pdf read_word read_excel`
const agentWriteIDs = `execute_command update_setting batch_update_settings reset_setting update_layout switch_theme toggle_sidebar toggle_focus_mode set_editor_width open_note_tab switch_note_tab close_note_tab create_note duplicate_note rename_note move_note append_note add_tags remove_tags batch_add_tags create_backlink create_folder create_task complete_task insert_text replace_selection replace_block_text format_selection insert_table insert_code_block insert_todo insert_heading insert_link undo_action redo_action insert_markdown set_star batch_move_notes request_empty_trash`

func agentTools(in agentRequest) (map[string]agentTool, error) {
	if in.Action != "run" {
		return map[string]agentTool{"get_app_info": {Name: "get_app_info", Description: "查询砚记版本与能力", InputSchema: map[string]any{"type": "object", "properties": map[string]any{}}, ReadOnly: true}}, nil
	}
	if len(in.Tools) > 128 {
		return nil, errors.New("智能体工具数超出限制")
	}
	data, err := json.Marshal(in.Tools)
	if err != nil || len(data) > 512<<10 {
		return nil, errors.New("智能体工具清单过大或不可序列化")
	}
	// Normalize Go-built descriptors and JSON/WebView descriptors identically.
	var normalized []agentTool
	if json.Unmarshal(data, &normalized) != nil {
		return nil, errors.New("工具清单格式不正确")
	}
	out := make(map[string]agentTool, len(normalized))
	read, write := strings.Fields(agentReadIDs), strings.Fields(agentWriteIDs)
	for _, t := range normalized {
		ro := slices.Contains(read, t.Name)
		if !ro && !slices.Contains(write, t.Name) {
			return nil, errors.New("工具不在砚记原生命令白名单内")
		}
		if t.ReadOnly != ro {
			return nil, fmt.Errorf("工具 %s 的权限与原生白名单不一致", t.Name)
		}
		if !ro && in.Mode != "agent" {
			continue
		}
		if _, dup := out[t.Name]; dup {
			return nil, errors.New("工具名不能重复")
		}
		schema, err := json.Marshal(t.InputSchema)
		if t.InputSchema["type"] != "object" || err != nil || len(schema) > 64<<10 || len(t.Description) > 4096 || strings.TrimSpace(t.Description) == "" {
			return nil, fmt.Errorf("工具 %s 的说明或参数定义无效", t.Name)
		}
		out[t.Name] = t
	}
	if len(out) == 0 {
		return nil, errors.New("当前模式没有授权工具；请启用只读工具或切换到 Chat")
	}
	return out, nil
}

// The app registry validates full business semantics and access scope again.
// Here we reject malformed tool payloads before sending them to the WebView.
func agentArgOK(s map[string]any, v any, depth int) bool {
	if depth > 15 {
		return false
	}
	if e, ok := s["enum"].([]any); ok && !slices.ContainsFunc(e, func(x any) bool { return agentEqual(x, v) }) {
		return false
	}
	if c, ok := s["const"]; ok && !agentEqual(c, v) {
		return false
	}
	if list, ok := s["anyOf"].([]any); ok && !slices.ContainsFunc(list, func(x any) bool { sub, ok := x.(map[string]any); return ok && agentArgOK(sub, v, depth+1) }) {
		return false
	}
	if types, ok := s["type"].([]any); ok {
		return slices.ContainsFunc(types, func(x any) bool {
			kind, ok := x.(string)
			if !ok {
				return false
			}
			narrowed := map[string]any{}
			for k, v := range s {
				narrowed[k] = v
			}
			narrowed["type"] = kind
			return agentArgOK(narrowed, v, depth+1)
		})
	}
	typ, _ := s["type"].(string)
	checks := func(n float64, min, max string) bool {
		lo, ok := s[min].(float64)
		if ok && n < lo {
			return false
		}
		hi, ok := s[max].(float64)
		return !ok || n <= hi
	}
	switch x := v.(type) {
	case map[string]any:
		if (typ != "" && typ != "object") || len(x) > 128 || !checks(float64(len(x)), "minProperties", "maxProperties") {
			return false
		}
		p, _ := s["properties"].(map[string]any)
		req, _ := s["required"].([]any)
		for _, r := range req {
			k, ok := r.(string)
			if !ok {
				return false
			}
			if _, ok := x[k]; !ok {
				return false
			}
		}
		for k, value := range x {
			if k == "__proto__" || k == "constructor" || k == "prototype" || len(k) > 256 {
				return false
			}
			sub, ok := p[k].(map[string]any)
			if !ok {
				if s["additionalProperties"] == false {
					return false
				}
				sub, _ = s["additionalProperties"].(map[string]any)
			}
			if !agentArgOK(sub, value, depth+1) {
				return false
			}
		}
		return true
	case []any:
		if (typ != "" && typ != "array") || len(x) > 2048 || !checks(float64(len(x)), "minItems", "maxItems") {
			return false
		}
		sub, _ := s["items"].(map[string]any)
		for _, a := range x {
			if !agentArgOK(sub, a, depth+1) {
				return false
			}
		}
		return true
	case string:
		return (typ == "" || typ == "string") && checks(float64(utf8.RuneCountInString(x)), "minLength", "maxLength")
	case float64:
		return (typ == "" || typ == "number" || typ == "integer" && float64(int64(x)) == x) && checks(x, "minimum", "maximum")
	case bool:
		return typ == "" || typ == "boolean"
	case nil:
		return typ == "" || typ == "null"
	}
	return false
}
func agentEqual(a, b any) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return bytes.Equal(x, y)
}
func agentHasCredential(b []byte, secret string) bool {
	if secret == "" {
		return false
	}
	escaped, _ := json.Marshal(secret)
	if len(secret) < 8 {
		return bytes.Equal(b, []byte(secret)) || bytes.Contains(b, escaped)
	}
	return bytes.Contains(b, []byte(secret)) || (len(escaped) > 2 && bytes.Contains(b, escaped[1:len(escaped)-1]))
}

type agentGateway struct {
	job                  *agentJob
	addr                 string
	mcpToken, modelToken string
	server               *http.Server
	stopped              chan struct{}
}

func (j *agentJob) openGateway() (*agentGateway, error) {
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, errors.New("无法为砚记 MCP 分配本机回环端口")
	}
	g := &agentGateway{job: j, addr: ln.Addr().String(), mcpToken: agentNonce(), modelToken: agentNonce(), stopped: make(chan struct{})}
	// This loopback listener is also a closed sink for the child's proxy
	// environment. Do not accept CONNECT, absolute-form requests or proxy
	// credentials, even for an otherwise authenticated local route.
	local := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodConnect || r.URL.IsAbs() || r.Header.Get("Proxy-Authorization") != "" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		g.ServeHTTP(w, r)
	})
	g.server = &http.Server{Handler: local, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, IdleTimeout: 20 * time.Second, MaxHeaderBytes: 16 << 10, BaseContext: func(net.Listener) context.Context { return j.ctx }}
	go func() { defer close(g.stopped); _ = g.server.Serve(ln) }()
	return g, nil
}
func (g *agentGateway) close() {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if g.server.Shutdown(ctx) != nil {
		_ = g.server.Close()
	}
	<-g.stopped
}
func (g *agentGateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if r.Host != g.addr || r.Header.Get("Origin") != "" || r.URL.RawQuery != "" || r.URL.RawPath != "" || g.job.ctx.Err() != nil {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	var token string
	switch r.URL.Path {
	case "/mcp":
		token = g.mcpToken
	case "/v1/chat/completions":
		token = g.modelToken
	default:
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	if r.Method != "POST" {
		w.Header().Set("Allow", "POST")
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if t, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); t != "application/json" {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		return
	}
	if r.URL.Path == "/mcp" {
		g.mcp(w, r)
		return
	}
	if g.job.in.Action != "run" {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	g.provider(w, r)
}

type agentRPC struct {
	Version string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  struct {
		Name            string         `json:"name"`
		Arguments       map[string]any `json:"arguments"`
		ProtocolVersion string         `json:"protocolVersion"`
	} `json:"params"`
}

func (g *agentGateway) mcp(w http.ResponseWriter, r *http.Request) {
	j := g.job
	protocols := []string{"2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"}
	if version := r.Header.Get("MCP-Protocol-Version"); version != "" && !slices.Contains(protocols, version) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 170<<10))
	if err != nil {
		w.WriteHeader(http.StatusRequestEntityTooLarge)
		return
	}
	var req agentRPC
	w.Header().Set("Content-Type", "application/json")
	respond := func(key string, body any) {
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": req.ID, key: body})
	}
	fail := func(code int, msg string) { respond("error", map[string]any{"code": code, "message": msg}) }
	if json.Unmarshal(data, &req) != nil || req.Version != "2.0" || req.Method == "" {
		fail(-32600, "Invalid Request")
		return
	}
	if len(req.ID) == 0 {
		if strings.HasPrefix(req.Method, "notifications/") {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		fail(-32600, "Missing request id")
		return
	}
	if len(req.ID) > 160 || (req.ID[0] != '"' && req.ID[0] != '-' && (req.ID[0] < '0' || req.ID[0] > '9')) {
		req.ID = nil
		fail(-32600, "Invalid request id")
		return
	}
	switch req.Method {
	case "initialize":
		version := req.Params.ProtocolVersion
		if !slices.Contains(protocols, version) {
			version = protocols[0]
		}
		respond("result", map[string]any{"protocolVersion": version, "capabilities": map[string]any{"tools": map[string]bool{"listChanged": false}}, "serverInfo": map[string]string{"name": "yanji", "version": appVersion}})
	case "ping":
		respond("result", map[string]any{})
	case "tools/list":
		names := make([]string, 0, len(j.tools))
		for k := range j.tools {
			names = append(names, k)
		}
		sort.Strings(names)
		tools := make([]map[string]any, 0, len(names))
		for _, name := range names {
			t := j.tools[name]
			tools = append(tools, map[string]any{"name": t.Name, "description": t.Description, "inputSchema": t.InputSchema,
				"annotations": map[string]any{"readOnlyHint": t.ReadOnly, "destructiveHint": !t.ReadOnly, "openWorldHint": false}})
		}
		j.mu.Lock()
		j.mcpReady = true
		j.mu.Unlock()
		respond("result", map[string]any{"tools": tools})
	case "tools/call":
		args := req.Params.Arguments
		if args == nil {
			args = map[string]any{}
		}
		answer := j.invoke(r.Context(), req.Params.Name, args)
		value, _ := json.Marshal(answer)
		ok, _ := answer["ok"].(bool)
		respond("result", map[string]any{"content": []any{map[string]string{"type": "text", "text": string(value)}}, "isError": !ok})
	default:
		fail(-32601, "Method not found")
	}
}
func (j *agentJob) invoke(ctx context.Context, name string, args map[string]any) map[string]any {
	j.callGate.Lock()
	defer j.callGate.Unlock()
	j.mu.Lock()
	blocked := func(s string) map[string]any {
		j.out.Blocked++
		j.updateLocked("已阻止工具调用：" + s)
		j.mu.Unlock()
		return map[string]any{"ok": false, "error": s}
	}
	j.out.Attempts++
	if j.ctx.Err() != nil || ctx.Err() != nil || j.in.Action != "run" {
		return blocked("任务不接受操作")
	}
	if j.out.Attempts > j.in.MaxSteps {
		return blocked("达到工具调用上限")
	}
	t, ok := j.tools[name]
	if !ok || !t.ReadOnly && j.in.Mode != "agent" {
		return blocked("当前模式未授权此工具")
	}
	raw, err := json.Marshal(args)
	if name == "request_empty_trash" && len(args) != 0 {
		return blocked("仅能向当前界面发起人工确认，不接收删除参数")
	}
	if err != nil || len(raw) > 160<<10 || agentHasCredential(raw, j.in.Key) || !agentArgOK(t.InputSchema, args, 0) {
		return blocked("参数不合法、过长或包含敏感信息")
	}
	canonical := name
	if name == "execute_command" {
		id, _ := args["id"].(string)
		target, ok := j.tools[id]
		nested, hasArgs := args["args"].(map[string]any)
		if !ok || target.ReadOnly || id == name || id == "request_empty_trash" || !hasArgs || !agentArgOK(target.InputSchema, nested, 0) {
			return blocked("仅允许执行当前已注册并启用的具体命令")
		}
		canonical = id
		raw, _ = json.Marshal(nested)
	}
	key := fmt.Sprintf("%s:%x", canonical, sha256.Sum256(raw))
	j.calls[key]++
	// Prevent retries from duplicating a mutation after a lost network reply.
	if j.calls[key] > 3 || !t.ReadOnly && j.calls[key] > 1 {
		return blocked("重复调用已拦截，请先检查实际状态")
	}
	c := &agentCall{ID: agentNonce(), Name: name, Arguments: args, ReadOnly: t.ReadOnly, RequiresConfirmation: !t.ReadOnly}
	ch := make(chan map[string]any, 1)
	j.answer = ch
	j.out.Call = c
	if t.ReadOnly {
		j.updateLocked("正在读取：" + name)
	} else {
		j.updateLocked("等待你确认：" + name)
	}
	j.mu.Unlock()
	select {
	case result := <-ch:
		return result
	case <-ctx.Done():
	case <-j.ctx.Done():
	}
	j.mu.Lock()
	if j.out.Call == c {
		j.out.Call = nil
		j.answer = nil
	}
	return blocked("调用已中止")
}
