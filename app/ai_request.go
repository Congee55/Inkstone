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
	"net/url"
	"strings"
	"time"
	"unicode"
)

type aiMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}
type aiRequest struct {
	Action   string      `json:"action"`
	Endpoint string      `json:"endpoint"`
	Key      string      `json:"key"`
	Model    string      `json:"model"`
	Messages []aiMessage `json:"messages"`
	Images   []string    `json:"images,omitempty"`
	Effort   string      `json:"effort,omitempty"`
}
type aiResult struct {
	OK      bool     `json:"ok"`
	Text    string   `json:"text,omitempty"`
	Models  []string `json:"models,omitempty"`
	Error   string   `json:"error,omitempty"`
	Pending string   `json:"pending,omitempty"`
}

func aiURL(raw string) (*url.URL, error) {
	u, e := url.Parse(strings.TrimSpace(raw))
	if e != nil || u == nil || u.User != nil || u.Hostname() == "" || u.Fragment != "" || u.RawQuery != "" || u.ForceQuery || u.Opaque != "" || len(raw) > 4096 || strings.ContainsAny(u.Path, "\\\r\n") {
		return nil, errors.New("请填写完整的 API 基础地址；不要在 URL 中放入账号、密钥或查询参数")
	}
	host := u.Hostname()
	loopback := strings.EqualFold(host, "localhost") || (net.ParseIP(host) != nil && net.ParseIP(host).IsLoopback())
	if u.Scheme != "https" && !(u.Scheme == "http" && loopback) {
		return nil, errors.New("远程 API 必须使用 HTTPS；仅本机回环地址可使用 HTTP")
	}
	u.Path = strings.TrimRight(u.Path, "/")
	u.RawPath = ""
	if !strings.HasSuffix(u.Path, "/chat/completions") {
		if u.Path == "" && !strings.EqualFold(host, "api.deepseek.com") {
			u.Path = "/v1"
		}
		u.Path = strings.TrimSuffix(u.Path, "/models") + "/chat/completions"
	}
	return u, nil
}

// Reject accidental credential pastes and provider echoes after resolving
// the Windows-protected key. Short anonymous-local placeholders commonly
// coincide with substrings of model names; only match those as whole values.
func aiTextContainsSecret(text, secret string) bool {
	return secret != "" && (strings.TrimSpace(text) == secret || len(secret) >= 8 && strings.Contains(text, secret))
}

// Model discovery, connection probes and plain chat share the AI policy.
// The OpenCode relay uses its own agent policy, never child-process proxy
// credentials. Do not follow a redirect with prompts or a bearer token.
func aiModelClient(module string, timeout time.Duration) *http.Client {
	return networkManager.Client(module, &http.Client{
		Timeout:       timeout,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	})
}

// Raw transport errors can contain URLs, proxy credentials, and strings
// controlled by a remote server. Only the manager's sanitized diagnosis is
// suitable for UI results or the agent job log.
func aiNetworkError(ctx context.Context, err error, readFailure string) string {
	if errors.Is(ctx.Err(), context.Canceled) || errors.Is(err, context.Canceled) {
		return "请求已取消"
	}
	if ctx.Err() != nil {
		return networkUserError(ctx.Err())
	}
	if readFailure != "" {
		var ne net.Error
		var pe *ProxyError
		if !errors.As(err, &pe) && !(errors.As(err, &ne) && ne.Timeout()) {
			return readFailure
		}
	}
	return networkUserError(err)
}

func aiHTTPError(status int, action string) string {
	hint := "请检查 API 基础地址、服务状态或额度"
	switch status {
	case 301, 302, 303, 307, 308:
		hint = "未跟随跳转，请填写服务商最终 API 地址"
	case 401, 403:
		hint = "密钥无效、尚未填写，或未获得模型访问权限"
	case 407:
		hint = "代理认证失败，请检查「网络与代理」中的账号和密码"
	case 404, 405:
		if action == "models" {
			hint = "服务不支持自动获取模型，或基础地址不正确；可手动填写模型名后测试"
		} else {
			hint = "请检查 Chat Completions 接口地址和模型名"
		}
	case 400, 422:
		hint = "请确认所选模型支持 Chat Completions"
	case 429:
		hint = "请求过多或额度不足，请稍后重试"
	}
	return fmt.Sprintf("HTTP %d：%s", status, hint)
}
func parseAIModels(raw []byte) aiResult {
	var rows struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if json.Unmarshal(raw, &rows) != nil {
		return aiResult{Error: "模型列表格式不兼容，可手动填写模型名"}
	}
	out := aiResult{}
	seen := make(map[string]bool)
	for _, row := range rows.Data {
		name := strings.TrimSpace(row.ID)
		if name == "" || len(name) > 256 || seen[name] || strings.IndexFunc(name, unicode.IsControl) >= 0 {
			continue
		}
		seen[name] = true
		out.Models = append(out.Models, name)
		if len(out.Models) >= 2500 {
			break
		}
	}
	if len(out.Models) == 0 {
		return aiResult{Error: "服务未返回可用模型；可手动填写模型名后测试"}
	}
	out.OK = true
	return out
}

// The default omits both optional fields. Only DeepSeek's own host receives
// the provider-specific thinking toggle. Do not retry a paid chat implicitly.
func encodeAIChat(in aiRequest, host string) ([]byte, error) {
	deepSeek := strings.EqualFold(host, "api.deepseek.com")
	effort := in.Effort
	var thinking map[string]string
	switch effort {
	case "", "low", "medium", "high":
	case "max", "none":
		if !deepSeek {
			return nil, errors.New("此服务不支持该思考程度，请切换为默认")
		}
	default:
		return nil, errors.New("未知的思考程度，请切换为默认")
	}
	if deepSeek && effort != "" {
		thinking = map[string]string{"type": "enabled"}
		if effort == "none" {
			thinking["type"] = "disabled"
			effort = ""
		}
	}
	messages, err := aiChatMessages(in)
	if err != nil {
		return nil, err
	}
	return json.Marshal(struct {
		Model    string            `json:"model"`
		Messages any               `json:"messages"`
		Effort   string            `json:"reasoning_effort,omitempty"`
		Thinking map[string]string `json:"thinking,omitempty"`
	}{Model: in.Model, Messages: messages, Effort: effort, Thinking: thinking})
}

// Clean EOF alone does not prove that a request completed. A cancelled
// HTTP stream can return its last bytes and EOF instead of context.Canceled.
// Do not publish model names, chat text or a buffered tool turn in that case.
func readAIResponse(ctx context.Context, body io.Reader, limit int64) ([]byte, error) {
	out, err := io.ReadAll(io.LimitReader(body, limit))
	if stopped := ctx.Err(); stopped != nil {
		return nil, stopped
	}
	return out, err
}

func runAI(in aiRequest) aiResult { return requestAI(context.Background(), in) }
func requestAI(parent context.Context, in aiRequest) aiResult {
	fail := func(s string) aiResult { return aiResult{Error: s} }
	u, err := aiURL(in.Endpoint)
	if err != nil {
		return fail(err.Error())
	}
	if len(in.Key) > 4096 || strings.IndexFunc(in.Key, unicode.IsControl) >= 0 {
		return fail("请检查 API 密钥格式")
	}
	if len(in.Images) > 0 && in.Action != "chat" {
		return fail("图片只能用于聊天，不能用于接口探测。")
	}
	method := http.MethodPost
	var body io.Reader
	timeout := 75 * time.Second
	switch in.Action {
	case "models":
		method = http.MethodGet
		timeout = 15 * time.Second
		u.Path = strings.TrimSuffix(u.Path, "/chat/completions") + "/models"
	case "test", "chat", "":
		in.Model = strings.TrimSpace(in.Model)
		if in.Action == "test" {
			timeout = 35 * time.Second
			in.Effort = ""
			// A successful model listing is not proof that this model accepts chat
			// requests. Never include user text or conversation history in a probe.
			in.Messages = []aiMessage{{Role: "user", Content: "Reply only with OK."}}
		}
		if in.Model == "" || len(in.Model) > 256 || strings.IndexFunc(in.Model, unicode.IsControl) >= 0 || len(in.Messages) < 1 || len(in.Messages) > 22 {
			return fail("请检查模型名和消息数量")
		}
		if aiTextContainsSecret(in.Model, in.Key) {
			return fail("模型名包含密钥，已阻止请求")
		}
		total := 0
		for _, m := range in.Messages {
			if m.Role != "system" && m.Role != "user" && m.Role != "assistant" {
				return fail("不支持的消息类型")
			}
			if aiTextContainsSecret(m.Content, in.Key) {
				return fail("消息中包含当前密钥，已阻止发送。请先移除密钥。")
			}
			if strings.Contains(strings.ToLower(m.Content), "data:image/") {
				return fail("请使用添加图片功能；不能把图片数据粘贴为请求正文。")
			}
			total += len(m.Content)
		}
		if total > 220000 {
			return fail("请求过长。请减少引用的笔记内容或开启新对话。")
		}
		payload, err := encodeAIChat(in, u.Hostname())
		if err != nil {
			return fail(err.Error())
		}
		body = bytes.NewReader(payload)
	default:
		return fail("不支持的模型请求")
	}
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, u.String(), body)
	if err != nil {
		return fail("无法创建请求，请检查地址")
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if in.Key != "" {
		req.Header.Set("Authorization", "Bearer "+in.Key)
	}
	client := aiModelClient("ai", timeout)
	resp, err := client.Do(req)
	if err != nil {
		return fail(aiNetworkError(ctx, err, ""))
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		if len(in.Images) > 0 {
			switch resp.StatusCode {
			case 400, 415, 422:
				return fail(fmt.Sprintf("HTTP %d：服务未接受图片。请选择支持图片输入的模型及兼容接口，或移除图片后手动重试。", resp.StatusCode))
			case 413:
				return fail("HTTP 413：服务限制了图片请求大小，请减少图片数量或降低分辨率。")
			}
		}
		if (resp.StatusCode == 400 || resp.StatusCode == 422) && in.Action != "models" && in.Effort != "" {
			return fail(fmt.Sprintf("HTTP %d：请检查模型是否支持所选思考程度，或切换为默认再试", resp.StatusCode))
		}
		return fail(aiHTTPError(resp.StatusCode, in.Action))
	}
	raw, err := readAIResponse(ctx, resp.Body, 6<<20)
	if err != nil {
		return fail(aiNetworkError(ctx, err, "模型响应中断，请检查网络或代理连接"))
	}
	if len(raw) >= 6<<20 {
		return fail("模型响应过大，请缩小请求范围")
	}
	if in.Action == "models" {
		result := parseAIModels(raw)
		for _, id := range result.Models {
			if aiTextContainsSecret(id, in.Key) {
				return fail("模型列表中包含密钥，已阻止显示")
			}
		}
		return result
	}
	var out struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
			Finish string `json:"finish_reason"`
		} `json:"choices"`
	}
	if json.Unmarshal(raw, &out) != nil || len(out.Choices) == 0 || strings.TrimSpace(out.Choices[0].Message.Content) == "" {
		return fail("没有可显示的文本。请换用支持聊天文本的模型。")
	}
	if len(in.Images) > 0 {
		result := out.Choices[0].Message.Content
		if strings.Contains(strings.ToLower(result), "data:image/") {
			return fail("模型返回了图片数据，而非可显示的文字。")
		}
		for _, uri := range in.Images {
			_, payload, _ := strings.Cut(uri, ",")
			if strings.Contains(result, payload) {
				return fail("模型返回了原始图片数据，已阻止显示。")
			}
		}
	}
	if aiTextContainsSecret(out.Choices[0].Message.Content, in.Key) {
		return fail("模型回复包含密钥，已阻止显示")
	}
	if in.Action == "test" {
		return aiResult{OK: true}
	}
	if reason := out.Choices[0].Finish; reason != "" && reason != "stop" {
		return fail("模型未完整返回正文，未执行修改。请缩小范围或换用聊天模型。")
	}
	if len(out.Choices[0].Message.Content) > 180000 {
		return fail("模型返回的文本过长。请缩小任务范围。")
	}
	return aiResult{OK: true, Text: out.Choices[0].Message.Content}
}
