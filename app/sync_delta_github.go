package main

// GitHub Git Data API: stage Git blobs, write the complete allowlisted
// subtree, create one commit and fast-forward the chosen branch (force=false).
// This deliberately doesn't use the per-file Contents API to publish v2.
import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
)

const deltaHubDir = "inkstone-v2"

type deltaHub struct {
	g                            hostedRemote
	head, tree, subtree, message string
	files                        map[string]string
	rootFiles                    map[string]deltaHubEntry
	requireDefault               bool
}
type deltaHubEntry struct {
	Path string `json:"path"`
	Mode string `json:"mode"`
	Kind string `json:"type"`
	SHA  string `json:"sha"`
}

func openDeltaHub(ctx context.Context, client *http.Client, q inkSyncRequest) (*deltaHub, error) {
	if q.Provider != "github" || !hostedGitToken.MatchString(q.Token) {
		return nil, errors.New("请填写 GitHub 私有仓库访问令牌。")
	}
	api, repo, e := parseHostedRepo("github", q.Endpoint)
	if e != nil {
		return nil, e
	}
	c := syncProviderClient(client, q.Provider)
	h := &deltaHub{g: hostedRemote{client: c, ctx: ctx, provider: "github", base: api, repo: repo, token: q.Token, branch: q.Branch}, files: map[string]string{}, message: q.Message}
	h.requireDefault = q.defaultBranch || q.UseStored && q.Branch == ""
	h.rootFiles = map[string]deltaHubEntry{}
	if e = h.g.verifyPrivate(h.requireDefault); e != nil {
		return nil, e
	}
	h.head = h.g.branchHead
	if !gitObjectID.MatchString(h.head) {
		return nil, errors.New("GitHub 未返回可验证的分支版本。未写入仓库。")
	}
	h.tree, e = h.commitTree(h.head, "")
	if e != nil {
		return nil, e
	}
	root, e := h.entries(h.tree)
	if e != nil {
		return nil, e
	}
	for _, x := range root {
		if strings.EqualFold(x.Path, deltaHubDir) {
			if x.Path != deltaHubDir || x.Kind != "tree" || x.Mode != "040000" || h.subtree != "" {
				return nil, errDeltaInvalid
			}
			h.subtree = x.SHA
		} else {
			if x.Path == "" || h.rootFiles[x.Path].Path != "" {
				return nil, errDeltaInvalid
			}
			h.rootFiles[x.Path] = x
		}
	}
	if h.subtree != "" {
		files, e := h.entries(h.subtree)
		if e != nil {
			return nil, e
		}
		for _, x := range files {
			if !deltaTreeKey.MatchString(x.Path) || x.Mode != "100644" || x.Kind != "blob" || h.files[x.Path] != "" {
				return nil, errors.New("GitHub 增量目录含非砚记文件，已停止以免覆盖。")
			}
			h.files[x.Path] = x.SHA
		}
		if h.files[deltaName] == "" {
			return nil, errDeltaInvalid
		}
	}
	return h, nil
}
func (h *deltaHub) commitTree(id, parent string) (string, error) {
	if !gitObjectID.MatchString(id) {
		return "", errDeltaInvalid
	}
	b, _, e := h.g.call("GET", "/git/commits/"+id, nil, nil, 2<<20, false)
	if e != nil {
		return "", e
	}
	var v struct {
		SHA     string
		Tree    struct{ SHA string }
		Parents []struct{ SHA string }
	}
	if json.Unmarshal(b, &v) != nil || v.SHA != id || !gitObjectID.MatchString(v.Tree.SHA) || parent != "" && (len(v.Parents) != 1 || v.Parents[0].SHA != parent) {
		return "", errDeltaInvalid
	}
	return v.Tree.SHA, nil
}
func (h *deltaHub) entries(id string) ([]deltaHubEntry, error) {
	if !gitObjectID.MatchString(id) {
		return nil, errDeltaInvalid
	}
	b, _, e := h.g.call("GET", "/git/trees/"+id, nil, nil, 32<<20, false)
	if e != nil {
		return nil, e
	}
	var v struct {
		SHA       string
		Tree      []deltaHubEntry
		Truncated bool
	}
	if json.Unmarshal(b, &v) != nil || v.SHA != id || v.Truncated || v.Tree == nil {
		return nil, errDeltaInvalid
	}
	for _, x := range v.Tree {
		if !gitObjectID.MatchString(x.SHA) {
			return nil, errDeltaInvalid
		}
	}
	return v.Tree, nil
}
func (h *deltaHub) get(name string, limit int64) ([]byte, string, bool, error) {
	if !deltaTreeKey.MatchString(name) {
		return nil, "", false, errDeltaInvalid
	}
	id := h.files[name]
	if id == "" {
		return nil, "", true, nil
	}
	blob, _, e := h.g.call("GET", "/git/blobs/"+id, nil, nil, (limit*3)/2+4096, false)
	if e != nil {
		return nil, "", false, e
	}
	var file hostedFile
	if json.Unmarshal(blob, &file) != nil || file.SHA != id || file.Encoding != "base64" || file.Size < 0 || int64(file.Size) > limit {
		return nil, "", false, errDeltaInvalid
	}
	b, e := base64.StdEncoding.DecodeString(file.Content)
	if e != nil || len(b) != file.Size || hostedBlobID(b) != id {
		return nil, "", false, errDeltaInvalid
	}
	return b, h.head, false, nil
}
func (h *deltaHub) write(method, path string, value any) (string, error) {
	b, e := json.Marshal(value)
	if e != nil {
		return "", errDeltaInvalid
	}
	req, e := http.NewRequestWithContext(h.g.ctx, method, h.g.base+path, bytes.NewReader(b))
	if e != nil {
		return "", errDeltaInvalid
	}
	req.Header.Set("Authorization", "Bearer "+h.g.token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Inkstone-Desktop")
	req.Header.Set("Accept", "application/vnd.github+json")
	r, e := h.g.client.Do(req)
	if e != nil {
		return "", syncTransportError(e)
	}
	defer r.Body.Close()
	if r.StatusCode != 200 && r.StatusCode != 201 {
		return "", hostedStatusError(r.StatusCode)
	}
	result, e := inkReadLimit(r.Body, 32<<20)
	if e != nil {
		return "", errDeltaInvalid
	}
	var out struct {
		SHA    string
		Ref    string
		Object struct{ SHA string }
	}
	if json.Unmarshal(result, &out) != nil {
		return "", errDeltaInvalid
	}
	if method == "PATCH" {
		if out.Ref != "refs/heads/"+h.g.branch {
			return "", errDeltaInvalid
		}
		out.SHA = out.Object.SHA
	}
	if !gitObjectID.MatchString(out.SHA) {
		return "", errDeltaInvalid
	}
	return out.SHA, nil
}
func (h *deltaHub) put(name string, b []byte) (bool, error) {
	if !deltaTreeKey.MatchString(name) {
		return false, errDeltaInvalid
	}
	want := hostedBlobID(b)
	if h.files[name] == want {
		return false, nil
	}
	if h.files[name] != "" && name != deltaName && name != ".gitignore" && !strings.HasPrefix(name, "view-") {
		return false, errDeltaInvalid
	}
	id, e := h.write("POST", "/git/blobs", map[string]string{"content": base64.StdEncoding.EncodeToString(b), "encoding": "base64"})
	if e != nil {
		return false, e
	}
	if want != id {
		return false, errDeltaInvalid
	}
	h.files[name] = id
	return true, nil
}
func (h *deltaHub) publish(b []byte, version string) (string, error) {
	if version != "" && version != h.head || version == "" && h.files[deltaName] != "" {
		return "", errDeltaConflict
	}
	m, e := decodeDelta(b)
	if e != nil {
		return "", e
	}
	if _, e = h.put(".gitignore", []byte(deltaIgnore)); e != nil {
		return "", e
	}
	if _, e = h.put(deltaName, b); e != nil {
		return "", e
	}
	names := map[string]bool{deltaName: true, ".gitignore": true}
	for id, x := range m.Notes {
		names[deltaMD(id)] = true
		if !x.Deleted {
			names[deltaFile(x.Hash)] = true
		}
		for _, asset := range x.Assets {
			names[deltaAsset(asset)] = true
		}
	}
	entries := make([]deltaHubEntry, 0, len(names))
	for _, k := range deltaKeys(names) {
		sha := h.files[k]
		if !gitObjectID.MatchString(sha) {
			return "", errDeltaInvalid
		}
		entries = append(entries, deltaHubEntry{k, "100644", "blob", sha})
	}
	sub, e := h.write("POST", "/git/trees", map[string]any{"tree": entries})
	if e != nil {
		return "", e
	}
	root, e := h.write("POST", "/git/trees", map[string]any{"base_tree": h.tree, "tree": []deltaHubEntry{{deltaHubDir, "040000", "tree", sub}}})
	if e != nil {
		return "", e
	}
	// A service that truncated or rewrote an entry cannot publish a broken tree.
	verified, e := h.entries(sub)
	if e != nil || len(verified) != len(entries) {
		return "", errDeltaInvalid
	}
	for _, v := range verified {
		if !names[v.Path] || v.Kind != "blob" || v.Mode != "100644" || v.SHA != h.files[v.Path] {
			return "", errDeltaInvalid
		}
		delete(names, v.Path)
	}
	roots, e := h.entries(root)
	if e != nil {
		return "", e
	}
	// Verify the entire root we are about to publish, not only our subtree.
	// In particular, every pre-existing sibling must retain mode, kind and ID.
	if len(roots) != len(h.rootFiles)+1 {
		return "", errDeltaInvalid
	}
	seen := make(map[string]bool, len(roots))
	for _, v := range roots {
		if v.Path == "" || seen[v.Path] {
			return "", errDeltaInvalid
		}
		seen[v.Path] = true
		if v.Path == deltaHubDir {
			if v.Kind != "tree" || v.Mode != "040000" || v.SHA != sub {
				return "", errDeltaInvalid
			}
		} else if h.rootFiles[v.Path] != v {
			return "", errDeltaInvalid
		}
	}
	if !seen[deltaHubDir] {
		return "", errDeltaInvalid
	}
	msg := cleanInkGitMessage(h.message)
	if strings.TrimSpace(h.message) == "" {
		msg = "砚记 · 提交每篇笔记及所需附件"
	}
	commit, e := h.write("POST", "/git/commits", map[string]any{"message": msg, "tree": root, "parents": []string{h.head}})
	if e != nil {
		return "", e
	}
	check, e := h.commitTree(commit, h.head)
	if e != nil || check != root {
		return "", errDeltaInvalid
	}
	if e = h.g.verifyPrivate(h.requireDefault); e != nil {
		return "", e
	}
	if h.g.branchHead != h.head {
		return "", errDeltaConflict
	}
	updated, e := h.write("PATCH", "/git/refs/heads/"+url.PathEscape(h.g.branch), map[string]any{"sha": commit, "force": false})
	if e != nil {
		return "", e
	}
	if updated != commit || h.g.verifyPrivate(h.requireDefault) != nil || h.g.branchHead != commit {
		return "", errors.New("GitHub 分支未通过回读。未推进本机基线，请先拉取检查。")
	}
	h.head = commit
	return commit, nil
}
