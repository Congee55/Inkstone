// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	c "inkstone/synccore"
	"io"
	"os"
	"path/filepath"
	"strings"
)

type davReceipt struct {
	Temp, Digest, Parent string
	Generation           uint64
}

func hashDAV(v []byte) string { return fmt.Sprintf("%x", sha256.Sum256(v)) }
func ConfigureDAVReceipts(b c.Backend, root, local, vault string) {
	if d, ok := b.(*davSlots); ok && root != "" && local != "" && vault != "" {
		d.journal = filepath.Join(root, "dav-c29-receipts", hashDAV([]byte(strings.Join([]string{local, vault, d.w.base.String(), d.w.user}, "\x00"))))
	}
}
func (d *davSlots) receipt(k string, n uint64) string {
	if d.journal == "" || strings.HasPrefix(k, "checks/") || strings.HasPrefix(k, "probes/") {
		return ""
	}
	return filepath.Join(d.journal, hashDAV([]byte(k+":"+genName(n)))+".json")
}
func writeReceipt(p string, v davReceipt) error {
	if e := os.MkdirAll(filepath.Dir(p), 0700); e != nil {
		return e
	}
	b, e := json.Marshal(v)
	if e != nil {
		return e
	}
	f, e := os.OpenFile(p, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	_, e = f.Write(b)
	if e == nil {
		e = f.Sync()
	}
	if ce := f.Close(); e == nil {
		e = ce
	}
	return e
}

// Only forget a local receipt whose exact already-published bytes were freshly read.
func (d *davSlots) forgetVerifiedReceipt(k string, n uint64, data []byte) {
	p := d.receipt(k, n)
	if p == "" {
		return
	}
	f, e := os.Open(p)
	if e != nil {
		return
	}
	b, e := io.ReadAll(io.LimitReader(f, 2049))
	f.Close()
	if e != nil || len(b) > 2048 {
		return
	}
	var v davReceipt
	if json.Unmarshal(b, &v) == nil && v.Generation == n && v.Digest == hashDAV(data) {
		os.Remove(p)
	}
}
func (d *davSlots) setOwner(ctx context.Context, claim, nonce string) error {
	r, e := d.w.request(ctx, "PUT", claim+"/owner", false, strings.NewReader(nonce), int64(len(nonce)), map[string]string{"If-None-Match": "*"})
	if e != nil {
		if ctx.Err() != nil || !c.ReadLost38(e) {
			return e
		}
	} else {
		r.Body.Close()
		if r.StatusCode != 201 {
			return ErrDAVClaim
		}
	}
	// Fresh read of the unique receipt nonce after confirmed exclusive MKCOL.
	// Never infer ownership from an empty collection, timeout or timestamp.
	got, e := d.read(ctx, claim+"/owner")
	if e != nil {
		return e
	}
	if string(got) != nonce {
		return c.ErrIntegrity
	}
	return nil
}
func (d *davSlots) finalMove(ctx context.Context, tmp, dst string) (bool, error) {
	dest := d.w.target(dst, false)
	resp, e := d.w.request(ctx, "MOVE", tmp, false, nil, 0, map[string]string{"Destination": dest.String(), "Overwrite": "F"})
	if e != nil {
		return false, e
	}
	resp.Body.Close()
	switch resp.StatusCode {
	case 201:
		return true, nil
	case 412:
		return false, c.ErrPrecondition
	case 405, 501, 204:
		return false, ErrDAVMove
	default:
		return false, davStatus("MOVE", resp.StatusCode)
	}
}
func (d *davSlots) resumeOwn(ctx context.Context, k string, n uint64, r io.Reader, size int64, expected string) (c.ObjectInfo, error) {
	var z c.ObjectInfo
	p := d.receipt(k, n)
	if p == "" {
		return z, ErrDAVClaim
	}
	f, e := os.Open(p)
	if e != nil {
		return z, ErrDAVClaim
	}
	raw, e := io.ReadAll(io.LimitReader(f, 2049))
	f.Close()
	if e != nil || len(raw) > 2048 {
		return z, ErrDAVClaim
	}
	var v davReceipt
	if json.Unmarshal(raw, &v) != nil || v.Generation != n || !validSegment(v.Temp) || !strings.HasPrefix(v.Temp, "tmp-") || len(v.Temp) < 22 || v.Parent != expected || len(v.Digest) != 64 {
		return z, ErrDAVClaim
	}
	dir := davKey(k)
	verify, e := d.read(ctx, dir+"/r-"+genName(n)[2:]+"/owner")
	if e != nil || string(verify) != v.Temp {
		return z, ErrDAVClaim
	}
	if n > 1 {
		last, e := d.read(ctx, dir+"/"+genName(n-1))
		if e != nil || tagSlot(n-1, last).Validator != v.Parent {
			return z, c.ErrIntegrity
		}
	} else if expected != "" {
		return z, c.ErrIntegrity
	}
	staged, e := d.read(ctx, dir+"/"+v.Temp)
	if e != nil || hashDAV(staged) != v.Digest {
		return z, ErrDAVClaim
	}
	incoming, e := io.ReadAll(io.LimitReader(r, size+1))
	if e != nil || int64(len(incoming)) != size {
		return z, io.ErrUnexpectedEOF
	}
	// Never substitute fresh bytes in the reserved transaction. Publish only the durable, pre-authorized staged object.
	// A changed caller retries against the official new revision instead of being acknowledged for different bytes.
	if _, e = d.finalMove(ctx, dir+"/"+v.Temp, dir+"/"+genName(n)); e != nil {
		return z, e
	}
	stored, e := d.read(ctx, dir+"/"+genName(n))
	if e != nil || hashDAV(stored) != v.Digest {
		return z, c.ErrIntegrity
	}
	os.Remove(p)
	if !bytes.Equal(incoming, staged) {
		return z, c.ErrPrecondition
	}
	return tagSlot(n, staged), nil
}
