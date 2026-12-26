// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	c "inkstone/synccore"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

var errGitForbidden = errors.New("Git write forbidden")
var gitRepo = regexp.MustCompile("^/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$")
var gitBlob = regexp.MustCompile("^([0-9a-f]{40}|[0-9a-f]{64})$")
var gitBranch = regexp.MustCompile("^[A-Za-z0-9_-][A-Za-z0-9_./-]{0,159}$")

const gitDir = "inkstone-v3/"

type PrivateGit struct {
	provider, repo, branch, api, token string
	http                               *http.Client
	write                              bool
}
type gitEntry struct {
	Type, Name, Path, SHA, Encoding, Content string
	Size                                     int64
}

func NewPrivateGit(ctx context.Context, provider, endpoint, token, der string, write bool) (*PrivateGit, error) {
	u, e := url.Parse(endpoint)
	if e != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawPath != "" || !gitRepo.MatchString(u.Path) || strings.HasSuffix(u.Path, ".git") || strings.Contains(u.Path, "..") || len(token) < 8 || len(token) > 1024 || strings.ContainsAny(token, " \r\n\t") {
		return nil, c.ErrUnsupported
	}
	api := "https://" + u.Host + "/api/v1/repos"
	switch provider {
	case "github":
		if u.Host != "github.com" || der != "" {
			return nil, c.ErrUnsupported
		}
		api = "https://api.github.com/repos"
	case "gitea", "forgejo":
		if strings.EqualFold(u.Hostname(), "github.com") || strings.EqualFold(u.Hostname(), "api.github.com") {
			return nil, c.ErrUnsupported
		}
	default:
		return nil, c.ErrUnsupported
	}
	cli, e := secureClient(der)
	if e != nil {
		return nil, e
	}
	g := &PrivateGit{provider: provider, repo: u.Path[1:], api: api + u.Path, token: token, http: cli, write: write}
	if e = g.private(ctx); e != nil {
		g.Close()
		return nil, e
	}
	return g, nil
}
func (g *PrivateGit) Close() { g.http.CloseIdleConnections() }
func (g *PrivateGit) request(ctx context.Context, method, path string, payload any, result any) error {
	var body io.Reader
	if payload != nil {
		b, e := json.Marshal(payload)
		if e != nil {
			return e
		}
		body = bytes.NewReader(b)
	}
	r, e := http.NewRequestWithContext(ctx, method, g.api+path, body)
	if e != nil {
		return e
	}
	if g.provider == "github" {
		r.Header.Set("Authorization", "Bearer "+g.token)
		r.Header.Set("Accept", "application/vnd.github+json")
	} else {
		r.Header.Set("Authorization", "token "+g.token)
	}
	r.Header.Set("Content-Type", "application/json")
	res, e := g.http.Do(r)
	if e != nil {
		return e
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case 200, 201:
	case 401:
		return ErrAccess
	case 403:
		return errors.Join(ErrAccess, errGitForbidden)
	case 404:
		return c.ErrNotFound
	case 409, 412, 422:
		if method != "GET" {
			return c.ErrPrecondition
		}
		return c.ErrUnsupported
	default:
		return c.ErrUnsupported
	}
	if res.Header.Get("Link") != "" {
		return c.ErrIntegrity
	}
	return json.NewDecoder(io.LimitReader(res.Body, 46<<20)).Decode(result)
}
func (g *PrivateGit) private(ctx context.Context) error {
	var m struct {
		Private          bool
		FullName         string `json:"full_name"`
		Branch           string `json:"default_branch"`
		Archived, Mirror bool
	}
	if e := g.request(ctx, "GET", "", nil, &m); e != nil {
		return e
	}
	if !m.Private || !strings.EqualFold(m.FullName, g.repo) || !gitBranch.MatchString(m.Branch) || strings.Contains(m.Branch, "..") || g.branch != "" && g.branch != m.Branch || g.write && (m.Archived || m.Mirror) {
		return c.ErrUnsupported
	}
	if g.branch=="" {g.branch=m.Branch} // set once during construction; thereafter concurrent operations only read it
	return nil
}
func (g *PrivateGit) route(k string) string {
	return "/contents/" + strings.TrimSuffix(gitDir+k, "/") + "?ref=" + url.QueryEscape(g.branch)
}
func (g *PrivateGit) List(ctx context.Context, prefix string) ([]string, error) {
	if _, e := listDir(prefix); e != nil {
		return nil, e
	}
	if e:=g.private(ctx);e!=nil{return nil,e}
 var entries []gitEntry
 e := g.request(ctx, "GET", g.route(prefix), nil, &entries)
	if errors.Is(e, c.ErrNotFound) {
		return []string{}, nil
	}
	if e != nil {
		return nil, e
	}
	if len(entries) >= 1000 || entries == nil {
		return nil, c.ErrIntegrity
	}
	result := make([]string, 0, len(entries))
	seen := map[string]bool{}
	for _, v := range entries {
		if !validSegment(v.Name) || v.Path != gitDir+prefix+v.Name || v.Type != "file" && !(prefix == "" && v.Type == "dir") || seen[v.Name] {
			return nil, c.ErrIntegrity
		}
		seen[v.Name] = true
		result = append(result, prefix+v.Name)
	}
	return result, nil
}
func (g *PrivateGit) Get(ctx context.Context, k string) (io.ReadCloser, c.ObjectInfo, error) {
	var zero c.ObjectInfo
	if !validKey(k) {
		return nil, zero, c.ErrIntegrity
	}
	if e:=g.private(ctx);e!=nil{return nil,zero,e}
 var v gitEntry
 if e := g.request(ctx, "GET", g.route(k), nil, &v); e != nil {
		return nil, zero, e
	}
	if v.Path != gitDir+k || v.Type != "file" || v.Size < 0 || v.Size > 32<<20 || !gitBlob.MatchString(v.SHA) {
		return nil, zero, c.ErrIntegrity
	}
	if v.Encoding != "base64" || v.Content == "" && v.Size > 0 {
		var blob gitEntry
		if e := g.request(ctx, "GET", "/git/blobs/"+v.SHA, nil, &blob); e != nil {
			return nil, zero, e
		}
		if blob.SHA != v.SHA || blob.Encoding != "base64" || blob.Size != v.Size {
			return nil, zero, c.ErrIntegrity
		}
		v.Content = blob.Content
	}
	data, e := base64.StdEncoding.DecodeString(v.Content)
	if e != nil || int64(len(data)) != v.Size {
		return nil, zero, c.ErrIntegrity
	}
	return io.NopCloser(bytes.NewReader(data)), c.ObjectInfo{Validator: v.SHA, Size: v.Size}, nil
}
func (g *PrivateGit) Put(ctx context.Context, k string, r io.Reader, n int64, expected *string) (c.ObjectInfo, error) {
	var zero c.ObjectInfo
	if !g.write || !validKey(k) || n < 0 || n > 32<<20 || expected == nil {
		return zero, c.ErrUnsupported
	}
	if *expected != "" && !gitBlob.MatchString(*expected) {
		return zero, c.ErrIntegrity
	}
	data, e := io.ReadAll(io.LimitReader(r, n+1))
	if e != nil || int64(len(data)) != n {
		return zero, c.ErrIntegrity
	}
	if e = g.private(ctx); e != nil {
		return zero, e
	}
	method := "PUT"
	obj := map[string]any{"message": "Inkstone sync", "branch": g.branch, "content": base64.StdEncoding.EncodeToString(data)}
	if *expected != "" {
		obj["sha"] = *expected
	} else if g.provider != "github" {
		method = "POST"
	}
	var out struct{ Content gitEntry }
	if e = g.request(ctx, method, "/contents/"+gitDir+k, obj, &out); e != nil {
		if errors.Is(e,c.ErrPrecondition) || ((g.provider=="forgejo" || g.provider=="gitea") && errors.Is(e,errGitForbidden)){
   // Both upstream Git hosts can reject a concurrent Git pre-receive old-value mismatch with 403.
   // Do not retry the write or classify a generic denial as concurrency. Independently confirm the winner's path and changed SHA.
   f, info, err := g.Get(ctx, k)
			if err == nil {
				f.Close()
				if info.Validator != *expected {
					return zero, c.ErrPrecondition
				}
			}
			if errors.Is(e,ErrAccess){return zero,ErrAccess};return zero,c.ErrUnsupported
  }
  return zero,e
 }
 if !gitBlob.MatchString(out.Content.SHA) || out.Content.Path != gitDir+k {
		return zero, c.ErrIntegrity
	}
	return c.ObjectInfo{Validator: out.Content.SHA, Size: n}, nil
}
