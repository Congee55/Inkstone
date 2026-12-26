// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	c "inkstone/synccore"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
)

const oneRoot = "inkstone-generations-v1"
const graphRoot = "https://graph.microsoft.com/v1.0/me/drive/"

func graphParent(id string) (string, error) {
	if id == "" {
		return graphRoot + "special/approot", nil
	}
	if !driveID.MatchString(id) {
		return "", c.ErrIntegrity
	}
	return graphRoot + "items/" + url.PathEscape(id), nil
}

// The only writable Graph operation is creation with conflictBehavior=fail.
// Never issue replace, rename, DELETE, or PATCH on any existing item.
func (b *Cloud) oneCreate(ctx context.Context, parent, name string, folder bool, data []byte) (driveEntry, error) {
	var z driveEntry
	if b.readOnly || !validSegment(name) {
		return z, c.ErrUnsupported
	}
	base, e := graphParent(parent)
	if e != nil {
		return z, e
	}
	var req *http.Request
	if folder {
		js, _ := json.Marshal(map[string]any{"name": name, "folder": map[string]any{}, "@microsoft.graph.conflictBehavior": "fail"})
		req, e = http.NewRequestWithContext(ctx, "POST", base+"/children", bytes.NewReader(js))
	} else {
		path := base + ":/" + url.PathEscape(name) + ":/content?" + url.Values{"@microsoft.graph.conflictBehavior": {"fail"}}.Encode()
		req, e = http.NewRequestWithContext(ctx, "PUT", path, bytes.NewReader(data))
	}
	if e != nil {
		return z, e
	}
	req.Header.Set("Authorization", "Bearer "+b.token)
	req.Header.Set("Cache-Control", "no-cache")
	if folder {
		req.Header.Set("Content-Type", "application/json")
	} else {
		req.Header.Set("Content-Type", "application/octet-stream")
	}
	res, e := b.api.Do(req)
	if e != nil {
		return z, e
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case 401, 403:
		return z, ErrAccess
	case 409, 412:
		return z, c.ErrPrecondition
	case 201:
	default:
		return z, c.ErrUnsupported
	}
	if json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&z) != nil || !driveID.MatchString(z.ID) || z.Name != name || z.folder() != folder || len(z.RemoteItem) > 0 {
		return driveEntry{}, c.ErrIntegrity
	}
	if !folder {
		n, e := z.Size.Int64()
		if e != nil || n != int64(len(data)) {
			return driveEntry{}, c.ErrIntegrity
		}
	}
	return z, nil
}
func (b *Cloud) oneChildDir(ctx context.Context, p, n string, create bool) (string, error) {
	m, e := b.children(ctx, p)
	if e != nil {
		return "", e
	}
	d, ok := m[n]
	if !ok {
		if !create {
			return "", c.ErrNotFound
		}
		d, e = b.oneCreate(ctx, p, n, true, nil)
		if errors.Is(e, c.ErrPrecondition) {
			m, e = b.children(ctx, p)
			d, ok = m[n]
			if e == nil && !ok {
				return "", c.ErrPrecondition
			}
		}
		if e != nil {
			return "", e
		}
	}
	if !d.folder() || len(d.RemoteItem) > 0 || !driveID.MatchString(d.ID) {
		return "", c.ErrIntegrity
	}
	return d.ID, nil
}
func (b *Cloud) oneLayout(ctx context.Context, k string, create bool) (string, error) {
	if k != "" && !validKey(k) {
		return "", c.ErrIntegrity
	}
	// Resolve an existing directory by its current absolute app-root path. Never
	// follow cached IDs across an externally moved folder. Missing paths use
	// the strict component-by-component create/readback path below.
	parts := []string{b.namespace, oneRoot}
	if k != "" {
		for _, v := range strings.Split(k, "/") {
			parts = append(parts, "k-"+v)
		}
	}
	var have driveEntry
	e := b.json(ctx, graphRoot+"special/approot:/"+strings.Join(parts, "/"), nil, &have)
	if e == nil {
		if !have.folder() || len(have.RemoteItem) != 0 || have.Name != parts[len(parts)-1] || !driveID.MatchString(have.ID) {
			return "", c.ErrIntegrity
		}
		// A path lookup must not make a previously mixed/legacy store writable.
		var root driveEntry
		e = b.json(ctx, graphRoot+"special/approot:/"+b.namespace, nil, &root)
		if e != nil {
			return "", e
		}
		if !root.folder() || len(root.RemoteItem) != 0 || root.Name != b.namespace || !driveID.MatchString(root.ID) {
			return "", c.ErrIntegrity
		}
		entries, e := b.children(ctx, root.ID)
		if e != nil {
			return "", e
		}
		if len(entries) != 1 || !entries[oneRoot].folder() {
			return "", c.ErrUnsupported
		}
		return have.ID, nil
	}
	if !errors.Is(e, c.ErrNotFound) {
		return "", e
	}
	p, e := b.oneChildDir(ctx, "", b.namespace, create)
	if e != nil {
		return "", e
	}
	m, e := b.children(ctx, p)
	if e != nil {
		return "", e
	}
	if len(m) > 0 && (len(m) != 1 || !m[oneRoot].folder()) {
		return "", c.ErrUnsupported
	}
	p, e = b.oneChildDir(ctx, p, oneRoot, create)
	if e != nil {
		return "", e
	}
	if k != "" {
		for _, v := range strings.Split(k, "/") {
			p, e = b.oneChildDir(ctx, p, "k-"+v, create)
			if e != nil {
				return "", e
			}
		}
	}
	return p, nil
}

// Reject gaps instead of treating a partially replicated history as current.
func (b *Cloud) oneHeads(ctx context.Context, p string) (driveEntry, uint64, error) {
	m, e := b.children(ctx, p)
	if e != nil {
		return driveEntry{}, 0, e
	}
	var max uint64
	var found driveEntry
	for n, v := range m {
		seq, e := strconv.ParseUint(strings.TrimPrefix(n, "g-"), 16, 64)
		if e != nil || seq == 0 || genName(seq) != n || v.folder() {
			return driveEntry{}, 0, c.ErrIntegrity
		}
		if seq > max {
			max, found = seq, v
		}
	}
	if max != uint64(len(m)) {
		return driveEntry{}, 0, c.ErrIntegrity
	}
	return found, max, nil
}
func (b *Cloud) oneGet(ctx context.Context, k string) (io.ReadCloser, c.ObjectInfo, error) {
	var z c.ObjectInfo
	p, e := b.oneLayout(ctx, k, false)
	if e != nil {
		return nil, z, e
	}
	v, n, e := b.oneHeads(ctx, p)
	if e != nil {
		return nil, z, e
	}
	if n == 0 {
		return nil, z, c.ErrNotFound
	}
	data, e := b.oneRead(ctx, v)
	if e != nil {
		return nil, z, e
	}
	return io.NopCloser(bytes.NewReader(data)), tagSlot(n, data), nil
}
func (b *Cloud) oneRead(ctx context.Context, v driveEntry) ([]byte, error) {
	r, info, e := b.driveRead(ctx, v)
	if e != nil {
		return nil, e
	}
	defer r.Close()
	data, e := io.ReadAll(io.LimitReader(r, info.Size+1))
	if e != nil {
		return nil, e
	}
	if int64(len(data)) != info.Size {
		return nil, c.ErrIntegrity
	}
	return data, nil
}
func (b *Cloud) oneList(ctx context.Context, prefix string) ([]string, error) {
	k, e := listDir(prefix)
	if e != nil {
		return nil, e
	}
	p, e := b.oneLayout(ctx, k, false)
	if errors.Is(e, c.ErrNotFound) {
		return []string{}, nil
	}
	if e != nil {
		return nil, e
	}
	m, e := b.children(ctx, p)
	if e != nil {
		return nil, e
	}
	out := []string{}
	for name, v := range m {
		n, ok := strings.CutPrefix(name, "k-")
		if !ok || !validSegment(n) || !v.folder() {
			return nil, c.ErrIntegrity
		}
		if k != "" {
			_, seq, e := b.oneHeads(ctx, v.ID)
			if e != nil {
				return nil, e
			}
			if seq == 0 {
				continue
			}
		}
		out = append(out, prefix+n)
	}
	sort.Strings(out)
	return out, nil
}
func (b *Cloud) onePut(ctx context.Context, k string, r io.Reader, n int64, expect *string) (c.ObjectInfo, error) {
	var z c.ObjectInfo
	if b.readOnly || expect == nil || !validKey(k) || n < 0 || n > maxCloudObject {
		return z, c.ErrUnsupported
	}
	data, e := io.ReadAll(io.LimitReader(r, n+1))
	if e != nil {
		return z, e
	}
	if int64(len(data)) != n {
		return z, c.ErrIntegrity
	}
	p, e := b.oneLayout(ctx, k, true)
	if e != nil {
		return z, e
	}
	v, seq, e := b.oneHeads(ctx, p)
	if e != nil {
		return z, e
	}
	if (seq == 0) != (*expect == "") {
		return z, c.ErrPrecondition
	}
	if seq > 0 {
		old, e := b.oneRead(ctx, v)
		if e != nil {
			return z, e
		}
		if tagSlot(seq, old).Validator != *expect {
			return z, c.ErrPrecondition
		}
	}
	v, e = b.oneCreate(ctx, p, genName(seq+1), false, data)
	if e != nil {
		return z, e
	}
	// Verify the physical service itself refuses replacement, not just our
	// local generation check. Only the isolated randomly named capability probe
	// ever receives this competing creation; never try this on notes or originals.
	parts := strings.Split(k, "/")
	if seq == 0 && len(parts) == 4 && parts[0] == "checks" && len(parts[1]) == 36 && parts[2] == "probes" && len(parts[3]) >= 16 {
		_, err := b.oneCreate(ctx, p, genName(1), false, []byte("isolated competition probe"))
		if !errors.Is(err, c.ErrPrecondition) {
			if err != nil {
				return z, err
			}
			return z, ErrWeakStore
		}
	}
	back, e := b.oneRead(ctx, v)
	if e != nil {
		return z, e
	}
	if !bytes.Equal(back, data) {
		return z, c.ErrIntegrity
	}
	return tagSlot(seq+1, data), nil
}
