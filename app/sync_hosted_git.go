package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// Contents APIs create real Git commits while avoiding a local CLI, arbitrary
// remotes, credential helpers, shell execution and pushes of unrelated history.
// Only a single file at the repository root can be read or updated.
const hostedSnapshotFile = "inkstone-vault.json"

var hostedRepoPath = regexp.MustCompile("^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,100}/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,100}$")
var hostedGitBranch = regexp.MustCompile("^[A-Za-z0-9_][A-Za-z0-9_./-]{0,159}$")
var hostedGitToken = regexp.MustCompile("^[!-~]{1,512}$")

type hostedRemote struct {
	client                              *http.Client
	ctx                                 context.Context
	provider, base, repo, token, branch string
	branchHead                          string
}
type hostedFile struct {
	Type     string
	Path     string
	SHA      string
	Encoding string
	Content  string
	Size     int
}

func parseHostedRepo(provider, input string) (string, string, error) {
	var site, api string
	switch provider {
	case "github":
		site, api = "github.com", "https://api.github.com/repos/"
	case "gitee":
		site, api = "gitee.com", "https://gitee.com/api/v5/repos/"
	default:
		return "", "", errors.New("请选择 GitHub 或 Gitee。")
	}
	s := strings.TrimSpace(input)
	if len(s) > 400 || strings.ContainsAny(s, "?#@:%\\") && !strings.HasPrefix(s, "https://"+site+"/") {
		return "", "", errors.New("请填写「所有者/仓库名」，不要在地址里填令牌。")
	}
	s = strings.TrimPrefix(s, "https://"+site+"/")
	s = strings.TrimSuffix(strings.TrimSuffix(s, "/"), ".git")
	if !hostedRepoPath.MatchString(s) || strings.Contains(s, "..") || strings.HasSuffix(s, ".") {
		return "", "", errors.New("请选择对应平台，填写「所有者/仓库名」或该平台的 HTTPS 仓库地址。")
	}
	return api + s, s, nil
}
func validHostedBranch(s string) bool {
	return hostedGitBranch.MatchString(s) && !strings.Contains(s, "..") && !strings.Contains(s, "//") && !strings.Contains(s, "/.") && !strings.HasSuffix(s, ".") && !strings.HasSuffix(s, "/") && !strings.HasSuffix(s, ".lock")
}
func hostedStatusError(status int) error {
	detail := "请检查仓库、分支及令牌权限。"
	switch status {
	case 401, 403:
		detail = "认证或权限不足。请使用此私有仓库的读写令牌，检查组织授权、分支保护和 API 限额。"
	case 404:
		detail = "仓库、分支不存在或令牌无权访问。请先创建私有仓库并用 README 初始化一个分支。"
	case 409, 412, 422:
		detail = "远端版本变化或分支不允许提交。未强制覆盖，请重新拉取并检查分支。"
	case 413:
		detail = "快照超过平台单文件限制，请减少附件或改用对象存储。"
	case 429:
		detail = "请求达到平台限额，请稍后再试。"
	}
	if status >= 300 && status < 400 {
		detail = "为保护令牌，已拒绝跳转。请直接填写当前仓库地址。"
	}
	e := fmt.Errorf("Git 托管服务（HTTP %d）：%s", status, detail)
	if status == 429 || status == 502 || status == 503 || status == 504 {
		return syncTemporary{e}
	}
	return e
}

// All URLs derive from two fixed HTTPS API origins. Ignore response URLs.
// Gitee Open API v5 documents access_token in the GET query and in the JSON
// body for writes. These requests never follow redirects or log the URL.
func (g hostedRemote) call(method, suffix string, query url.Values, body map[string]string, limit int64, allowMissing bool) ([]byte, bool, error) {
	if query == nil {
		query = url.Values{}
	}
	if g.provider == "gitee" {
		if method == "GET" {
			query.Set("access_token", g.token)
		} else {
			body["access_token"] = g.token
		}
	}
	rawURL := g.base + suffix
	if len(query) > 0 {
		rawURL += "?" + query.Encode()
	}
	var encoded []byte
	if body != nil {
		var err error
		encoded, err = json.Marshal(body)
		if err != nil {
			return nil, false, errors.New("不能编码远端版本。")
		}
	}
	req, err := http.NewRequestWithContext(g.ctx, method, rawURL, bytes.NewReader(encoded))
	if err != nil {
		return nil, false, errors.New("无法创建远端版本请求。")
	}
	req.Header.Set("User-Agent", "Inkstone-Desktop")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Cache-Control", "no-store")
	if g.provider == "github" {
		req.Header.Set("Authorization", "Bearer "+g.token)
		req.Header.Set("Accept", "application/vnd.github+json")
		if method == "GET" && strings.HasPrefix(suffix, "/contents/") {
			req.Header.Set("Accept", "application/vnd.github.object+json")
		}
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := g.client.Do(req)
	if err != nil {
		return nil, false, syncTransportError(err)
	}
	defer resp.Body.Close()
	if allowMissing && resp.StatusCode == 404 {
		return nil, true, nil
	}
	if resp.StatusCode != 200 && resp.StatusCode != 201 {
		return nil, false, hostedStatusError(resp.StatusCode)
	}
	data, err := inkReadLimit(resp.Body, limit)
	if err != nil {
		return nil, false, errors.New("Git 托管服务返回数据过大或不完整；若正在提交，请先拉取确认。")
	}
	return data, false, nil
}
func (g *hostedRemote) verifyPrivate(requireDefault bool) error {
	data, _, err := g.call("GET", "", nil, nil, 1<<20, false)
	if err != nil {
		return err
	}
	var meta struct {
		Private       bool
		Public        bool
		Visibility    string
		FullName      string `json:"full_name"`
		Path          string
		Namespace     struct{ Path string }
		DefaultBranch string `json:"default_branch"`
	}
	if json.Unmarshal(data, &meta) != nil || !meta.Private || meta.Public || meta.Visibility != "" && meta.Visibility != "private" {
		return errors.New("未确认这是私有仓库。砚记拒绝向公开仓库或可见性未知的仓库同步。")
	}
	if !strings.EqualFold(meta.FullName, g.repo) && !(g.provider == "gitee" && strings.EqualFold(meta.Namespace.Path+"/"+meta.Path, g.repo)) {
		return errors.New("平台返回的仓库与填写的目标不符，请检查所有者和仓库名。")
	}
	if g.branch == "" {
		g.branch = meta.DefaultBranch
	}
	if requireDefault && g.branch != meta.DefaultBranch {
		return errors.New("默认分支已改变，未读取或覆盖其他分支。请重新确认分支与凭据。")
	}
	if !validHostedBranch(g.branch) {
		return errors.New("请使用已初始化的私有仓库；分支名仅支持字母、数字、下划线、点、连字符和斜杠。")
	}
	// A missing branch is not equivalent to a new snapshot on an existing branch.
	data, _, err = g.call("GET", "/branches/"+url.PathEscape(g.branch), nil, nil, 2<<20, false)
	if err != nil {
		return err
	}
	var b struct {
		Name   string
		Commit struct{ SHA string }
	}
	if json.Unmarshal(data, &b) != nil || b.Name != g.branch {
		return errors.New("未能确认分支。请检查拼写，或先在平台用 README 初始化仓库。")
	}
	g.branchHead = b.Commit.SHA
	return nil
}

func (g hostedRemote) file() (hostedFile, bool, error) {
	data, missing, err := g.call("GET", "/contents/"+hostedSnapshotFile, url.Values{"ref": {g.branch}}, nil, 76<<20, true)
	var f hostedFile
	if err != nil || missing {
		return f, missing, err
	}
	if json.Unmarshal(data, &f) != nil || f.Type != "file" || f.Path != hostedSnapshotFile || !gitObjectID.MatchString(f.SHA) || f.Size < 0 || f.Size > maxSyncSnapshot {
		return f, false, errors.New("远端目标不是普通快照文件，或超过 48 MiB。未执行任何覆盖。")
	}
	return f, false, nil
}
func hostedBlobID(raw []byte) string {
	return gitObjectHash(fmt.Appendf(nil, "blob %d\x00", len(raw)), raw)
}
func (g hostedRemote) read(f hostedFile) (string, error) {
	if f.Content == "" || f.Encoding == "none" {
		// Large GitHub contents responses return metadata only. Fetch exactly the
		// previously inspected blob instead of following an expiring download URL.
		data, _, err := g.call("GET", "/git/blobs/"+f.SHA, nil, nil, 76<<20, false)
		if err != nil {
			return "", err
		}
		var blob hostedFile
		if json.Unmarshal(data, &blob) != nil || blob.SHA != f.SHA {
			return "", errors.New("远端文件版本校验失败，请重新拉取。")
		}
		f = blob
	}
	if f.Encoding != "base64" || len(f.Content) > 72<<20 {
		return "", errors.New("远端文件编码不受支持或太大。")
	}
	raw, err := base64.StdEncoding.DecodeString(f.Content)
	if err != nil || len(raw) > maxSyncSnapshot || hostedBlobID(raw) != f.SHA {
		return "", errors.New("远端文件未通过 Git 对象校验或超过 48 MiB。")
	}
	s := string(raw)
	if err := validateSyncSnapshot(s); err != nil {
		return "", err
	}
	return s, nil
}
func runInkHostedGit(parent context.Context, client *http.Client, q inkSyncRequest) (inkSyncReply, error) {
	var result inkSyncReply
	api, repo, err := parseHostedRepo(q.Provider, q.Endpoint)
	if err != nil {
		return result, err
	}
	if !hostedGitToken.MatchString(q.Token) {
		return result, errors.New("请填写此平台的私有仓库访问令牌，不要填写登录密码。")
	}
	switch q.Action {
	case "check", "pull":
	case "push":
		if err := validateSyncSnapshot(q.Snapshot); err != nil {
			return result, err
		}
		if q.Revision != "" && !gitObjectID.MatchString(q.Revision) {
			return result, errors.New("Git 版本号无效，请重新拉取。")
		}
	default:
		return result, errors.New("不支持的远端 Git 操作。")
	}
	ctx, cancel := context.WithTimeout(parent, 75*time.Second)
	defer cancel()
	safe := syncProviderClient(client, q.Provider)
	g := hostedRemote{client: safe, ctx: ctx, provider: q.Provider, base: api, repo: repo, token: q.Token, branch: q.Branch}
	if err = g.verifyPrivate(q.defaultBranch); err != nil {
		return result, err
	}
	result.Branch = g.branch
	f, missing, err := g.file()
	if err != nil {
		return result, err
	}
	if q.Action != "push" {
		if missing {
			result.Missing = true
			result.Info = "私有仓库与分支可访问，未找到旧版快照。本次未写入文件。"
			return result, nil
		}
		if q.Action == "check" {
			result.Info = "私有仓库与分支可访问，已有文件。请拉取快照并确认合并。"
			return result, nil
		}
		result.Snapshot, err = g.read(f)
		result.Revision = f.SHA
		return result, err
	}
	if missing && q.Revision != "" || !missing && f.SHA != q.Revision {
		return result, errors.New("已有文件或远端版本已改变。请先拉取并确认合并，未强制覆盖。")
	}
	raw := []byte(q.Snapshot)
	digest := hostedBlobID(raw)
	if !missing && digest == f.SHA {
		result.Revision = digest
		result.Unchanged = true
		return result, nil
	}
	method := "PUT"
	body := map[string]string{"branch": g.branch, "message": cleanInkGitMessage(q.Message), "content": base64.StdEncoding.EncodeToString(raw)}
	if !missing {
		body["sha"] = f.SHA
	} else if q.Provider == "gitee" {
		method = "POST"
	}
	data, _, err := g.call(method, "/contents/"+hostedSnapshotFile, nil, body, 2<<20, false)
	if err != nil {
		return result, err
	}
	var receipt struct {
		Commit  struct{ SHA string }
		Content struct{ SHA string }
	}
	if json.Unmarshal(data, &receipt) != nil || !gitObjectID.MatchString(receipt.Commit.SHA) || receipt.Content.SHA != "" && receipt.Content.SHA != digest {
		return result, errors.New("未能确认平台返回的 Git 提交，请先重新拉取检查，不要重复提交。")
	}
	result.Commit = receipt.Commit.SHA
	result.Revision = digest
	return result, nil
}
