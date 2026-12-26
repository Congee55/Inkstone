// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	a "inkstone/syncadapters"
	c "inkstone/synccore"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func open(ctx context.Context, root string, q Request) (c.Backend, func(), error) {
	if q.poolID30!=""{return openSaved30(ctx,root,q)}
	switch q.Provider {
	case "dropbox", "onedrive", "googledrive":
		if q.Provider == "googledrive" && q.Prefix != "" {
			b, e := a.NewGoogleLedger(q.Endpoint, q.Token, q.Prefix, q.ReadOnly)
			if e != nil {
				return nil, nil, e
			}
			return b, b.Close, nil
		}
		b, e := a.NewCloud(q.Provider, q.Endpoint, q.Token, q.ReadOnly)
		if e != nil {
			return nil, nil, e
		}
		return b, b.Close, nil
	case "github", "gitea", "forgejo":
		b, e := a.NewPrivateGit(ctx, q.Provider, q.Endpoint, q.Password, q.Region, !q.ReadOnly)
		if e != nil {
			return nil, nil, e
		}
		return b, b.Close, nil
	case "hub":
		b, e := a.NewHubRoute(q.Endpoint, q.Password, q.Region, q.Prefix)
		if e != nil {
			return nil, nil, e
		}
		return b, b.Close, nil
	case "sftp":
		return a.NewSlotSFTP(ctx, q.Endpoint, q.User, q.Password, q.Region, q.SFTPKey, !q.ReadOnly)
	case "saf":
		if !q.ReadOnly || q.Tree == nil {
			return nil, nil, c.ErrUnsupported
		}
		return q.Tree, func() {}, nil
	case "webdav":
		raw, discard, e := rawHTTP35(root,q)
  if e!=nil{return nil,nil,e}
  b:=raw.(*a.WebDAV)
  var picked c.Backend;var derr error;if q.layout32!=""{picked,derr=a.PriorDAV32(b,q.layout32)}else{picked,derr=a.OpenDAVLayout(ctx,b,q.Op=="create")}
		if derr != nil {
			discard()
			return nil, nil, derr
		}
		a.ConfigureDAVReceipts(picked,root,q.Local,q.Vault);return picked,func(){},nil
	case "s3":
		b,_,e:=rawHTTP35(root,q)
  return b,func(){},e
 case "folder":
		if !filepath.IsAbs(q.Endpoint) || strings.HasPrefix(q.Endpoint, `\\`) {
			return nil, nil, c.ErrUnsupported
		}
		b, e := a.NewFolder(q.Endpoint, root)
		if e != nil {
			return nil, nil, e
		}
		return b, func() { b.Close() }, nil
	}
	return nil, nil, c.ErrUnsupported
}
func putFresh(ctx context.Context, b c.Backend, key string, data []byte) error {
	absent := ""
	if _, err := b.Put(ctx, key, bytes.NewReader(data), int64(len(data)), &absent); err != nil {
		return err
	}
	rd, _, err := b.Get(ctx, key)
	if err != nil {
		return err
	}
	defer rd.Close()
	back, err := io.ReadAll(io.LimitReader(rd, int64(len(data))+1))
	if err != nil || !bytes.Equal(data, back) {
		return c.ErrIntegrity
	}
	return nil
}

// Scheduled destinations are append-only. Never prune files from a selected
// directory or reuse a previously published generation.
func backupDestination(root string, q Request) (*Request, string, error) {
	if !q.Confirm || q.Op != "backup" || q.Target == nil || q.Target.Target != nil || q.Target.ReadOnly {
		return nil, "", c.ErrUnconfirmed
	}
	d := *q.Target
	if q.Key != "" && d.Key == "" {
		return nil, "", c.ErrUnconfirmed
	}
	if d.Key != "" {
		k, e := hex.DecodeString(d.Key)
		if e != nil || len(k) != 32 {
			return nil, "", c.ErrIntegrity
		}
	}
	id := "ink-" + time.Now().UTC().Format("20060102-150405") + "-" + uuid()
	switch d.Provider {
	case "folder":
		if !filepath.IsAbs(d.Endpoint) || strings.HasPrefix(d.Endpoint, `\\`) {
			return nil, "", c.ErrUnsupported
		}
		dst, e := filepath.EvalSymlinks(d.Endpoint)
		if e != nil {
			return nil, "", e
		}
		separate := func(other string) bool {
			a, e := filepath.EvalSymlinks(other)
			if e != nil {
				return false
			}
			below := func(a, b string) bool {
				rel, e := filepath.Rel(a, b)
				return e == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
			}
			return !below(a, dst) && !below(dst, a)
		}
		if !separate(root) || q.Provider == "folder" && !separate(q.Endpoint) {
			return nil, "", c.ErrUnsupported
		}
		parent, e := os.OpenRoot(dst)
		if e != nil {
			return nil, "", e
		}
		defer parent.Close()
		if e = parent.Mkdir(id, 0700); e != nil {
			return nil, "", e
		}
		d.Endpoint = filepath.Join(dst, id)
	case "s3":
		if d.Prefix == "" || q.Provider == "s3" && strings.EqualFold(strings.TrimRight(q.Endpoint, "/"), strings.TrimRight(d.Endpoint, "/")) &&
			(strings.HasPrefix(q.Prefix+"/", d.Prefix+"/") || strings.HasPrefix(d.Prefix+"/", q.Prefix+"/")) {
			return nil, "", c.ErrUnsupported
		}
		d.Prefix += "/" + id
	default:
		return nil, "", c.ErrUnsupported
	}
	return &d, id, nil
}

// A replica is a point-in-time copy of all committed history. The vault marker
// is published last, so a failed backup/migration cannot be joined as a vault.
func copyGeneration(ctx context.Context, root string, q Request, sourceEngine *c.Engine, s *c.Snapshot) error {
	dest := q.Target
	if !q.Confirm || dest == nil || dest.Target != nil || dest.ReadOnly || len(dest.Endpoint) > 2048 || q.Key != "" && dest.Key == "" {
		return c.ErrUnconfirmed
	}
	if dest.Key != "" {
		decoded, err := hex.DecodeString(dest.Key)
		if err != nil || len(decoded) != 32 {
			return c.ErrIntegrity
		}
	}
	if q.Op == "rotate" && (dest.Key == "" || strings.EqualFold(dest.Key, q.Key)) {
		return c.ErrUnconfirmed
	}
	dst, close, err := open(ctx, root, *dest)
	if err != nil {
		return err
	}
	defer close()
	moving := q.Op == "migration-copy"
	checkPrefix := "checks/" + uuid() + "/"
	if moving {
		if _, err = verifyPartial(ctx, dst, q, s); err != nil {
			return err
		}
		checkPrefix = planCheck(q)
	} else if keys, e := dst.List(ctx, ""); e != nil || len(keys) > 0 {
		return c.ErrRemoteReset
	}
	if _, err = a.Probe(ctx, prefix{dst, checkPrefix}); err != nil {
		return c.ErrUnsupported
	}
	if dest.Key != "" {
		dst, err = sealed(dst, q.Vault, dest.Key)
		if err != nil {
			return err
		}
	}
	put := putFresh
	if moving {
		mark, e := reservation(q)
		if e != nil {
			return e
		}
		if e = sameOrFresh(ctx, dst, planObject, mark); e != nil {
			return e
		}
		put = sameOrFresh
	}
	// Re-read each reused object from its destination and check its declared SHA/size.
	// A source that went offline after the upload must not force re-downloading it.
	dstEngine, e := c.New(dst, q.Vault, uuid())
	if e != nil {
		return e
	}
	copied := map[c.ObjectRef]bool{}
	readVerified := func(ref c.ObjectRef, wantBody bool) ([]byte, error) {
		if !wantBody && copied[ref] {
			return nil, nil
		}
		if ref.Size < 0 || ref.Size > 8<<20 {
			return nil, c.ErrIntegrity
		}
		var buf bytes.Buffer
		if moving || copied[ref] {
			var sink io.Writer = io.Discard
			if wantBody {
				sink = &buf
			}
			e := dstEngine.WriteVerified(ctx, sink, ref)
			if e == nil {
				copied[ref] = true
				return buf.Bytes(), nil
			}
			if !errors.Is(e, c.ErrNotFound) {
				return nil, e
			}
			buf.Reset()
		}
		if e := sourceEngine.WriteVerified(ctx, &buf, ref); e != nil {
			return nil, e
		}
		if e := put(ctx, dst, "objects/"+ref.SHA256, buf.Bytes()); e != nil {
			return nil, e
		}
		copied[ref] = true
		return buf.Bytes(), nil
	}
	for _, rev := range s.Revisions {
		if rev.Deleted {
			continue
		}
		if rev.Kind != "note" && rev.Kind != "folder" || rev.Snapshot == nil {
			return c.ErrUnsupported
		}
		raw, e := readVerified(*rev.Snapshot, true)
		if e != nil {
			return e
		}
		var body Body
		if json.Unmarshal(raw, &body) != nil || !body.matches(rev.Kind, q.Vault, rev.Item) {
			return c.ErrIntegrity
		}
		refs, e := body.check(ctx, nil)
		if e != nil || len(refs) != len(rev.Objects) {
			return c.ErrIntegrity
		}
		for i, part := range refs {
			if part != rev.Objects[i] {
				return c.ErrIntegrity
			}
			if _, e = readVerified(part, false); e != nil {
				return e
			}
		}
		// Derived previews are optional caches. Carry them if available and
		// independently verified, but never make restoring the original depend on them.
		for _, file := range body.Files {
			if file.Preview == nil {
				continue
			}
			p := *file.Preview
			if e := dstEngine.WriteVerified(ctx, io.Discard, p); e == nil {
				continue
			} else if !errors.Is(e, c.ErrNotFound) {
				return e
			}
			var small bytes.Buffer
			if e := sourceEngine.WriteVerified(ctx, &small, p); e != nil {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				continue
			}
			if e := put(ctx, dst, "objects/"+p.SHA256, small.Bytes()); e != nil {
				return e
			}
		}
		// All components must also assemble to the correct file id on the destination.
		if _, e = body.check(ctx, dstEngine); e != nil {
			return e
		}
	}

	for id, manifest := range s.Devices {
		raw, e := json.Marshal(manifest)
		if e != nil {
			return e
		}
		if err = put(ctx, dst, "devices/"+id+".json", raw); err != nil {
			return err
		}
	}
	if q.Op == "backup" {
		if err = putFresh(ctx, dst, "meta/backup.json", []byte(`{"version":1,"readonly":true}`)); err != nil {
			return err
		}
	}
	marker, err := json.Marshal(c.Vault{Version: c.Protocol, ID: q.Vault})
	if err != nil {
		return err
	}
	if err = put(ctx, dst, "meta/vault.json", marker); err != nil {
		return err
	}
	target, err := c.New(dst, q.Vault, uuid())
	if err != nil {
		return err
	}
	actual, err := target.Scan(ctx, s)
	if err != nil {
		return err
	}
	if len(actual.Revisions) != len(s.Revisions) || len(actual.Devices) != len(s.Devices) {
		return c.ErrRemoteReset
	}
	return nil
}
