// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"context"
	"encoding/base64"
	"errors"
	c "inkstone/synccore"
	"net/url"
	"strings"
)

// All entries are previously independently hashed immutable data objects only.
// No method here mutates or removes an existing path or force-updates a ref.
type GitObject struct {
	Path  string
	Bytes []byte
}

func (g *PrivateGit) PutObjectBatch(ctx context.Context, objects []GitObject) error {
	if !g.write || len(objects) < 1 || len(objects) > 3 {
		return c.ErrUnsupported
	}
	seen := map[string]bool{}
	total := 0
	for _, x := range objects {
		if !strings.HasPrefix(x.Path, "objects/") || len(x.Path) != len("objects/")+64 || !validKey(x.Path) || seen[x.Path] || len(x.Bytes) > 2*1024*1024+64 {
			return c.ErrIntegrity
		}
		seen[x.Path] = true
		total += len(x.Bytes)
	}
	if total > 6*1024*1024+192 {
		return c.ErrIntegrity
	}
	if err := g.private(ctx); err != nil {
		return err
	}
	const message = "Inkstone sync · attachment blocks"
	if g.provider != "github" {
		fs := make([]map[string]string, 0, len(objects))
		for _, x := range objects {
			fs = append(fs, map[string]string{"operation": "create", "path": gitDir + x.Path, "content": base64.StdEncoding.EncodeToString(x.Bytes)})
		}
		var out struct {
			Commit struct {
				SHA string `json:"sha"`
			} `json:"commit"`
		}
		if e := g.request(ctx, "POST", "/contents", map[string]any{"message": message, "branch": g.branch, "files": fs}, &out); e != nil {
			return e
		}
		if !gitBlob.MatchString(out.Commit.SHA) {
			return c.ErrIntegrity
		}
		return nil
	}
	// GitHub supports a multi-file commit through its Git data API instead of Contents/PUT.
	// Verify absence against a pinned parent. A competing commit makes force:false fail rather than replacing its changes.
	var head struct {
		Ref    string
		Object struct{ Type, SHA string }
	}
	branch := "heads/" + g.branch
	if e := g.request(ctx, "GET", "/git/ref/"+branch, nil, &head); e != nil {
		return e
	}
	if head.Ref != "refs/"+branch || head.Object.Type != "commit" || !gitBlob.MatchString(head.Object.SHA) {
		return c.ErrIntegrity
	}
	var parent struct {
		SHA  string
		Tree struct{ SHA string }
	}
	if e := g.request(ctx, "GET", "/git/commits/"+head.Object.SHA, nil, &parent); e != nil {
		return e
	}
	if parent.SHA != head.Object.SHA || !gitBlob.MatchString(parent.Tree.SHA) {
		return c.ErrIntegrity
	}
	var tree []map[string]string
	for _, x := range objects {
		var previous gitEntry
		e := g.request(ctx, "GET", "/contents/"+gitDir+x.Path+"?ref="+url.QueryEscape(head.Object.SHA), nil, &previous)
		if e == nil {
			return c.ErrPrecondition
		}
		if !errors.Is(e, c.ErrNotFound) {
			return e
		}
		var b struct{ SHA string }
		if e = g.request(ctx, "POST", "/git/blobs", map[string]string{"encoding": "base64", "content": base64.StdEncoding.EncodeToString(x.Bytes)}, &b); e != nil {
			return e
		}
		if !gitBlob.MatchString(b.SHA) {
			return c.ErrIntegrity
		}
		tree = append(tree, map[string]string{"path": gitDir + x.Path, "mode": "100644", "type": "blob", "sha": b.SHA})
	}
	var built struct{ SHA string }
	if e := g.request(ctx, "POST", "/git/trees", map[string]any{"base_tree": parent.Tree.SHA, "tree": tree}, &built); e != nil {
		return e
	}
	if !gitBlob.MatchString(built.SHA) {
		return c.ErrIntegrity
	}
	var commit struct{ SHA string }
	if e := g.request(ctx, "POST", "/git/commits", map[string]any{"message": message, "tree": built.SHA, "parents": []string{head.Object.SHA}}, &commit); e != nil {
		return e
	}
	if !gitBlob.MatchString(commit.SHA) {
		return c.ErrIntegrity
	}
	if e := g.private(ctx); e != nil {
		return e
	}
	var result struct {
		Ref    string
		Object struct{ SHA string }
	}
	if e := g.request(ctx, "PATCH", "/git/refs/"+branch, map[string]any{"sha": commit.SHA, "force": false}, &result); e != nil {
		return e
	}
	if result.Ref != "refs/"+branch || result.Object.SHA != commit.SHA {
		return c.ErrIntegrity
	}
	return nil
}
