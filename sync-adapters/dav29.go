// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	c "inkstone/synccore"
	"io"
	"net/http"
	"os"
	"sync"

	"sort"
	"strings"
)

var ErrDAVFile = errors.New("WebDAV path is a file")
var ErrDAVOAuth = errors.New("InfiniCLOUD OAuth endpoint requires a different credential")
var ErrDAVRoot = errors.New("choose a dedicated WebDAV subfolder")
var ErrDAVNoFolder = errors.New("WebDAV collection or its parent does not exist")
var ErrDAVFolderAccess = errors.New("WebDAV connection refused access to the directory or action")
var ErrDAVNotEmpty = errors.New("WebDAV directory is not empty")
var ErrDAVLayout = errors.New("mixed or unrecognized WebDAV layout")
var ErrDAVBadList = errors.New("WebDAV directory could not be confirmed")
var ErrDAVClaim = fmt.Errorf("generation reservation not committed: %w", ErrBusy)
var ErrDAVMove = fmt.Errorf("atomic destination creation unsupported: %w", ErrWeakStore)

const davSlotRoot = "inkstone-dav-generations-v1"

func isInfini(host string) bool {
	h := strings.ToLower(strings.TrimSuffix(host, "."))
	return h == "teracloud.jp" || strings.HasSuffix(h, ".teracloud.jp") || h == "infini-cloud.net" || strings.HasSuffix(h, ".infini-cloud.net")
}
func davEndpointCheck(w *WebDAV) error {
	p := strings.Trim(w.base.Path, "/")
	l := strings.ToLower(p)
	if strings.HasSuffix(l, ".json") || strings.HasSuffix(l, ".zip") {
		return ErrDAVFile
	}
	if isInfini(w.base.Hostname()) && (l == "v2/dav" || strings.HasPrefix(l, "v2/dav/")) {
		return ErrDAVOAuth
	}
	if p == "" || isInfini(w.base.Hostname()) && l == "dav" {
		return ErrDAVRoot
	}
	return nil
}

// A layout is elected on a new, dedicated empty root only. An existing flat vault (including a sealed one)
// retains its original format and all of its normal conditional-write checks. Never migrate automatically.
func OpenDAVLayout(ctx context.Context, w *WebDAV, create bool) (c.Backend, error) {
	if e := davEndpointCheck(w); e != nil {
		return nil, e
	}
	entries, e := w.children(ctx, "")
	if errors.Is(e, c.ErrNotFound) {
		return nil, ErrDAVNoFolder
	}
	if e != nil {
		return nil, e
	}
	if len(entries) == 1 && entries[0].key == davSlotRoot && entries[0].dir {
		return &davSlots{w: w}, nil
	}
	for _, f := range entries {
		if f.key == davSlotRoot {
			return nil, ErrDAVLayout
		}
	}
	if create {
		if len(entries) > 0 {
			return nil, ErrDAVNotEmpty
		}
		// Do not issue MKCOL until Probe intentionally writes its isolated scratch object.
		return &davSlots{w: w}, nil
	}
	return w, nil
}

type davSlots struct {
	w         *WebDAV
	journal   string
	observed32 map[string]string
 pendingMu sync.Mutex
	pending   map[string]struct{}
}

func davKey(k string) string {
	if k == "" {
		return davSlotRoot
	}
	return davSlotRoot + "/k-" + strings.ReplaceAll(k, "/", "/k-")
}
func (s *davSlots) generation(ctx context.Context, k string, writing bool) (uint64, error) {
	list, e := s.w.children(ctx, davKey(k))
	if errors.Is(e, c.ErrNotFound) {
		return 0, nil
	}
	if e != nil {
		return 0, e
	}
	n, err := davGenerationRows(list, writing)
	if !writing && err == nil {
		s.observe(k, list, n)
	}
	return n, err
}
func davGenerationRows(list []davChild, writing bool) (uint64, error) {
	var n, count, claim, claims uint64
	for _, v := range list {
		suffix := v.key[strings.LastIndex(v.key, "/")+1:]
		if strings.HasPrefix(suffix, "r-") {
			var seq uint64
			_, er := fmt.Sscanf(suffix, "r-%016x", &seq)
			if er != nil || seq == 0 || seq > 1<<48 || !v.dir || "r-"+genName(seq)[2:] != suffix {
				return 0, c.ErrIntegrity
			}
			if seq > claim {
				claim = seq
			}
			claims++
			continue
		}
		if !strings.HasPrefix(suffix, "g-") {
			continue
		}
		var x uint64
		_, e := fmt.Sscanf(suffix, "g-%016x", &x)
		if e != nil || genName(x) != suffix || x == 0 || x > 1<<48 || v.dir {
			return 0, c.ErrIntegrity
		}
		count++
		if x > n {
			n = x
		}
	}
	if claim != claims || n > claim {
		return 0, c.ErrIntegrity
	}
	if claim > n+1 {
		return 0, c.ErrIntegrity
	}
	if claim > n && writing {
		return 0, ErrDAVClaim
	}
	if n != count {
		return 0, c.ErrIntegrity
	}
	return n, nil
}
func (s *davSlots) observe(k string, rows []davChild, n uint64) bool {
	if k != "meta/vault.json" && !strings.HasPrefix(k, "devices/") {
		return false
	}
	target := "r-" + genName(n + 1)[2:]
	for _, v := range rows {
		if v.dir && v.key[strings.LastIndex(v.key, "/")+1:] == target {
			s.pendingMu.Lock()
			if s.pending == nil {
				s.pending = map[string]struct{}{}
			}
			s.pending[k] = struct{}{}
			s.pendingMu.Unlock()
			return true
		}
	}
	return false
}
func (s *davSlots) PendingDevicePublications() int {
	s.pendingMu.Lock()
	defer s.pendingMu.Unlock()
	return len(s.pending)
}
func (s *davSlots) read(ctx context.Context, phys string) ([]byte, error) {
	return s.read32(ctx,phys,nil)
}
func (s *davSlots) read32(ctx context.Context,phys string,tag *string)([]byte,error){
 r, info, e := s.w.Get(ctx, phys)
 if tag!=nil{*tag=info.Validator}
	if e != nil {
		return nil, e
	}
	defer r.Close()
	if info.Size > slotMax {
		return nil, c.ErrIntegrity
	}
	data, e := io.ReadAll(io.LimitReader(r, slotMax+1))
	if e != nil {
		return nil, e
	}
	if len(data) > slotMax || (info.Size >= 0 && info.Size != int64(len(data))) {
		return nil, c.ErrIntegrity
	}
	return data, nil
}
// Each scope belongs to one synchronous devices/ listing and its subsequent
// bounded readers only. They read the exact bytes of the listed immutable
// generation; no weak XML ETag is treated as content or a write validator.
type davReadPass46 struct { owner *davSlots; listed map[string]uint64 }
type davReadPassKey46 struct{}
func ScanContext46(ctx context.Context, raw c.Backend) context.Context {
 if s,ok:=raw.(*davSlots);ok {return context.WithValue(ctx,davReadPassKey46{},&davReadPass46{s,map[string]uint64{}})}
 return ctx
}
func (s *davSlots) Get(ctx context.Context, k string) (io.ReadCloser, c.ObjectInfo, error) {
	var z c.ObjectInfo
	if !validKey(k) {
		return nil, z, c.ErrIntegrity
	}
	var n uint64
 if pass,_:=ctx.Value(davReadPassKey46{}).(*davReadPass46);pass!=nil&&pass.owner==s {n=pass.listed[k]}
 if n==0 {
  var e error
  n,e=s.generation(ctx,k,false)
  if e!=nil{return nil,z,e}
 }
	if n == 0 {
		if k == "meta/vault.json" && s.PendingDevicePublications() > 0 {
			return nil, z, ErrDAVClaim
		}
		return nil, z, c.ErrNotFound
	}
	var tag string
 p, e := s.read32(ctx, davKey(k)+"/"+genName(n),&tag)
	if e != nil {
		return nil, z, e
	}
	s.remember32(k,n,tag);s.forgetVerifiedReceipt(k, n, p)
	return io.NopCloser(bytes.NewReader(p)), tagSlot(n, p), nil
}
func (s *davSlots) List(ctx context.Context, prefix string) ([]string, error) {
	key, e := listDir(prefix)
	if e != nil {
		return nil, e
	}
	var out []string
	queue := []string{key}
	for i := 0; i < len(queue); i++ {
		if len(queue) > maxListDirs || len(out) > maxListEntries {
			return nil, c.ErrIntegrity
		}
		k := queue[i]
		list, e := s.w.children(ctx, davKey(k))
		if errors.Is(e, c.ErrNotFound) && i == 0 {
			return out, nil
		}
		if e != nil {
			return nil, e
		}
		seenGen := false
		seenReservation := false
		for _, v := range list {
			n := v.key[strings.LastIndex(v.key, "/")+1:]
			if strings.HasPrefix(n, "r-") && v.dir {
				seenReservation = true
			}
			if strings.HasPrefix(n, "g-") && !v.dir {
				seenGen = true
				continue
			}
			if strings.HasPrefix(n, "k-") && v.dir {
				part := strings.TrimPrefix(n, "k-")
				if !validSegment(part) {
					return nil, c.ErrIntegrity
				}
				child := part
				if k != "" {
					child = k + "/" + part
				}
				queue = append(queue, child)
			}
		}
		if seenReservation || seenGen {
			n, er := davGenerationRows(list, false)
			if er != nil {
				return nil, er
			}
			pending:=s.observe(k,list,n)
   if pass,_:=ctx.Value(davReadPassKey46{}).(*davReadPass46); pass!=nil&&pass.owner==s&&prefix=="devices/"&&seenGen&&!pending&&strings.HasPrefix(k,"devices/"){pass.listed[k]=n}
   if pending && n == 0 && k == "meta/vault.json" {
				return nil, ErrDAVClaim
			}
		}
		if seenGen {
			if k == "" {
				return nil, c.ErrIntegrity
			}
			out = append(out, k)
		}
	}
	sort.Strings(out)
	return out, nil
}
func (s *davSlots) Put(ctx context.Context, k string, r io.Reader, size int64, expected *string) (c.ObjectInfo, error) {
	var z c.ObjectInfo
	if expected == nil {
		return z, c.ErrUnsupported
	}
	if !validKey(k) || size < 0 || size > slotMax {
		return z, c.ErrIntegrity
	}
	n, e := s.generation(ctx, k, true)
	if errors.Is(e, ErrDAVClaim) {
		prior, pe := s.generation(ctx, k, false)
		if pe != nil {
			return z, pe
		}
		return s.resumeOwn(ctx, k, prior+1, r, size, *expected)
	}
	if e != nil {
		return z, e
	}
	if (n == 0) != (*expected == "") {
		return z, c.ErrPrecondition
	}
	dir := davKey(k)
	if n > 0 {
		old, e := s.read(ctx, dir+"/"+genName(n))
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
		return z, io.ErrUnexpectedEOF
	}
	dst := dir + "/" + genName(n+1)
	tmp := dir + "/tmp-" + strings.ToLower(rand.Text())
	// A positive generation was just read under this directory. No ancestor
 // creation is needed for the next staged sibling; if it disappeared the PUT
 // must fail, not recreate a lost vault.
 if n == 0 { if e = s.w.ensureParents(ctx, tmp); e != nil {
		return z, e
	}
	}
	putTemp := func() (*http.Response, error) {
		return s.w.request(ctx, "PUT", tmp, false, bytes.NewReader(data), size, map[string]string{"If-None-Match":"*"})
	}
	rep, e := putTemp()
	if guard := repairable36(ctx, k, expected); e == nil && (rep.StatusCode == 404 || rep.StatusCode == 409) && n == 0 && guard != nil {
		rep.Body.Close()
		if e = guard(ctx); e != nil {
			return z, e
		}
		if e = s.w.ensureParents(ctx, tmp); e != nil {
			return z, e
		}
		if e = guard(ctx); e != nil {
			return z, e
		}
		rep, e = putTemp()
	}
	// A lost reply to this random, create-only staging PUT need not strand the
	// round. The GET below proves the exact bytes. Never re-send an uncertain PUT.
	if e != nil {
		if ctx.Err() != nil || !c.ReadLost38(e) {
			return z, e
		}
	} else {
		rep.Body.Close()
		if rep.StatusCode != 201 {
			return z, davStatus("PUT", rep.StatusCode)
		}
	}
	// Delete only our one random temporary key. It is never authoritative and never a note.
	keepStage := e != nil
	defer func() {
		if keepStage {
			return
		}
		clean, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3_000_000_000)
		defer cancel()
		x, e := s.w.request(clean, "DELETE", tmp, false, nil, 0, nil)
		if e == nil {
			x.Body.Close()
		}
	}()
	back, e := s.read(ctx, tmp)
	if e != nil {
		return z, e
	}
	if !bytes.Equal(data, back) {
		return z, c.ErrIntegrity
	}
	keepStage = false
	// Allocate exactly one writer for this generation. A known prior owner, even after a crash,
	// is never taken over by a timeout. This also blocks stale list reads from replacing data.
	reserved := dir + "/r-" + genName(n + 1)[2:]
	claim, e := s.w.request(ctx, "MKCOL", reserved, true, nil, 0, nil)
	if e != nil {
		return z, e
	}
	claim.Body.Close()
	if claim.StatusCode == 405 || claim.StatusCode == 412 {
		return z, c.ErrPrecondition
	}
	if claim.StatusCode != 201 {
		return z, davStatus("MKCOL", claim.StatusCode)
	}
	receipt := s.receipt(k, n+1)
	if receipt != "" {
		keepStage = true
		nonce := strings.TrimPrefix(tmp, dir+"/")
		v := davReceipt{Temp: nonce, Digest: hashDAV(data), Parent: *expected, Generation: n + 1}
		if e = writeReceipt(receipt, v); e != nil {
			return z, ErrDAVClaim
		}
		if e = s.setOwner(ctx, reserved, nonce); e != nil {
			return z, ErrDAVClaim
		}
	}
	if _, e = s.finalMove(ctx, tmp, dst); e != nil {
		return z, e
	}
	// MOVE succeeded: temporary path no longer exists, and must not be
 // deleted later (it is not a target for recursive cleanup or reuse).
 keepStage = true
 verified, e := s.read(ctx, dst)
	if e != nil {
		return z, e
	}
	if !bytes.Equal(data, verified) {
		return z, c.ErrIntegrity
	}
	if receipt != "" {
		os.Remove(receipt)
	}
	return tagSlot(n+1, data), nil
}
