package main

// Desktop bridge for one isolated OpenCode run. Only this process owns the
// provider credential. The renderer exchanges bounded, structured operations;
// there is no native "run executable", arbitrary URL, terminal or SQL RPC.
import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode"
)

type agentRequest struct {
	Action     string      `json:"action"`
	Mode       string      `json:"mode"`
	Path       string      `json:"path"`
	Endpoint   string      `json:"endpoint"`
	Key        string      `json:"key"`
	UseStored  bool        `json:"useStored"`
	Model      string      `json:"model"`
	Effort     string      `json:"effort"`
	Prompt     string      `json:"prompt"`
	Images     []string    `json:"images,omitempty"`
	System     string      `json:"system"`
	Tools      []agentTool `json:"tools"`
	MaxSteps   int         `json:"maxSteps"`
	TimeoutSec int         `json:"timeoutSec"`
	MaxTokens  int         `json:"maxTokens"`
	MaxContext int         `json:"maxContext"`
}
type agentTool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
	ReadOnly    bool           `json:"readOnly"`
}
type agentTicket struct {
	ID    string `json:"id,omitempty"`
	Error string `json:"error,omitempty"`
}
type agentAck struct {
	OK    bool   `json:"ok"`
	Error string `json:"error,omitempty"`
}
type agentCall struct {
	ID                   string         `json:"id"`
	Name                 string         `json:"name"`
	Arguments            map[string]any `json:"arguments"`
	ReadOnly             bool           `json:"readOnly"`
	RequiresConfirmation bool           `json:"requiresConfirmation"`
}
type agentPoll struct {
	ErrorCode     string     `json:"errorCode,omitempty"`
	ReceivedBytes int64      `json:"receivedBytes,omitempty"`
	TotalBytes    int64      `json:"totalBytes,omitempty"`
	State         string     `json:"state"`
	Status        string     `json:"status"`
	Text          string     `json:"text,omitempty"`
	Error         string     `json:"error,omitempty"`
	Call          *agentCall `json:"call,omitempty"`
	Path          string     `json:"path,omitempty"`
	Version       string     `json:"version,omitempty"`
	Pinned        string     `json:"pinned"`
	Tokens        int        `json:"tokens"`
	InputTokens   int        `json:"inputTokens"`
	OutputTokens  int        `json:"outputTokens"`
	Estimated     bool       `json:"estimated,omitempty"`
	Attempts      int        `json:"attempts"`
	Blocked       int        `json:"blocked"`
	Completed     int        `json:"completed"`
	Logs          []string   `json:"logs,omitempty"`
}
type agentJobs struct {
	mu     sync.Mutex
	jobs   map[string]*agentJob
	closed bool
	wg     sync.WaitGroup
	keys   *aiKeyStore
}
type agentJob struct {
	mu     sync.Mutex
	ctx    context.Context
	cancel context.CancelFunc
	in     agentRequest
	out    agentPoll
	tools  map[string]agentTool
	calls  map[string]int
	// Model requests and app calls may arrive concurrently. Each is
	// serialized separately. App confirmations are tied to a single call ID.
	modelGate, callGate sync.Mutex
	answer              chan map[string]any
	modelRequests       int
	modelError          string
	mcpReady            bool
}

func agentNonce() string {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("secure random unavailable")
	}
	return hex.EncodeToString(b[:])
}
func (in *agentRequest) prepare() error {
	if in.Action == "" {
		in.Action = "run"
	}
	if len(in.Path) > 4096 || strings.IndexFunc(in.Path, unicode.IsControl) >= 0 {
		return errors.New("OpenCode 路径无效")
	}
	if in.TimeoutSec == 0 {
		in.TimeoutSec = 240
	}
	if in.TimeoutSec < 30 || in.TimeoutSec > 1800 {
		return errors.New("任务超时应为 30–1800 秒")
	}
	if in.MaxSteps == 0 {
		in.MaxSteps = 16
	}
	if in.MaxTokens == 0 {
		in.MaxTokens = 8192
	}
	if in.MaxContext == 0 {
		in.MaxContext = 65536
	}
	if in.MaxSteps < 2 || in.MaxSteps > 60 || in.MaxTokens < 512 || in.MaxTokens > 64000 || in.MaxContext < 8192 || in.MaxContext > 256000 {
		return errors.New("请检查执行步数、输出预算及上下文上限")
	}
	if len(in.Images) > 0 && in.Action != "run" {
		return errors.New("图片仅可用于明确发起的智能体任务。")
	}
	switch in.Action {
	case "status", "check", "restart", "install", "update", "rollback":
		in.Mode = "ask"
		in.Endpoint = ""
		in.Key = ""
		in.Model = ""
		in.UseStored = false
		in.System = ""
		in.Prompt = ""
		in.Tools = nil
		return nil
	case "run":
	default:
		return errors.New("不支持的智能体操作")
	}
	if in.Mode != "agent" && in.Mode != "ask" && in.Mode != "plan" {
		return errors.New("请选择 Ask、Plan 或 Agent；普通聊天请使用 Chat")
	}
	in.Model = strings.TrimSpace(in.Model)
	if in.Model == "" || len(in.Model) > 256 || strings.IndexFunc(in.Model, unicode.IsControl) >= 0 {
		return errors.New("请先选择有效的模型")
	}
	if len(in.Prompt)+len(in.System) > 512<<10 || strings.TrimSpace(in.Prompt) == "" {
		return errors.New("请填写指令或缩短上下文")
	}
	if in.Key != "" && !validSecret(in.Key) {
		return errors.New("请检查 API 密钥格式")
	}
	u, err := aiURL(in.Endpoint)
	if err != nil {
		return err
	}
	in.Endpoint = u.String()
	if len(in.Images) > 0 {
		_, err := aiChatMessages(aiRequest{Action: "chat", Images: in.Images, Messages: []aiMessage{{Role: "user", Content: in.Prompt}}})
		if err != nil {
			return err
		}
	}
	if _, err := encodeAIChat(aiRequest{Effort: in.Effort}, u.Hostname()); err != nil {
		return err
	}
	return nil
}
func (q *agentJobs) start(in agentRequest) agentTicket {
	if err := in.prepare(); err != nil {
		return agentTicket{Error: err.Error()}
	}
	enabled, err := agentTools(in)
	if err != nil {
		return agentTicket{Error: err.Error()}
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.closed {
		return agentTicket{Error: "智能体正在退出"}
	}
	if q.jobs == nil {
		q.jobs = make(map[string]*agentJob)
	}
	for id, j := range q.jobs {
		j.mu.Lock()
		running, action := j.out.State == "running", j.in.Action
		j.mu.Unlock()
		if running {
			// A read-only local digest check is not an agent execution. A user
			// starting a real task must not be blocked by opening Settings.
			// Keep installs, repairs and explicit connection checks exclusive.
			if (action == "status" && in.Action == "run") || (action == "run" && in.Action == "status") {
				continue
			}
			return agentTicket{Error: "已有任务正在运行，请先停止或等待完成"}
		}
		if len(q.jobs) >= 10 {
			delete(q.jobs, id)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(in.TimeoutSec)*time.Second)
	id := agentNonce()
	j := &agentJob{ctx: ctx, cancel: cancel, in: in, out: agentPoll{State: "running", Status: "准备本地服务", Pinned: agentPin}, tools: enabled, calls: make(map[string]int)}
	q.jobs[id] = j
	q.wg.Add(1)
	go func() {
		defer q.wg.Done()
		defer cancel()
		defer time.AfterFunc(2*time.Minute, func() { q.mu.Lock(); delete(q.jobs, id); q.mu.Unlock() })
		text, runErr := j.run(q.keys)
		j.mu.Lock()
		defer j.mu.Unlock()
		j.out.Call = nil
		j.answer = nil
		switch {
		case errors.Is(ctx.Err(), context.Canceled):
			j.out.State = "cancelled"
			j.updateLocked("已停止；已执行的操作可在记录中检查或撤销")
		case errors.Is(ctx.Err(), context.DeadlineExceeded):
			j.out.State = "error"
			j.out.Error = "任务超时，后续操作已停止。请检查已完成的操作，避免重复执行。"
			j.updateLocked("任务超时")
		case runErr != nil:
			j.out.State = "error"
			j.out.Error = runErr.Error()
			if in.Action == "status" && errors.Is(runErr, errAgentMissing) {
				j.out.ErrorCode = "not-installed"
			}
			j.updateLocked("停止：" + runErr.Error())
		default:
			j.out.State = "done"
			j.out.Text = text
			if in.Action == "run" {
				j.updateLocked(fmt.Sprintf("任务结束 · 应用返回 %d 项成功结果，%d 项被阻止或失败", j.out.Completed, j.out.Blocked))
			} else {
				j.updateLocked(text)
			}
		}
		// Jobs are retained briefly for final polling, never for credentials,
		// selected text, tool arguments, prompts or model connection settings.
		j.in = agentRequest{}
		j.calls = nil
		j.tools = nil
	}()
	return agentTicket{ID: id}
}
func (j *agentJob) updateLocked(s string) {
	if s == j.out.Status {
		return
	}
	j.out.Status = s
	j.out.Logs = append(j.out.Logs, time.Now().Format("15:04:05")+" "+s)
	if len(j.out.Logs) > 120 {
		j.out.Logs = j.out.Logs[1:]
	}
}
func (j *agentJob) progress(s string) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.ctx.Err() == nil {
		j.updateLocked(s)
	}
}
func (q *agentJobs) lookup(id string) *agentJob {
	q.mu.Lock()
	defer q.mu.Unlock()
	return q.jobs[id]
}
func (q *agentJobs) poll(id string) agentPoll {
	j := q.lookup(id)
	if j == nil {
		return agentPoll{State: "error", Error: "任务已过期或不存在", Pinned: agentPin}
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	p := j.out
	p.Logs = append([]string(nil), p.Logs...)
	if j.ctx.Err() != nil && p.State == "running" {
		p.Call = nil
		p.Status = "停止并释放资源"
	}
	return p
}
func (q *agentJobs) reply(id, callID string, v map[string]any) agentAck {
	j := q.lookup(id)
	if j == nil {
		return agentAck{Error: "任务已失效"}
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	c := j.out.Call
	if j.ctx.Err() != nil || j.out.State != "running" || c == nil || c.ID != callID || j.answer == nil {
		return agentAck{Error: "工具请求已失效，禁止重复提交"}
	}
	ok, _ := v["ok"].(bool)
	approved, _ := v["approved"].(bool)
	if ok && !c.ReadOnly && !approved {
		return agentAck{Error: "缺少本次操作的用户确认"}
	}
	if data, err := json.Marshal(v); err != nil || len(data) > 320<<10 || agentHasCredential(data, j.in.Key) {
		v = map[string]any{"ok": false, "error": "结果超限或含敏感信息，已阻止返回给模型，请缩小读取范围并核实状态"}
		ok = false
	}
	if ok {
		j.out.Completed++
		j.updateLocked("应用已返回结果：" + c.Name)
	} else {
		j.out.Blocked++
		j.updateLocked("应用拒绝或未完成：" + c.Name)
	}
	j.answer <- v
	j.answer = nil
	j.out.Call = nil
	return agentAck{OK: true}
}
func (q *agentJobs) cancel(id string) agentAck {
	j := q.lookup(id)
	if j == nil {
		return agentAck{Error: "任务已失效"}
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.out.State == "running" {
		j.cancel()
		j.out.Call = nil
		j.updateLocked("停止并释放资源")
	}
	return agentAck{OK: true}
}
func (q *agentJobs) close() {
	q.mu.Lock()
	q.closed = true
	for _, j := range q.jobs {
		j.cancel()
	}
	q.mu.Unlock()
	q.wg.Wait()
}
