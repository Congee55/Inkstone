package main

// Single-purpose, capability-gated bridge to the optional share worker.
// Never navigates the WebView, exposes arbitrary HTTP, reads a note from disk,
// or returns a stored secret. The only accepted route is a fixed HTTPS POST.
import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const shareRoute = "/api/inkstone/v1/share"
const shareLimit = 1 << 20

var shareHex = regexp.MustCompile("^[a-f0-9]{64}$")
var shareID = regexp.MustCompile("^[a-f0-9]{32}$")
var shareAlias = regexp.MustCompile("^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$")

type sharePayload struct {
	Action   string          `json:"action"`
	Scope    string          `json:"scope"`
	Version  string          `json:"version"`
	Title    string          `json:"title"`
	Markdown string          `json:"markdown"`
	Tree     json.RawMessage `json:"tree,omitempty"`
	Password string          `json:"password"`
	Brand    bool            `json:"brand"`
	ShowTime bool            `json:"showTime"`
	Days     int             `json:"days"`
	Alias    string          `json:"alias"`
	Offset   int             `json:"offset,omitempty"`
}
type shareRequest struct {
	Server    string       `json:"server"`
	Secret    string       `json:"secret"`
	Payload   sharePayload `json:"payload"`
	Confirmed bool         `json:"confirmed"`
	UseStored bool         `json:"useStored"`
}

func (shareRequest) String() string   { return "[private share request]" }
func (shareRequest) GoString() string { return "[private share request]" }

type shareItem struct {
	Scope     string `json:"scope"`
	ID        string `json:"id"`
	Version   string `json:"version"`
	Title     string `json:"title"`
	Alias     string `json:"alias"`
	Until     int64  `json:"until"`
	Published int64  `json:"published"`
	Views     int64  `json:"views"`
	Locked    bool   `json:"locked"`
}
type shareOutcome struct {
	Item    *shareItem  `json:"item"`
	Items   []shareItem `json:"items,omitempty"`
	More    bool        `json:"more,omitempty"`
	Revoked bool        `json:"revoked,omitempty"`
}
type shareReply struct {
	openURL string        // private; never serialized to the page
	Pending bool          `json:"pending,omitempty"`
	Result  *shareOutcome `json:"result,omitempty"`
	Error   string        `json:"error,omitempty"`
}

func shareAliasOK(s string) bool {
	return s == "" || shareAlias.MatchString(s) && !shareID.MatchString(s)
}
func shareItemOK(i *shareItem) bool {
	return i != nil && shareID.MatchString(i.ID) && shareID.MatchString(i.Version) && shareHex.MatchString(i.Scope) && shareAliasOK(i.Alias) &&
		i.Title != "" && utf8.RuneCountInString(i.Title) <= 160 && i.Published > 0 && i.Until >= 0 && i.Views >= 0
}
func shareRoot(raw string) (string, error) {
	u, err := aiWebURL(raw)
	if err != nil || u.RawPath != "" || u.Path != "" && u.Path != "/" || u.ForceQuery {
		return "", errors.New("请输入自己的分享服务 HTTPS 根地址。")
	}
	return "https://" + u.Host, nil
}
func shareWire(q shareRequest) (string, []byte, error) {
	root, err := shareRoot(q.Server)
	if err != nil {
		return "", nil, err
	}
	if !shareHex.MatchString(q.Secret) {
		return "", nil, errors.New("请填写分享服务专用的 64 位小写十六进制发布密钥。")
	}
	a := q.Payload
	bad := errors.New("分享操作或参数无效，请重新检查。")
	if !shareHex.MatchString(a.Scope) {
		return "", nil, bad
	}
	switch a.Action {
	case "list", "status":
		if a.Offset < 0 || a.Offset > 1000000 {
			return "", nil, bad
		}
		// Do not serialize a supplied note or reader password in a metadata query.
		a = sharePayload{Action: a.Action, Scope: a.Scope, Offset: a.Offset}
	case "revoke":
		if !q.Confirmed || !shareID.MatchString(a.Version) {
			return "", nil, bad
		}
		a = sharePayload{Action: a.Action, Scope: a.Scope, Version: a.Version}
	case "publish":
		if !q.Confirmed || a.Version != "" && !shareID.MatchString(a.Version) || !shareAliasOK(a.Alias) ||
			strings.TrimSpace(a.Title) == "" || utf8.RuneCountInString(a.Title) > 160 || strings.TrimSpace(a.Markdown) == "" ||
			len(a.Tree) < 2 || a.Tree[0] != '[' || a.Days != 0 && a.Days != 1 && a.Days != 7 && a.Days != 30 ||
			a.Password != "" && (utf8.RuneCountInString(a.Password) < 10 || utf8.RuneCountInString(a.Password) > 128) {
			return "", nil, bad
		}
	default:
		return "", nil, bad
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(a); err != nil {
		return "", nil, bad
	}
	if bytes.Contains(buf.Bytes(), []byte(q.Secret)) {
		return "", nil, errors.New("待发送内容包含发布密钥，已阻止操作。")
	}
	if buf.Len() > shareLimit {
		return "", nil, errors.New("分享文本超出 1 MiB，请改用离线副本。")
	}
	return root + shareRoute, buf.Bytes(), nil
}

func runShare(ctx context.Context, client *http.Client, q shareRequest) (*shareOutcome, error) {
	endpoint, body, err := shareWire(q)
	if err != nil {
		return nil, err
	}
	ts := fmt.Sprint(time.Now().UnixMilli())
	var nonce [16]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return nil, errors.New("无法生成安全请求编号。")
	}
	id := hex.EncodeToString(nonce[:])
	sum := sha256.Sum256(body)
	h := hmac.New(sha256.New, []byte(q.Secret))
	_, _ = fmt.Fprintf(h, "POST\n%s\n%s\n%s\n%x", endpoint, ts, id, sum)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, errors.New("分享地址无效。")
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Inkstone-v1 "+ts+":"+id+":"+hex.EncodeToString(h.Sum(nil)))
	safe := *client
	safe.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	r, err := safe.Do(req)
	if err != nil {
		return nil, errors.New(publicNetworkError(err, "连接分享服务失败，请检查地址及网络。操作结果不确定时，请先重新查询。"))
	}
	defer r.Body.Close()
	switch r.StatusCode {
	case 200:
	case 401, 403:
		return nil, errors.New("分享认证未通过，请核对专用密钥和系统时间。")
	case 409:
		return nil, errors.New("短地址已使用过，或分享版本、有效期已变化。请重新查询后检查地址。")
	case 413:
		return nil, errors.New("分享内容过长，请改用离线副本。")
	default:
		return nil, fmt.Errorf("分享服务返回 HTTP %d，请核对服务后重新查询。", r.StatusCode)
	}
	data, e := io.ReadAll(io.LimitReader(r.Body, 65537))
	invalid := errors.New("无法核实分享结果，请重新查询，勿重复提交。")
	if e != nil || len(data) > 65536 || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		return nil, invalid
	}
	var out shareOutcome
	var fields map[string]json.RawMessage
	if json.Unmarshal(data, &out) != nil || json.Unmarshal(data, &fields) != nil {
		return nil, invalid
	}
	a := q.Payload
	switch a.Action {
	case "list":
		if out.Items == nil || len(out.Items) > 30 {
			return nil, invalid
		}
		for _, i := range out.Items {
			if !shareItemOK(&i) {
				return nil, invalid
			}
		}
	case "revoke":
		if !out.Revoked {
			return nil, invalid
		}
	case "publish", "status":
		if fields["item"] == nil || out.Item != nil && (!shareItemOK(out.Item) || out.Item.Scope != a.Scope) {
			return nil, invalid
		}
		if a.Action == "publish" && (out.Item == nil || out.Item.Version == a.Version || out.Item.Title != a.Title || out.Item.Alias != a.Alias || a.Password != "" && !out.Item.Locked || a.Days > 0 && out.Item.Until <= out.Item.Published) {
			return nil, invalid
		}
	}
	return &out, nil
}

type shareTask struct {
	done  chan shareReply
	end   context.CancelFunc
	timer *time.Timer
}
type shareJobs struct {
	linkID, linkURL string
	linkUntil       time.Time
	mu              sync.Mutex
	id              string
	task            *shareTask
}

func (j *shareJobs) start(q shareRequest) (string, error) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.task != nil {
		return "", errors.New("上一项分享操作仍在进行。")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	id := rand.Text()
	t := &shareTask{done: make(chan shareReply, 1), end: cancel}
	t.timer = time.AfterFunc(45*time.Second, func() { j.cancel(id) })
	j.id, j.task = id, t
	j.linkID, j.linkURL = "", ""
	go func() {
		defer cancel()
		c := guardedPublicClient(networkManager, "web", 18*time.Second)
		defer c.CloseIdleConnections()
		out, err := runShare(ctx, c, q)
		reply := shareReply{Result: out}
		if err != nil {
			reply.Error = err.Error()
		} else if out.Item != nil && (q.Payload.Action == "publish" || q.Payload.Action == "status") {
			reply.openURL = sharePage(q.Server, out.Item)
		}
		t.done <- reply
	}()
	return id, nil
}
func (j *shareJobs) clear() {
	j.task.timer.Stop()
	j.task.end()
	j.id, j.task = "", nil
}
func (j *shareJobs) cancel(id string) bool {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.task == nil || j.id != id {
		return false
	}
	j.clear()
	return true
}
func (j *shareJobs) poll(id string) shareReply {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.task == nil || j.id != id {
		return shareReply{Error: "分享请求已过期，请重新查询。"}
	}
	select {
	case r := <-j.task.done:
		if r.openURL != "" {
			j.linkID, j.linkURL, j.linkUntil = id, r.openURL, time.Now().Add(3*time.Minute)
		}
		j.clear()
		return r
	default:
		return shareReply{Pending: true}
	}
}

// Never let a caller pass an arbitrary URL into the OS. The latest successful
// status/publish response grants a short-lived, UI-confirmed browser action.
func sharePage(server string, i *shareItem) string {
	u, e := aiWebURL(server)
	if e != nil || u.RawPath != "" || u.Path != "" && u.Path != "/" || !shareItemOK(i) || i.Until > 0 && i.Until <= time.Now().UnixMilli() {
		return ""
	}
	slug := i.Alias
	if slug == "" {
		slug = i.ID
	}
	return "https://" + u.Host + "/share/" + slug
}
func (j *shareJobs) page(id string) string {
	j.mu.Lock()
	defer j.mu.Unlock()
	if id == "" || id != j.linkID || time.Now().After(j.linkUntil) {
		return ""
	}
	return j.linkURL
}
