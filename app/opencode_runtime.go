package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// V1's official serve API is pinned deliberately. V2's permission fields,
// provider config and server protocol differ; never guess or fall back.
type agentEngine struct {
	url, password string
	client        *http.Client
	process       *exec.Cmd
	done          chan struct{}
	release       func()
}

func (g *agentGateway) engineConfig() string {
	in := g.job.in
	base := "http://" + g.addr
	permissions := map[string]string{"*": "deny", "yanji_*": "allow"}
	disabled := map[string]bool{"disable": true}
	cfg := map[string]any{
		"autoupdate": false, "share": "disabled", "snapshot": false, "plugin": []string{},
		"lsp": false, "formatter": false, "compaction": map[string]bool{"auto": false, "prune": false},
		"enabled_providers": []string{"yanji-private"},
		"model":             "yanji-private/yanji-model", "small_model": "yanji-private/yanji-model",
		"default_agent": "yanji-notes", "permission": permissions,
		"agent": map[string]any{
			"build": disabled, "plan": disabled, "explore": disabled, "general": disabled, "title": disabled, "summary": disabled, "compaction": disabled,
			"yanji-notes": map[string]any{"mode": "primary", "steps": in.MaxSteps, "permission": permissions, "prompt": agentSystem(in.Mode)},
		},
		"provider": map[string]any{
			"yanji-private": map[string]any{
				"name": "Yanji (isolated relay)", "npm": "@ai-sdk/openai-compatible",
				"options": map[string]any{"baseURL": base + "/v1", "apiKey": g.modelToken, "timeout": in.TimeoutSec * 1000},
				"models":  map[string]any{"yanji-model": map[string]any{"name": "Yanji", "tool_call": true, "limit": map[string]int{"context": in.MaxContext, "output": in.MaxTokens}}},
			},
		},
		"mcp": map[string]any{
			"yanji": map[string]any{"type": "remote", "url": base + "/mcp", "enabled": true, "oauth": false,
				"headers": map[string]string{"Authorization": "Bearer " + g.mcpToken}, "timeout": in.TimeoutSec * 1000},
		},
	}
	raw, _ := json.Marshal(cfg)
	return string(raw)
}

func (g *agentGateway) engineEnvironment(dir, password string) []string {
	// Allowlist, never append os.Environ(): no provider keys, proxy credentials,
	// inherited plugins, user config or access to a previous OpenCode session.
	// The only outbound model endpoint is the app's authenticated
	// loopback provider; its Go relay applies the live "agent" route.
	// The private child proxy environment routes unexpected requests to
	// the same listener, where forward proxying is rejected. Never put
	// user proxy addresses/passwords in this executable's environment.
	localOnly := "http://" + g.addr
	const bypass = "127.0.0.1,localhost,::1,[::1]"
	env := []string{
		"HOME=" + dir, "USERPROFILE=" + dir, "APPDATA=" + filepath.Join(dir, "roaming"),
		"LOCALAPPDATA=" + filepath.Join(dir, "local"), "XDG_DATA_HOME=" + filepath.Join(dir, "data"),
		"XDG_CONFIG_HOME=" + filepath.Join(dir, "config"), "XDG_CACHE_HOME=" + filepath.Join(dir, "cache"),
		"XDG_STATE_HOME=" + filepath.Join(dir, "state"), "TMPDIR=" + dir, "TMP=" + dir, "TEMP=" + dir,
		"OPENCODE_CONFIG_CONTENT=" + g.engineConfig(), "OPENCODE_SERVER_PASSWORD=" + password,
		"OPENCODE_SERVER_USERNAME=opencode", "OPENCODE_DISABLE_AUTOUPDATE=true",
		"OPENCODE_DISABLE_PROJECT_CONFIG=true", "OPENCODE_DISABLE_MODELS_FETCH=true",
		"OPENCODE_DISABLE_DEFAULT_PLUGINS=true", "OPENCODE_DISABLE_EXTERNAL_SKILLS=true",
		"OPENCODE_DISABLE_CLAUDE_CODE=true", "OPENCODE_DISABLE_LSP_DOWNLOAD=true",
		"OPENCODE_DISABLE_AUTOCOMPACT=true", "OPENCODE_DISABLE_PRUNE=true",
		"OPENCODE_EXPERIMENTAL_DISABLE_FILEWATCHER=true", "OPENCODE_DISABLE_FFF=true", "OPENCODE_DB=:memory:", "OPENCODE_DISABLE_SHARE=true", "DO_NOT_TRACK=1",
		"HTTP_PROXY=" + localOnly, "HTTPS_PROXY=" + localOnly, "NO_PROXY=" + bypass,
		"LANG=C.UTF-8", "PATH=" + dir,
	}
	if runtime.GOOS == "windows" {
		for _, key := range []string{"SystemRoot", "WINDIR", "SystemDrive", "ProgramData", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS"} {
			if value := os.Getenv(key); value != "" {
				env = append(env, key+"="+value)
			}
		}
	} else {
		env = append(env, "http_proxy="+localOnly, "https_proxy="+localOnly, "no_proxy="+bypass)
	}
	return env
}
func (g *agentGateway) startEngine(dir, exe string) (*agentEngine, error) {
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, errors.New("无法分配 OpenCode 回环端口")
	}
	port := strconv.Itoa(ln.Addr().(*net.TCPAddr).Port)
	_ = ln.Close()
	password := agentNonce()
	cmd := exec.Command(exe, "serve", "--pure", "--hostname", "127.0.0.1", "--port", port, "--print-logs", "--log-level", "ERROR")
	cmd.Dir = dir
	cmd.Env = g.engineEnvironment(dir, password)
	// No stdout/stderr capture: errors in the child can contain user values.
	release, err := agentStartProcess(cmd)
	if err != nil {
		return nil, err
	}
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.Proxy = nil
	tr.DialContext = (&net.Dialer{Timeout: time.Second}).DialContext
	// The listener is numeric loopback and cannot redirect. The manager
	// enforces local IPC even when remote connections are proxy-only.
	client := networkManager.Client("agent", &http.Client{Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }})
	s := &agentEngine{url: "http://127.0.0.1:" + port, password: password, client: client, process: cmd, done: make(chan struct{}), release: release}
	go func() { _ = cmd.Wait(); close(s.done) }()
	return s, nil
}
func (s *agentEngine) stop() {
	s.client.CloseIdleConnections()
	s.release()
	select {
	case <-s.done:
	case <-time.After(800 * time.Millisecond):
		_ = s.process.Process.Kill()
		<-s.done
	}
}
func (s *agentEngine) request(ctx context.Context, method, path string, body any, output any) error {
	var b io.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		b = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, s.url+path, b)
	if err != nil {
		return errors.New("无法准备 OpenCode 本机请求")
	}
	req.SetBasicAuth("opencode", s.password)
	req.Header.Set("Accept", "application/json")
	if b != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return errors.New("OpenCode 服务已中断。请重试连接，并检查已执行的操作。")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("OpenCode 接口返回 HTTP %d，请检查兼容版本和服务配置", resp.StatusCode)
	}
	if output == nil {
		return nil
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil || len(raw) >= 8<<20 || json.Unmarshal(raw, output) != nil {
		return errors.New("OpenCode 接口返回无效或过长的响应")
	}
	return nil
}
func (s *agentEngine) ready(j *agentJob, version string) error {
	ctx, cancel := context.WithTimeout(j.ctx, 20*time.Second)
	defer cancel()
	for {
		var health struct {
			Healthy bool   `json:"healthy"`
			Version string `json:"version"`
		}
		probe, stop := context.WithTimeout(ctx, 1500*time.Millisecond)
		err := s.request(probe, "GET", "/global/health", nil, &health)
		stop()
		if err == nil && health.Healthy {
			if health.Version != version {
				return errors.New("服务版本与校验过的程序不一致，已停止")
			}
			break
		}
		select {
		case <-s.done:
			return errors.New("OpenCode 在启动时退出，请检查系统兼容性或重新安装兼容版")
		case <-ctx.Done():
			return errors.New("启动 OpenCode 超时，请检查本机安全软件或端口限制")
		case <-time.After(120 * time.Millisecond):
		}
	}
	j.progress("正在验证砚记 MCP 连接和工具清单")
	var servers map[string]struct {
		Status string `json:"status"`
	}
	if err := s.request(ctx, "GET", "/mcp", nil, &servers); err != nil {
		return err
	}
	if len(servers) != 1 || servers["yanji"].Status != "connected" {
		return errors.New("未连接到唯一授权的砚记 MCP，已停止")
	}
	j.mu.Lock()
	ready := j.mcpReady
	j.mu.Unlock()
	if !ready {
		return errors.New("OpenCode 没有完成 MCP 工具发现")
	}
	return nil
}
func (s *agentEngine) prompt(j *agentJob) (string, error) {
	var session struct {
		ID string `json:"id"`
	}
	if err := s.request(j.ctx, "POST", "/session", map[string]any{"title": "砚记 · 本次任务"}, &session); err != nil {
		return "", err
	}
	if !strings.HasPrefix(session.ID, "ses_") || len(session.ID) > 150 || strings.ContainsAny(session.ID, "/?#\\") {
		return "", errors.New("OpenCode 未返回可用的会话")
	}
	body := map[string]any{
		"model": map[string]string{"providerID": "yanji-private", "modelID": "yanji-model"},
		"agent": "yanji-notes", "parts": []any{map[string]string{"type": "text", "text": j.in.Prompt}},
	}
	var answer struct {
		Info struct {
			Error  any    `json:"error"`
			Finish string `json:"finish"`
		} `json:"info"`
		Parts []struct {
			Type      string `json:"type"`
			Text      string `json:"text"`
			Synthetic bool   `json:"synthetic"`
			Ignored   bool   `json:"ignored"`
		} `json:"parts"`
	}
	j.progress("已连接 · 交给 OpenCode 执行")
	err := s.request(j.ctx, "POST", "/session/"+session.ID+"/message", body, &answer)
	j.mu.Lock()
	modelError, requests, success, blocked := j.modelError, j.modelRequests, j.out.Completed, j.out.Blocked
	j.mu.Unlock()
	if modelError != "" {
		return "", errors.New(modelError)
	}
	if err != nil {
		return "", err
	}
	if answer.Info.Error != nil || requests == 0 {
		return "", errors.New("OpenCode 未完成模型请求。请检查 MCP、模型的工具能力和接口兼容性，或切换到 Chat。")
	}
	var parts []string
	for _, p := range answer.Parts {
		if p.Type == "text" && !p.Synthetic && !p.Ignored && strings.TrimSpace(p.Text) != "" {
			parts = append(parts, p.Text)
		}
	}
	text := strings.TrimSpace(strings.Join(parts, "\n"))
	if text == "" || len(text) > 320<<10 || agentHasCredential([]byte(text), j.in.Key) {
		return "", errors.New("没有安全可显示的最终回复，请核对执行记录和已完成的操作")
	}
	if success == 0 {
		text = "未验证任何应用操作。以下是模型回复，不代表已执行；如需操作，请使用支持工具调用的模型。\n\n" + text
	} else if blocked > 0 {
		text = fmt.Sprintf("有 %d 项调用被拒绝或失败，请以操作记录核对实际结果。\n\n", blocked) + text
	}
	return text, nil
}
func (j *agentJob) run(keys *aiKeyStore) (string, error) {
	switch j.in.Action {
	case "install", "update", "rollback":
		return j.install()
	}
	j.progress("检测 OpenCode 安装与文件完整性")
	path, err := agentFind(j.in.Path)
	if err != nil {
		return "", err
	}
	j.mu.Lock()
	j.out.Path = path
	j.mu.Unlock()
	var dir, exe string
	if j.in.Action != "status" {
		dir, err = os.MkdirTemp("", "yanji-engine-*")
		if err != nil {
			return "", errors.New("无法创建本次任务的私有目录")
		}
		defer os.RemoveAll(dir)
		privateBin := filepath.Join(dir, "bin")
		if os.Mkdir(privateBin, 0700) != nil {
			return "", errors.New("无法建立独立程序目录")
		}
		exe = filepath.Join(privateBin, "opencode")
		if runtime.GOOS == "windows" {
			exe += ".exe"
		}
	}
	version, err := agentVerify(path, exe)
	if err != nil {
		return "", err
	}
	j.mu.Lock()
	j.out.Version = version
	j.mu.Unlock()
	if j.in.Action == "status" {
		return "已校验 OpenCode " + version, nil
	}
	if j.in.UseStored {
		if keys == nil {
			return "", errors.New("本机密钥存储不可用，请重新配置模型")
		}
		req, err := keys.resolve(desktopAIRequest{aiRequest: aiRequest{Endpoint: j.in.Endpoint, Key: j.in.Key}, UseStored: true})
		if err != nil {
			return "", err
		}
		j.in.Key = req.Key
	}
	if j.ctx.Err() != nil {
		return "", j.ctx.Err()
	}
	if aiTextContainsSecret(j.in.Prompt, j.in.Key) || aiTextContainsSecret(j.in.System, j.in.Key) || aiTextContainsSecret(j.in.Model, j.in.Key) {
		return "", errors.New("输入中包含当前密钥，未发送给本地智能体或模型")
	}
	if j.in.Action == "run" {
		specs, _ := json.Marshal(j.tools)
		if agentHasCredential(specs, j.in.Key) {
			return "", errors.New("工具描述包含敏感信息，已停止")
		}
	}
	// Machine-managed configuration has higher precedence than the V1
	// inline config. Do not bypass enterprise policy or load unmanaged MCPs.
	managed := "/etc/opencode"
	if runtime.GOOS == "windows" {
		programData := os.Getenv("ProgramData")
		if programData == "" {
			programData = "C:\\ProgramData"
		}
		managed = filepath.Join(programData, "opencode")
	}
	for _, name := range []string{"opencode.json", "opencode.jsonc"} {
		if _, e := os.Lstat(filepath.Join(managed, name)); !os.IsNotExist(e) {
			return "", errors.New("检测到系统管理的 OpenCode 配置，无法保证独立工具权限，已停止")
		}
	}
	gateway, err := j.openGateway()
	if err != nil {
		return "", err
	}
	defer gateway.close()
	// Only startup is retried. Never silently replay a user's paid prompt,
	// a partially completed task or an uncertain write after a crash.
	for attempt := 1; attempt <= 2; attempt++ {
		if j.ctx.Err() != nil {
			return "", j.ctx.Err()
		}
		if attempt == 1 {
			j.progress("正在静默启动 OpenCode " + version)
		} else {
			j.progress("本机连接异常，正在重新启动一次")
		}
		j.mu.Lock()
		j.mcpReady = false
		j.mu.Unlock()
		server, startErr := gateway.startEngine(dir, exe)
		if startErr != nil {
			return "", startErr
		}
		err = server.ready(j, version)
		if err != nil {
			server.stop()
			continue
		}
		defer server.stop()
		if j.in.Action != "run" {
			return "OpenCode " + version + " 与砚记 MCP 已通过连接检查，独立进程已释放", nil
		}
		return server.prompt(j)
	}
	return "", err
}
