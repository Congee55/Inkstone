// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	c "inkstone/synccore"
	"io"
	"os"
	"path"
	"sort"
	"strconv"
	"strings"
)

// A completely written, closed and read-back file is linked to a new,
// deterministic generation name. The POSIX link operation never replaces an
// existing directory entry. Two clients starting at the same generation can
// publish at most one successor. We never unlink published generations.
const slotRoot = "inkstone-sftp-slots-v1"
const slotMax = 40 << 20

type slotFTP struct {
	*SFTP
	writable bool
}

func NewSlotSFTP(ctx context.Context, endpoint, user, password, pin, key string, writable bool) (c.Backend, func(), error) {
	b, e := newSFTPAuth(ctx, endpoint, user, password, pin, key)
	if e != nil {
		return nil, nil, e
	}
	closeErr := func(err error) (c.Backend, func(), error) { b.Close(); return nil, nil, err }
	entries, e := b.client.ReadDirContext(ctx, b.root)
	if e != nil {
		return closeErr(e)
	}
	if len(entries) == 0 && !writable {
		return b, b.Close, nil
	}
	// Legacy flat layout may be previewed, never silently converted or mixed.
	if len(entries) > 0 && (len(entries) != 1 || entries[0].Name() != slotRoot || !entries[0].IsDir()) {
		if writable {
			return closeErr(ErrWeakStore)
		}
		return b, b.Close, nil
	}
	if writable {
		if v, ok := b.client.HasExtension("hardlink@openssh.com"); !ok || v != "1" {
			return closeErr(ErrWeakStore)
		}
	}
	return &slotFTP{b, writable}, b.Close, nil
}
func (b *slotFTP) dir(k string, create bool) (string, error) {
	if k != "" && !validKey(k) {
		return "", c.ErrIntegrity
	}
	parts := []string{slotRoot}
	if k != "" {
		for _, part := range strings.Split(k, "/") {
			parts = append(parts, "k-"+part)
		}
	}
	p := b.root
	for _, part := range parts {
		p = path.Join(p, part)
		st, e := b.client.Lstat(p)
		if os.IsNotExist(e) && create {
			// A concurrent creator may have created it; verify the resulting directory.
			original := b.client.Mkdir(p)
			st, e = b.client.Lstat(p)
			if e != nil && original != nil {
				return "", original
			}
		}
		if os.IsNotExist(e) {
			return "", c.ErrNotFound
		}
		if e != nil {
			return "", e
		}
		if !st.IsDir() {
			return "", c.ErrIntegrity
		}
		real, e := b.client.RealPath(p)
		if e != nil || real != p {
			return "", c.ErrIntegrity
		}
	}
	return p, nil
}
func genName(n uint64) string { return fmt.Sprintf("g-%016x", n) }
func (b *slotFTP) last(ctx context.Context, p string) (uint64, error) {
	// Probe contiguous slots with exponential/binary search: O(log versions).
	exists := func(n uint64) (bool, error) {
		if e := ctx.Err(); e != nil {
			return false, e
		}
		st, e := b.client.Lstat(path.Join(p, genName(n)))
		if os.IsNotExist(e) {
			return false, nil
		}
		if e != nil {
			return false, e
		}
		if !st.Mode().IsRegular() || st.Size() > slotMax {
			return false, c.ErrIntegrity
		}
		return true, nil
	}
	lo, hi := uint64(0), uint64(1)
	for {
		yes, e := exists(hi)
		if e != nil {
			return 0, e
		}
		if !yes {
			break
		}
		lo = hi
		if hi >= 1<<48 {
			return 0, c.ErrIntegrity
		}
		hi *= 2
	}
	for hi-lo > 1 {
		mid := lo + (hi-lo)/2
		yes, e := exists(mid)
		if e != nil {
			return 0, e
		}
		if yes {
			lo = mid
		} else {
			hi = mid
		}
	}
	return lo, nil
}
func (b *slotFTP) bytes(p string) ([]byte, error) {
	st, e := b.client.Lstat(p)
	if e != nil {
		return nil, e
	}
	if !st.Mode().IsRegular() || st.Size() < 0 || st.Size() > slotMax {
		return nil, c.ErrIntegrity
	}
	f, e := b.client.Open(p)
	if e != nil {
		return nil, e
	}
	defer f.Close()
	data, e := io.ReadAll(io.LimitReader(f, st.Size()+1))
	if e != nil {
		return nil, e
	}
	if int64(len(data)) != st.Size() {
		return nil, c.ErrIntegrity
	}
	return data, nil
}
func tagSlot(n uint64, data []byte) c.ObjectInfo {
	return c.ObjectInfo{Size: int64(len(data)), Validator: strconv.FormatUint(n, 16) + "-" + fmt.Sprintf("%x", sha256.Sum256(data))}
}
func (b *slotFTP) Get(ctx context.Context, k string) (io.ReadCloser, c.ObjectInfo, error) {
	var z c.ObjectInfo
	if !validKey(k) {
		return nil, z, c.ErrIntegrity
	}
	p, e := b.dir(k, false)
	if e != nil {
		return nil, z, e
	}
	n, e := b.last(ctx, p)
	if e != nil {
		return nil, z, e
	}
	if n == 0 {
		return nil, z, c.ErrNotFound
	}
	data, e := b.bytes(path.Join(p, genName(n)))
	if e != nil {
		return nil, z, e
	}
	return io.NopCloser(bytes.NewReader(data)), tagSlot(n, data), nil
}
func (b *slotFTP) List(ctx context.Context, prefix string) ([]string, error) {
	key, e := listDir(prefix)
	if e != nil {
		return nil, e
	}
	dir, e := b.dir(key, false)
	if errors.Is(e, c.ErrNotFound) {
		return []string{}, nil
	}
	if e != nil {
		return nil, e
	}
	items, e := b.client.ReadDirContext(ctx, dir)
	if e != nil {
		return nil, e
	}
	var keys []string
	if len(items) > maxListEntries {
		return nil, c.ErrIntegrity
	}
	for _, it := range items {
		n, ok := strings.CutPrefix(it.Name(), "k-")
		if !ok {
			continue
		}
		if !validSegment(n) || !it.IsDir() {
			return nil, c.ErrIntegrity
		}
		k := prefix + n
		if prefix != "" {
			p, e := b.dir(k, false)
			if e != nil {
				return nil, e
			}
			seq, e := b.last(ctx, p)
			if e != nil {
				return nil, e
			}
			if seq == 0 {
				continue
			}
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys, nil
}
func (b *slotFTP) Put(ctx context.Context, k string, r io.Reader, size int64, expected *string) (c.ObjectInfo, error) {
	var z c.ObjectInfo
	if !b.writable || expected == nil {
		return z, c.ErrUnsupported
	}
	if !validKey(k) || size < 0 || size > slotMax {
		return z, c.ErrIntegrity
	}
	if err := ctx.Err(); err != nil {
		return z, err
	}
	p, e := b.dir(k, true)
	if e != nil {
		return z, e
	}
	n, e := b.last(ctx, p)
	if e != nil {
		return z, e
	}
	if n == 0 && *expected != "" || n > 0 && *expected == "" {
		return z, c.ErrPrecondition
	}
	if n != 0 {
		old, e := b.bytes(path.Join(p, genName(n)))
		if e != nil {
			return z, e
		}
		if tagSlot(n, old).Validator != *expected {
			return z, c.ErrPrecondition
		}
	}
	data, e := io.ReadAll(io.LimitReader(r, size+1))
	if e != nil {
		return z, e
	}
	if int64(len(data)) != size {
		return z, c.ErrIntegrity
	}
	tmp := path.Join(p, "tmp-"+strings.ToLower(rand.Text()))
	f, e := b.client.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL)
	if e != nil {
		return z, e
	}
	defer b.client.Remove(tmp)
	wrote, we := f.Write(data)
	ce := f.Close()
	if we != nil {
		return z, we
	}
	if ce != nil {
		return z, ce
	}
	if wrote != len(data) {
		return z, io.ErrShortWrite
	}
	back, e := b.bytes(tmp)
	if e != nil {
		return z, e
	}
	if !bytes.Equal(back, data) {
		return z, c.ErrIntegrity
	}
	if e = ctx.Err(); e != nil {
		return z, e
	}
	slot := path.Join(p, genName(n+1))
	if e = b.client.Link(tmp, slot); e != nil {
		st, se := b.client.Lstat(slot)
		if se == nil && st.Mode().IsRegular() {
			return z, c.ErrPrecondition
		}
		return z, e
	}
	check, e := b.bytes(slot)
	if e != nil {
		return z, e
	}
	if !bytes.Equal(check, data) {
		return z, c.ErrIntegrity
	}
	return tagSlot(n+1, data), nil
}
