// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	u "inkstone/syncadapters/client"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Only these allowlisted addressing/credential fields can enter a dedicated,
// DPAPI-encrypted, local-only authorization. Never store the request/notes or
// return any stored routing information or secrets to the renderer.
type r30Route struct{ Local, Vault, Provider, Endpoint, User, Password, Region, Token, Key, Prefix, Certificate, SFTPKey, FolderFileID string }

func r30route(q u.Request) r30Route {
	return r30Route{Local: q.Local, Vault: q.Vault, Provider: q.Provider, Endpoint: q.Endpoint, User: q.User, Password: q.Password, Region: q.Region, Token: q.Token, Key: q.Key, Prefix: q.Prefix, Certificate: q.Certificate, SFTPKey: q.SFTPKey}
}
func (r r30Route) req() u.Request {
	return u.Request{Local: r.Local, Vault: r.Vault, Provider: r.Provider, Endpoint: r.Endpoint, User: r.User, Password: r.Password, Region: r.Region, Token: r.Token, Key: r.Key, Prefix: r.Prefix, Certificate: r.Certificate, SFTPKey: r.SFTPKey}
}
func (r r30Route) hash() string {
	r.FolderFileID = ""
	b, _ := json.Marshal(r)
	defer clear(b)
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

var r30id = regexp.MustCompile("^inc-[0-9a-f]{64}$")
var r30oauth = regexp.MustCompile("^local-oauth-[0-9a-f]{48}$")

func r30allowed(r r30Route, target bool) bool {
	if r.Endpoint == "" || len(r.Endpoint)+len(r.User)+len(r.Password)+len(r.Region)+len(r.Token)+len(r.Key)+len(r.Prefix)+len(r.Certificate)+len(r.SFTPKey) > 192<<10 {
		return false
	}
	if r.Key != "" && !l30Hex.MatchString(strings.ToLower(r.Key)) {
		return false
	}
	if target {
		return r.Provider == "s3" && r.Prefix != "" || r.Provider == "folder"
	}
	switch r.Provider {
	case "folder", "hub", "webdav", "s3", "sftp", "github", "gitea", "forgejo":
		return true
	case "dropbox", "onedrive", "googledrive":
		return r30oauth.MatchString(r.Token)
	}
	return false
}

type r30Entry struct {
	Version     int
	Src, Dst    r30Route
	Plan        u.BackupPlan30
	LastCheck   int64
	LastFailure int64
}
type r30Grant struct {
	mu           sync.Mutex
	cancel       context.CancelFunc
	epoch        uint64
	dir          string
	seal, unseal aiKeyCodec
	now          func() time.Time
	localStamp   func() (string, string, error)
	identity     func() (string, error)
	folderID     func(string) (string, error)
	held         func(string) bool
	run          func(context.Context, u.Request) u.Reply
	// No raw secrets or note data persisted for in-memory proof. New processes
	// must perform writable join + real reconcile scan + explicit ready again.
	session, local, vault, heads, stamp string
	readyHeads                          string
	scanAt, readyAt                     time.Time
}

func (g *r30Grant) time() time.Time {
	if g.now != nil {
		return g.now()
	}
	return time.Now()
}
func r30plan(p *u.BackupPlan30) bool {
	return p != nil && (p.Unit == "1" || p.Unit == "24" || p.Unit == "168" || p.Unit == "month") && (p.Limit == 3 || p.Limit == 7 || p.Limit == 30)
}
func r30eligible(last int64, unit string, now time.Time) bool {
	t := time.UnixMilli(last).UTC()
	switch unit {
	case "1":
		return !now.Before(t.Add(time.Hour))
	case "24":
		return !now.Before(t.Add(24 * time.Hour))
	case "168":
		return !now.Before(t.Add(168 * time.Hour))
	case "month":
		first := time.Date(t.Year(), t.Month()+1, 1, t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), time.UTC)
		lastDay := first.AddDate(0, 1, -1).Day()
		return !now.Before(first.AddDate(0, 0, min(t.Day(), lastDay)-1))
	}
	return false
}
func (g *r30Grant) name(local string) string {
	h := sha256.Sum256([]byte(local))
	return filepath.Join(g.dir, hex.EncodeToString(h[:])+".bin")
}
func (g *r30Grant) scope(local string) []byte {
	return []byte("Inkstone/verified-remote-backup-plan/v1/" + local)
}
func (g *r30Grant) put(d r30Entry) error {
	b, e := json.Marshal(d)
	if e != nil {
		return e
	}
	defer clear(b)
	c, e := g.seal(b, g.scope(d.Src.Local))
	if e != nil || len(c) == 0 {
		return os.ErrInvalid
	}
	if e = os.MkdirAll(g.dir, 0700); e != nil {
		return e
	}
	return saveAtomic(g.name(d.Src.Local), c)
}
func (g *r30Grant) load(local string) (d r30Entry, e error) {
	c, e := readChecked(g.name(local), 1<<20)
	if e != nil {
		return
	}
	b, e := g.unseal(c, g.scope(local))
	if e != nil {
		return
	}
	defer clear(b)
	if json.Unmarshal(b, &d) != nil || d.Version != 1 || d.Src.Local != local || !r30allowed(d.Src, false) || !r30allowed(d.Dst, true) || !d.Plan.Enabled || !r30plan(&d.Plan) || d.Plan.Provider != d.Dst.Provider || d.Plan.Completed < 0 || !l30Hex.MatchString(d.Plan.PlanID) || d.Plan.Failures < 0 || d.LastCheck <= 0 {
		return r30Entry{}, os.ErrInvalid
	}
	return
}
func (g *r30Grant) del(local string) error {
	p := g.name(local)
	if e := guardFile(p, true); e != nil && !os.IsNotExist(e) {
		return e
	}
	e := os.Remove(p)
	if os.IsNotExist(e) {
		return nil
	}
	return e
}
func (g *r30Grant) interrupt() {
	g.epoch++
	if g.cancel != nil {
		g.cancel()
		g.cancel = nil
	}
}
func (g *r30Grant) reset() {
	g.interrupt()
	g.session = ""
	g.local = ""
	g.vault = ""
	g.heads = ""
	g.stamp = ""
	g.readyAt = time.Time{}
	g.readyHeads = ""
	g.scanAt = time.Time{}
}
func (g *r30Grant) owned(q u.Request) (string, bool) {
	if !cleanNoteID(q.Local) || !cleanNoteID(q.Vault) || g.localStamp == nil {
		return "", false
	}
	l, s, e := g.localStamp()
	return s, e == nil && l == q.Local && s != ""
}

// An inaccessible folder is never a writable authorization, but it is
// not evidence the physical directory was replaced. Retain the encrypted
// grant during a disconnect; a confirmed different directory revokes it.
var r30FolderChanged = errors.New("backup folder identity changed")

type r30FolderState int

const (
	r30FolderValid r30FolderState = iota
	r30FolderUnavailable
	r30FolderReplaced
)

func (g *r30Grant) folderState(r *r30Route, remember bool) r30FolderState {
	if r.Provider != "folder" {
		return r30FolderValid
	}
	if g.folderID == nil {
		return r30FolderUnavailable
	}
	id, e := g.folderID(r.Endpoint)
	if errors.Is(e, r30FolderChanged) {
		return r30FolderReplaced
	}
	if e != nil || id == "" {
		return r30FolderUnavailable
	}
	if remember {
		r.FolderFileID = id
	}
	if r.FolderFileID != id {
		return r30FolderReplaced
	}
	return r30FolderValid
}
func (g *r30Grant) folder(r *r30Route, remember bool) bool {
	return g.folderState(r, remember) == r30FolderValid
}
func (g *r30Grant) folderWait(d r30Entry, now time.Time) u.Reply {
	g.readyAt = time.Time{}
	g.readyHeads = ""
	g.stamp = ""
	// Respect retry backoff even if the renderer asks for readiness repeatedly.
	if !d.Plan.NeedsReview || d.LastFailure <= 0 || !now.Before(time.UnixMilli(d.LastFailure).Add(time.Duration(min(900000, int64(30000)<<min(max(d.Plan.Failures-1, 0), 5)))*time.Millisecond)) {
		d.LastFailure = now.UnixMilli()
		d.Plan.Failures++
		d.Plan.NeedsReview = true
		if g.put(d) != nil {
			return u.Reply{Error: "备份目录暂无法访问，无法更新失败记录。", ErrorKind: "attention"}
		}
	}
	return u.Reply{Error: "暂时无法验证备份目录，已保留原授权；连接原目录并重新核对后自动补备。", ErrorKind: "attention", BackupPlan30: &d.Plan}
}

func r30denied() u.Reply {
	return u.Reply{Error: "本机未授权此备份计划，或库、连接、凭据已变化；请重新核对。", ErrorKind: "attention"}
}
func r30notready() u.Reply {
	return u.Reply{Error: "此库尚未完成本轮双向核对，已跳过远端备份；本机恢复点不受影响。", ErrorKind: "reconcile-first"}
}
func (g *r30Grant) invalidate(q u.Request, ok bool) {
	if !ok || !cleanNoteID(q.Local) {
		return
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	switch q.Op {
	case "persistent-stop", "draft-forget", "forget-cloud-device", "logout", "migration-switch", "rotate":
		if !q.Confirm && q.Op != "logout" {
			return
		}
		if g.local == q.Local {
			g.reset()
		}
		_ = g.del(q.Local)
	case "persistent-pause", "resume-close":
		if g.local == q.Local {
			g.reset()
		}
	}
}

// Initial explicitly authorized enrollment must name the exact heads already
// reconciled by the renderer. Never substitute the newest native scan for a
// missing/stale renderer receipt or send the request to the backup target.
func (g *r30Grant) checkEnrollment(q u.Request) (u.Reply, bool) {
	if q.Op != "backup" || q.Item != "incremental30" || q.BackupPlan30 == nil {
		return u.Reply{}, false
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	now := g.time()
	_, owned := g.owned(q)
	if !owned || !q.Confirm || q.ReadOnly || g.held(q.Local) || !r30plan(q.BackupPlan30) ||
		q.Target == nil || g.local != q.Local || g.vault != q.Vault || g.session != r30route(q).hash() ||
		!l30Hex.MatchString(q.ExpectedBackupHeads30) || q.ExpectedBackupHeads30 != g.heads ||
		now.Before(g.scanAt) || now.Sub(g.scanAt) > 2*time.Minute {
		return r30notready(), true
	}
	return u.Reply{}, false
}

// Called only from a real native adapter result, after capability & folder
// checks. A failed snapshot or a renderer-supplied identifier cannot enroll.
func (g *r30Grant) ticket() uint64 { g.mu.Lock(); defer g.mu.Unlock(); return g.epoch }
func (g *r30Grant) observe(q u.Request, r *u.Reply, ticket uint64) {
	if !cleanNoteID(q.Local) || !cleanNoteID(q.Vault) {
		return
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	src := r30route(q)
	now := g.time()
	if q.Op == "create" || q.Op == "join" {
		g.reset()
		if r.Error != "" || q.ReadOnly || r.Capability == nil || !r.Capability.ConditionalWrites || !r30allowed(src, false) {
			return
		}
		if _, ok := g.owned(q); !ok {
			return
		}
		if d, e := g.load(q.Local); e == nil && (d.Src.hash() != src.hash() || g.folderState(&d.Src, false) == r30FolderReplaced) {
			if g.del(q.Local) != nil {
				return
			}
		}
		g.session = src.hash()
		g.local = q.Local
		g.vault = q.Vault
	}
	if q.Op == "scan" || q.Op == "commit" || q.Op == "join" || q.Op == "create" {
		g.readyAt = time.Time{}
		g.readyHeads = ""
		g.stamp = ""
		g.heads = ""
		// commit returns only the committed revision, not the resulting full
		// vault heads; create/join have not applied the remote layout locally.
		// Only the final complete scan can be reconciled by the renderer.
		if q.Op != "scan" || r.Error != "" || q.ReadOnly || r.PendingRemote != 0 || r.Device == "" || q.BackupID != "" || g.session != src.hash() {
			return
		}
		for _, h := range r.Heads {
			if len(h) != 1 {
				return
			}
		}
		expected := u.BackupHeadsHash30(q.Vault, r.Heads)
		if r.BackupHeads30 != expected {
			return
		}
		g.heads = expected
		g.scanAt = now
		return
	}
	if q.Op != "backup" || q.Item != "incremental30" || q.BackupPlan30 == nil {
		return
	}
	p := q.BackupPlan30
	if r.Error != "" {
		return
	}
	if ticket != g.epoch || !l30Hex.MatchString(q.ExpectedBackupHeads30) || q.ExpectedBackupHeads30 != g.heads || !q.Confirm || q.ReadOnly || g.held(q.Local) || !r30plan(p) || q.Target == nil || q.Target.Target != nil || q.Target.Rollback != nil || q.Target.ReadOnly || q.Rollback != nil || q.BackupID != "" || g.session != src.hash() || r.Backup30 == nil || r.Generation != r.Backup30.ID || !r30id.MatchString(r.Generation) || r.Backup30.At <= 0 {
		r.BackupPlan30 = nil
		r.Diagnostic = "BACKUP_PLAN_NOT_AUTHORIZED"
		return
	}
	dst := r30route(*q.Target)
	if _, ok := g.owned(q); !ok || !r30allowed(dst, true) || !g.folder(&src, true) || !g.folder(&dst, true) {
		r.Diagnostic = "BACKUP_PLAN_NOT_AUTHORIZED"
		return
	}
	count := 1
	if r.Backup30.Unchanged {
		count = 0
	}
	out := u.BackupPlan30{Unit: p.Unit, Rotate: p.Rotate, Limit: p.Limit, Provider: dst.Provider, Enabled: true, LastAt: r.Backup30.At, Completed: count}
	var nonce [32]byte
	if _, e := rand.Read(nonce[:]); e != nil {
		r.Diagnostic = "BACKUP_PLAN_NOT_SAVED"
		return
	}
	out.PlanID = hex.EncodeToString(nonce[:])
	d := r30Entry{Version: 1, Src: src, Dst: dst, Plan: out, LastCheck: now.UnixMilli()}
	if e := g.put(d); e != nil {
		r.Diagnostic = "BACKUP_PLAN_NOT_SAVED"
		r.BackupPlan30 = nil
		return
	}
	r.BackupPlan30 = &out
}
func (g *r30Grant) handle(ctx context.Context, q u.Request) (r u.Reply, handled bool) {
	if !strings.HasPrefix(q.Op, "backup-plan30-") {
		return r, false
	}
	handled = true
	clean := u.Request{Op: q.Op, Local: q.Local, Vault: q.Vault, Confirm: q.Confirm}
	if q.Op == "backup-plan30-ready" {
		clean.ExpectedBackupHeads30 = q.ExpectedBackupHeads30
	}
	if !reflect.DeepEqual(q, clean) || !cleanNoteID(q.Local) || !cleanNoteID(q.Vault) {
		return r30denied(), true
	}
	stamp, ok := g.owned(q)
	if !ok && q.Op == "backup-plan30-stop" && q.Confirm && g.identity != nil {
		current, e := g.identity()
		ok = e == nil && current == q.Local
	}
	if !ok {
		return r30denied(), true
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if q.Op == "backup-plan30-stop" {
		if !q.Confirm {
			return r30denied(), true
		}
		g.interrupt()
		if e := g.del(q.Local); e != nil {
			return r30denied(), true
		}
		g.readyAt = time.Time{}
		g.readyHeads = ""
		return u.Reply{Stopped: true, BackupPlan30: &u.BackupPlan30{}}, true
	}
	d, e := g.load(q.Local)
	if os.IsNotExist(e) && q.Op == "backup-plan30-state" {
		return u.Reply{BackupPlan30: &u.BackupPlan30{}}, true
	}
	if e != nil || d.Src.Vault != q.Vault {
		return r30denied(), true
	}
	if q.Op == "backup-plan30-state" {
		out := d.Plan
		out.NeedsReview = out.NeedsReview || g.held(q.Local) || g.local != q.Local || g.vault != q.Vault || g.session != d.Src.hash()
		return u.Reply{BackupPlan30: &out}, true
	}
	now := g.time()
	if !q.Confirm || g.held(q.Local) || g.local != q.Local || g.vault != q.Vault || g.session != d.Src.hash() || g.heads == "" || now.Before(g.scanAt) || now.Sub(g.scanAt) > 2*time.Minute {
		return r30notready(), true
	}
	sourceState, targetState := g.folderState(&d.Src, false), g.folderState(&d.Dst, false)
	if sourceState == r30FolderReplaced || targetState == r30FolderReplaced {
		_ = g.del(q.Local)
		g.reset()
		return r30denied(), true
	}
	if sourceState == r30FolderUnavailable || targetState == r30FolderUnavailable {
		return g.folderWait(d, now), true
	}
	if q.Op == "backup-plan30-ready" {
		g.readyAt = time.Time{}
		g.readyHeads = ""
		g.stamp = ""
		if !l30Hex.MatchString(q.ExpectedBackupHeads30) || q.ExpectedBackupHeads30 != g.heads {
			return r30notready(), true
		}
		g.readyAt = now
		g.readyHeads = q.ExpectedBackupHeads30
		g.stamp = stamp
		return u.Reply{Enabled: true}, true
	}
	if (q.Op != "backup-plan30-run" && q.Op != "backup-plan30-run-now") || g.readyAt.IsZero() || now.Before(g.readyAt) || now.Sub(g.readyAt) > 30*time.Second || g.stamp != stamp || g.readyHeads != g.heads {
		return r30notready(), true
	}
	expected := g.readyHeads
	g.readyAt = time.Time{}
	g.readyHeads = ""
	if d.Plan.Failures > 0 && d.LastFailure > 0 && now.Sub(time.UnixMilli(d.LastFailure)) < time.Duration(min(900000, int64(30000)<<min(d.Plan.Failures-1, 5)))*time.Millisecond {
		out := d.Plan
		return u.Reply{BackupPlan30: &out, Error: "稍后会重试本机授权的远端备份。", ErrorKind: "backoff"}, true
	}
	// Explicit, same-scope user action may check immediately while a routine
	// plan tick is not yet due. All fresh proof, pause, folder identity,
	// revocation, retry backoff and count checks above/below remain identical.
	if ctx.Err() != nil {
		return u.Reply{Error: "本次远端备份已取消。", ErrorKind: "canceled"}, true
	}
	if q.Op != "backup-plan30-run-now" && !r30eligible(d.LastCheck, d.Plan.Unit, now) {
		out := d.Plan
		return u.Reply{BackupPlan30: &out, Deferred30: "not-due"}, true
	}
	req := d.Src.req()
	target := d.Dst.req()
	req.Target = &target
	req.Op = "backup"
	req.Item = "incremental30"
	req.Confirm = true
	req.ExpectedBackupHeads30 = expected
	if g.cancel != nil {
		return r30notready(), true
	}
	generation := g.epoch
	cx, cancel := context.WithCancel(ctx)
	g.cancel = cancel
	g.mu.Unlock()
	got := g.run(cx, req)
	cancel()
	g.mu.Lock()
	if generation != g.epoch {
		return r30denied(), true
	}
	g.cancel = nil
	if got.Error != "" || got.Backup30 == nil || got.Backup30.ID != got.Generation || !r30id.MatchString(got.Generation) {
		d.Plan.Failures++
		d.Plan.NeedsReview = true
		d.LastFailure = now.UnixMilli()
		if g.put(d) != nil {
			return u.Reply{Error: "远端备份未完成且无法保存失败记录，请检查本机配置目录。", ErrorKind: "attention"}, true
		}
		out := d.Plan
		return u.Reply{BackupPlan30: &out, Error: "本次远端备份未完成，请重新核对同步与授权；已有恢复点不变。", ErrorKind: "attention"}, true
	}
	d.LastFailure = 0
	d.Plan.Failures = 0
	d.Plan.NeedsReview = false
	d.LastCheck = now.UnixMilli()
	d.Plan.LastAt = got.Backup30.At
	if !got.Backup30.Unchanged {
		d.Plan.Completed++
	}
	if !d.Plan.Rotate && d.Plan.Completed >= d.Plan.Limit {
		if g.del(q.Local) != nil {
			return r30denied(), true
		}
		d.Plan.Enabled = false
	} else if g.put(d) != nil {
		return u.Reply{Error: "恢复点已验证，但本机无法更新计划收据。", ErrorKind: "attention"}, true
	}
	out := d.Plan
	return u.Reply{Generation: got.Generation, Backup30: got.Backup30, BackupPlan30: &out}, true
}
