package main

// In-process transport fixture for the official GitHub Git Data request
// shapes, not a hosted account. The client still hashes actual Git blobs.
import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestDeltaT12GitHubRequests(t *testing.T) {
	head := strings.Repeat("1", 40)
	initial := strings.Repeat("2", 40)
	baseTree := []deltaHubEntry{{Path: "README.md", Kind: "blob", Mode: "100644", SHA: strings.Repeat("3", 40)}}
	trees := map[string][]deltaHubEntry{initial: baseTree}
	commits := map[string]string{head: initial}
	parent := map[string]string{}
	objects := map[string][]byte{}
	private := true
	fail := false
	dropBase := false
	switchDefault := false
	branch := "main"
	var patches, uploads, assets, seq int
	nextID := func() string { seq++; return fmt.Sprintf("%040x", seq) }
	client := &http.Client{Transport: inkTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Scheme != "https" || r.URL.Host != "api.github.com" || r.URL.RawQuery != "" || r.Header.Get("Authorization") != "Bearer "+deltaPrivate {
			t.Fatal("unauthorized target")
		}
		path, ok := strings.CutPrefix(r.URL.Path, "/repos/owner/repo")
		if !ok {
			t.Fatal("invalid destination")
		}
		reply := func(v any) (*http.Response, error) { return mockedInkResponse(200, string(deltaJSON(v))), nil }
		if path == "" {
			return reply(map[string]any{"default_branch": branch, "full_name": "owner/repo", "private": private})
		}
		if !private {
			t.Fatal("went beyond private check")
		}
		if r.Method == "GET" {
			if path == "/branches/main" {
				return reply(map[string]any{"name": "main", "commit": map[string]string{"sha": head}})
			}
			if id, ok := strings.CutPrefix(path, "/git/commits/"); ok {
				return reply(map[string]any{"sha": id, "tree": map[string]string{"sha": commits[id]}, "parents": []map[string]string{{"sha": parent[id]}}})
			}
			if id, ok := strings.CutPrefix(path, "/git/trees/"); ok {
				return reply(map[string]any{"sha": id, "tree": trees[id], "truncated": false})
			}
			if id, ok := strings.CutPrefix(path, "/git/blobs/"); ok {
				b := objects[id]
				return reply(map[string]any{"sha": id, "size": len(b), "encoding": "base64", "content": base64.StdEncoding.EncodeToString(b)})
			}
		}
		raw, e := io.ReadAll(r.Body)
		if e != nil || bytes.Contains(raw, []byte(deltaPrivate)) {
			t.Fatal("bad Git body")
		}
		var in struct {
			Content  string
			Encoding string
			Tree     json.RawMessage
			Parents  []string
			Base     string `json:"base_tree"`
			SHA      string
			Force    *bool
		}
		if json.Unmarshal(raw, &in) != nil {
			t.Fatal("bad JSON")
		}
		id := nextID()
		switch r.Method + " " + path {
		case "POST /git/blobs":
			b, e := base64.StdEncoding.DecodeString(in.Content)
			if e != nil || in.Encoding != "base64" || bytes.Contains(b, []byte(deltaPrivate)) || bytes.Contains(b, []byte("versions")) {
				t.Fatal("private metadata in repository")
			}
			id = hostedBlobID(b)
			objects[id] = b
			uploads++
			if bytes.Equal(b, []byte("same-content-asset")) {
				assets++
			}
		case "POST /git/trees":
			var entries []deltaHubEntry
			if json.Unmarshal(in.Tree, &entries) != nil || len(entries) == 0 {
				t.Fatal("no tree")
			}
			if in.Base != "" {
				if in.Base != commits[head] || len(entries) != 1 || entries[0].Path != deltaHubDir || entries[0].Kind != "tree" {
					t.Fatal("non-atomic subtree swap")
				}
				if !dropBase {
					entries = append(entries, baseTree...)
				}
			} else {
				for _, x := range entries {
					if !deltaTreeKey.MatchString(x.Path) || x.Kind != "blob" || objects[x.SHA] == nil {
						t.Fatal("unverified tree entry", x)
					}
				}
			}
			trees[id] = entries
		case "POST /git/commits":
			var root string
			if json.Unmarshal(in.Tree, &root) != nil || trees[root] == nil || len(in.Parents) != 1 || in.Parents[0] != head {
				t.Fatal("bad parent")
			}
			commits[id] = root
			if switchDefault {
				branch = "new-default"
			}
			parent[id] = head
		case "PATCH /git/refs/heads/main":
			if in.Force == nil || *in.Force || parent[in.SHA] != head {
				t.Fatal("not fast-forward only")
			}
			if fail {
				return mockedInkResponse(422, "reject "+deltaPrivate), nil
			}
			head = in.SHA
			patches++
			return reply(map[string]any{"ref": "refs/heads/main", "object": map[string]string{"sha": head}})
		default:
			t.Fatal("unexpected API request", r.Method, path)
		}
		return reply(map[string]string{"sha": id})
	})}
	d := deltaServiceFor(t, client)
	deltaFixture(t, d.store, 1, "初始", false, "1")
	q := inkSyncRequest{Provider: "github", Token: deltaPrivate, Branch: "main", VaultID: "vault-01", Endpoint: "owner/repo"}
	private = false
	if _, e := deltaSend(d, q); e == nil {
		t.Fatal("accepted public repository")
	}
	private = true
	first, e := deltaSend(d, q)
	if e != nil || first.Commit != head || patches != 1 || assets != 1 {
		t.Fatalf("first: %v %v", e, patches)
	}
	before := uploads
	deltaFixture(t, d.store, 2, "初始", false, "history")
	if a, e := deltaSend(d, q); e != nil || !a.Unchanged || uploads != before || patches != 1 {
		t.Fatal("history changed commit", e)
	}
	deltaFixture(t, d.store, 3, "有改", false, "second")
	next, e := deltaSend(d, q)
	if e != nil || next.Commit != head || patches != 2 || assets != 1 || uploads-before != 3 || next.Delta.Notes != 1 {
		t.Fatal("delta push", e, patches, uploads-before, assets)
	}
	t.Logf("GitHub request fixture: 1 note revision + 1 Markdown view + 1 manifest, 0 new attachments, single PATCH force=false, parent verified")
	q.Action = "delta-pull"
	result, e := d.run(context.Background(), q)
	if e != nil || len(result.Delta.Rows) != 0 {
		t.Fatal("unchanged pull", e)
	}
	deltaFixture(t, d.store, 4, "冲突", false, "3")
	fail = true
	old := head
	if _, e = deltaSend(d, q); e == nil || strings.Contains(e.Error(), deltaPrivate) || head != old {
		t.Fatal("ignored conditional refusal", e)
	}
	fail = false
	if _, e = deltaSend(d, q); e != nil || patches != 3 {
		t.Fatal("failed Git update advanced baseline", e)
	}

	// A rewritten root must not silently drop unrelated user files. A saved
	// default branch must still be the default at the publication boundary.
	deltaFixture(t, d.store, 5, "核对根目录", false, "4")
	old = head
	dropBase = true
	if _, e := deltaSend(d, q); e == nil || head != old || patches != 3 {
		t.Error("lost unrelated repository files", e)
	}
	dropBase = false
	switchDefault = true
	q.defaultBranch = true
	if _, e := deltaSend(d, q); e == nil || head != old || patches != 3 {
		t.Error("default branch changed during staging", e)
	}
}
