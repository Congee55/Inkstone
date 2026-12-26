// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"bytes"
	"context"
	"encoding/json"
	c "inkstone/synccore"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

var snapshotName = regexp.MustCompile("^ink-[0-9]{8}-[0-9]{6}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

type BackupPreview struct {
 VerifiedAt30 int64 `json:",omitempty"`
	Notes, Folders, Conflicts, Trash, VerifiedTitles int
	Titles                                           []string
}

func resolveArchive(d Request, id string) (Request, error) {
	if incID30.MatchString(id)&&d.Target==nil {d.poolID30=id;d.poolKey30=d.Key;d.Key="";return d,nil}
	if !snapshotName.MatchString(id) || d.Target != nil {
		return Request{}, c.ErrUnconfirmed
	}
	switch d.Provider {
	case "folder":
		if !filepath.IsAbs(d.Endpoint) || strings.HasPrefix(d.Endpoint, `\\`) {
			return Request{}, c.ErrUnsupported
		}
		dest := filepath.Join(d.Endpoint, id)
		canonical, e := filepath.EvalSymlinks(dest)
		if e != nil {
			return Request{}, e
		}
		parent, e := filepath.EvalSymlinks(d.Endpoint)
		if e != nil {
			return Request{}, e
		}
		checked := filepath.Join(parent, id)
		rel, e := filepath.Rel(checked, canonical)
		if e != nil || rel != "." {
			return Request{}, c.ErrIntegrity
		}
		info, e := os.Lstat(dest)
		if e != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return Request{}, c.ErrIntegrity
		}
		d.Endpoint = canonical
	case "s3":
		if d.Prefix == "" {
			return Request{}, c.ErrUnsupported
		}
		d.Prefix += "/" + id
	default:
		return Request{}, c.ErrUnsupported
	}
	return d, nil
}
func verifyReadOnlyArchive(ctx context.Context, backend c.Backend) error {
	mark, _, e := backend.Get(ctx, "meta/backup.json")
	if e != nil {
		return e
	}
	var receipt struct {
		Version  int
		Readonly bool
	}
	raw, e := io.ReadAll(io.LimitReader(mark, 2049))
	mark.Close()
	if e != nil || len(raw) > 2048 || json.Unmarshal(raw, &receipt) != nil || receipt.Version != 1 || !receipt.Readonly {
		return c.ErrIntegrity
	}
	return nil
}
func inspectSavedGeneration(ctx context.Context, root string, q Request) (out Reply, err error) {
	if !q.Confirm || !idRE.MatchString(q.Local) || q.Target == nil || q.Target.Target != nil || (!snapshotName.MatchString(q.Item)&&!incID30.MatchString(q.Item)) || q.ResumeHandle != "" {
		return out, c.ErrUnconfirmed
	}
	d := *q.Target
	d.Local = q.Local
	d.Vault = q.Vault
	d.ReadOnly = true
	var e error
	d, e = resolveArchive(d, q.Item)
	if e != nil {
		return out, e
	}
	backend, close, e := open(ctx, root, d)
	if e != nil {
		return out, e
	}
	defer close()
	if d.Key != "" {
		backend, e = sealed(backend, d.Vault, d.Key)
		if e != nil {
			return out, e
		}
	}
	if e = verifyReadOnlyArchive(ctx, backend); e != nil {
		return out, e
	}
	engine, e := c.New(backend, q.Vault, uuid())
	if e != nil {
		return out, e
	}
	s, e := engine.Scan(ctx, nil)
	if e != nil {
		return out, e
	}
	peek := &BackupPreview{}
 if d.poolID30!="" { if e=verifyBackupOriginals30(ctx,engine,s);e!=nil{return out,e};peek.VerifiedAt30=backupNow30() }
	ids := make([]string, 0, len(s.Heads))
	for k := range s.Heads {
		ids = append(ids, k)
	}
	sort.Strings(ids)
	for _, id := range ids {
		heads := s.Heads[id]
		if len(heads) > 1 {
			peek.Conflicts++
		}
		live := false
		folder := false
		for _, h := range heads {
			if !h.Deleted {
				live = true
				if h.Kind == "folder" {
					folder = true
				}
			}
		}
		if !live {
			peek.Trash++
			continue
		}
		if folder {
			peek.Folders++
			continue
		}
		peek.Notes++
		if len(heads) != 1 || len(peek.Titles) >= 24 {
			continue
		}
		head := heads[0]
		if head.Snapshot == nil || head.Snapshot.Size > 8<<20 {
			return out, c.ErrIntegrity
		}
		var plain bytes.Buffer
		if e = engine.WriteVerified(ctx, &plain, *head.Snapshot); e != nil {
			return out, e
		}
		var body Body
		if json.Unmarshal(plain.Bytes(), &body) != nil {
			return out, c.ErrIntegrity
		}
		var n struct{ Title string }
		if json.Unmarshal(body.Note, &n) != nil {
			return out, c.ErrIntegrity
		}
		title := []rune(strings.TrimSpace(n.Title))
		if len(title) > 96 {
			title = title[:96]
		}
		if len(title) == 0 {
			title = []rune("未命名笔记")
		}
		peek.Titles = append(peek.Titles, string(title))
		peek.VerifiedTitles++
	}
	out.Preview = peek
	return out, nil
}
