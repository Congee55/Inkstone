package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

var (
	errSyncScheduleBase       = errors.New("还没有确认过的同步基线。请先手动拉取并确认，或完成首次上传/本机 Git 提交。")
	errSyncScheduleWorkspace  = errors.New("笔记库或保存目录已切换。请核对目标后在当前库重新启用定期同步。")
	errSyncScheduleCredential = errors.New("本机凭据已变更或不可用。请先测试并保存凭据，然后重新启用定期同步。")
	errSyncScheduleDeletes    = errors.New("检测到本机删除笔记、目录或移除附件引用，已暂停。请恢复误删内容，或在手动上传预览中核对后提交。")
	errSyncScheduleEditing    = errors.New("传输期间又有本机编辑，未提交，下一周期将重新检查。")
	errSyncBusy               = errors.New("有同步操作正在运行，请等它完成。")
)

const (
	syncAutoFilename = "sync-schedule-v1.bin"
	syncAutoMax      = 16 << 10
)

// The gate covers the whole logical operation, including the renderer's
// pull→verify→data save→ack chain, not merely a single host request.
type syncGate struct {
	mu     sync.Mutex
	lease  string
	until  time.Time
	active bool
}

func (g *syncGate) expire(now time.Time) {
	if g.lease != "" && !g.active && now.After(g.until) {
		g.lease = ""
	}
}
func (g *syncGate) reserve(now time.Time) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.expire(now)
	if g.active || g.lease != "" {
		return "", errSyncBusy
	}
	g.lease = deltaCode()
	g.until = now.Add(12 * time.Minute)
	return g.lease, nil
}
func (g *syncGate) release(lease string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if lease == g.lease {
		g.lease = ""
	}
}
func (g *syncGate) enter(lease string, now time.Time) (func(), error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.expire(now)
	if g.active || lease != g.lease {
		return nil, errSyncBusy
	}
	g.active = true
	if lease != "" {
		g.until = now.Add(12 * time.Minute)
	}
	started := time.Now()
	return func() {
		g.mu.Lock()
		defer g.mu.Unlock()
		g.active = false
		// A legitimate long transfer must not lose the exclusive lease between
		// ready and ack. No renewal for an already released or replaced lease.
		if lease != "" && g.lease == lease {
			g.until = now.Add(time.Since(started) + 12*time.Minute)
		}
	}, nil
}

type syncAutoPolicy struct {
	Version            int
	Target             syncProfileTarget
	ProfileRevision    string
	VaultID, Workspace string
	Minutes            int
	// Missing on 0.2.7 policies: already approved targets check on opening.
	SkipOnOpen            bool
	Bidirectional         bool
	Next, LastRun, LastOK int64
	Failures              int
	InFlight, Paused      bool
	Reason                string
}
type syncAutoStatus struct {
	Enabled       bool   `json:"enabled"`
	OnOpen        bool   `json:"onOpen"`
	Bidirectional bool   `json:"bidirectional,omitempty"`
	OffPending    bool   `json:"offPending,omitempty"`
	Busy          bool   `json:"busy"`
	Paused        bool   `json:"paused"`
	Provider      string `json:"provider,omitempty"`
	Target        string `json:"target,omitempty"`
	Minutes       int    `json:"minutes"`
	Next          int64  `json:"next,omitempty"`
	LastRun       int64  `json:"lastRun,omitempty"`
	LastOK        int64  `json:"lastOK,omitempty"`
	Reason        string `json:"reason,omitempty"`
}

func validSyncMinutes(m int) bool { return m >= 1 && m <= 7*24*60 }

type syncSchedule struct {
	mu         sync.Mutex
	root       string
	profiles   *syncProfileStore
	store      func() *vaultStore
	gate       *syncGate
	delta      *deltaService
	policy     *syncAutoPolicy
	cancel     context.CancelFunc
	pairActive bool
	loadError  string
	offPending bool
	generation uint64
	restored   bool
	meter      *syncMeter
}

func openSyncSchedule(root string, profiles *syncProfileStore, store func() *vaultStore, gate *syncGate, client *http.Client) *syncSchedule {
	s := &syncSchedule{root: root, profiles: profiles, store: store, gate: gate, delta: &deltaService{dir: root, client: client}}
	b, e := readChecked(s.path(), syncAutoMax)
	if os.IsNotExist(e) {
		return s
	}
	if e != nil {
		s.loadError = "无法读取定期同步配置。处于关闭状态，请重新设置。"
		return s
	}
	p, e := s.decode(b)
	if e != nil {
		s.loadError = e.Error()
		return s
	}
	if p.InFlight {
		// An earlier process did not verify the final result. Never automatically
		// replay its write, even if it appears to have been interrupted locally.
		p.InFlight = false
		p.Paused = true
		p.Next = 0
		p.Reason = "上次运行中断，未能核对远端。请先手动拉取核对，再恢复定期同步。"
	}
	s.policy = p
	s.restored = true
	return s
}
func (s *syncSchedule) path() string  { return filepath.Join(s.root, syncAutoFilename) }
func (s *syncSchedule) scope() []byte { return []byte("Inkstone/SyncSchedule/Win/v1") }
func (s *syncSchedule) decode(b []byte) (*syncAutoPolicy, error) {
	bad := errors.New("定期同步配置已损坏或当前账户无法解密，已停止。请重新设置。")
	plain, e := s.profiles.unprotect(b, s.scope())
	defer clear(plain)
	var p syncAutoPolicy
	if e != nil || json.Unmarshal(plain, &p) != nil || p.Version != 1 || !validSyncMinutes(p.Minutes) || !cleanNoteID(p.VaultID) || !deltaHash(p.Workspace) || p.Failures < 0 || p.Failures > 3 ||
		len(p.Reason) > 4096 || p.Next < 0 || p.LastRun < 0 || p.LastOK < 0 {
		return nil, bad
	}
	if p.Bidirectional && p.Target.Provider != "webdav" && p.Target.Provider != "s3" {
		return nil, bad
	}
	switch p.Target.Provider {
	case "git":
		if p.Target != (syncProfileTarget{Provider: "git"}) || p.ProfileRevision != "" {
			return nil, bad
		}
	case "webdav", "s3", "github":
		if !deltaHash(p.ProfileRevision) || p.Target.Endpoint == "" || p.Target.Provider == "github" && !validHostedBranch(p.Target.Branch) {
			return nil, bad
		}
	default:
		return nil, bad
	}
	return &p, nil
}
func (s *syncSchedule) save(p *syncAutoPolicy) error {
	plain, e := json.Marshal(p)
	if e != nil {
		return errors.New("无法编码定期同步配置。")
	}
	defer clear(plain)
	ciphertext, e := s.profiles.protect(plain, s.scope())
	if e != nil || len(ciphertext) == 0 || len(ciphertext) > syncAutoMax {
		return errors.New("无法加密定期同步配置。")
	}
	if e = saveAtomic(s.path(), ciphertext); e != nil {
		return errors.New("无法保存定期同步状态，请检查本机磁盘。")
	}
	check, e := readChecked(s.path(), syncAutoMax)
	if e != nil || !bytes.Equal(check, ciphertext) {
		return errors.New("无法回读验证定期同步状态，请检查本机磁盘。")
	}
	return nil
}
func (s *syncSchedule) current() syncAutoStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := syncAutoStatus{Minutes: 15, OnOpen: true, OffPending: s.offPending, Reason: s.loadError}
	if s.policy == nil {
		return out
	}
	p := s.policy
	out = syncAutoStatus{Enabled: true, OnOpen: !p.SkipOnOpen, Bidirectional: p.Bidirectional, Busy: (p.InFlight || s.pairActive) && s.cancel != nil, Paused: p.Paused, Provider: p.Target.Provider,
		Target: syncScheduledDestination(p.Target), Minutes: p.Minutes, Next: p.Next, LastRun: p.LastRun, LastOK: p.LastOK, Reason: p.Reason}
	return out
}
func syncScheduledDestination(t syncProfileTarget) string {
	switch t.Provider {
	case "git":
		return "当前库 · 本机 Git"
	case "github":
		return "GitHub · " + t.Endpoint + " / " + t.Branch + " / inkstone-v2/manifest.json"
	default:
		return t.Endpoint + ".v2/manifest.json"
	}
}
func (s *syncSchedule) generationNow() uint64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.generation
}
func (s *syncSchedule) configure(ctx context.Context, q inkSyncRequest, now time.Time) error {
	return s.configureAt(ctx, q, now, s.generationNow())
}
func (s *syncSchedule) configureAt(ctx context.Context, q inkSyncRequest, now time.Time, generation uint64) error {
	if q.Bidirectional && q.Provider != "webdav" && q.Provider != "s3" {
		return errors.New("双向自动同步仅支持已核对的 WebDAV 或 S3 / R2。")
	}
	skipOnOpen := q.AutoOnOpen != nil && !*q.AutoOnOpen
	if !validSyncMinutes(q.AutoMinutes) {
		return errors.New("请输入 1 分钟至 7 天之间的整数间隔。")
	}
	if e := ctx.Err(); e != nil {
		return e
	}
	st := s.store()
	disk, e := deltaReadDiskContext(ctx, st, q.VaultID)
	if e != nil {
		return e
	}
	target := syncProfileTarget{Provider: q.Provider}
	var revision string
	var readTarget inkSyncRequest
	switch q.Provider {
	case "git":
		// The native Git target has no external endpoint or credentials.
		q = inkSyncRequest{Provider: "git", VaultID: q.VaultID, AutoMinutes: q.AutoMinutes}
	case "webdav", "s3", "github":
		if !q.UseStored || q.Password != "" || q.SecretKey != "" || q.SessionToken != "" || q.Token != "" {
			return errSyncScheduleCredential
		}
		target, e = syncProfileIdentity(q)
		if e != nil {
			return e
		}
		if q.Provider == "github" && q.Branch == "" {
			return errors.New("定期同步 GitHub 前，请明确填写并保存分支名。")
		}
		readTarget, revision, e = s.profiles.scheduled(target, "")
		if e != nil {
			return e
		}
	default:
		return errors.New("此服务不支持定期同步。")
	}
	key, e := deltaScope(disk, q)
	if e != nil {
		return e
	}
	base, e := s.delta.base(key)
	if e != nil {
		return e
	}
	if base.Vault == "" {
		return errSyncScheduleBase
	}
	if e = automaticDeletes(disk.data, base); e != nil {
		return e
	}
	// A legacy base has no strong version receipt. Keep existing data and
	// require one explicit review instead of silently trusting a new head.
	if !s.delta.hasAcceptedHead(key, base) {
		return errAutoHeadMissing
	}
	s.mu.Lock()
	resuming := s.policy != nil && s.policy.Paused && s.policy.Target == target && s.policy.Workspace == disk.workspace
	s.mu.Unlock()
	if resuming {
		if q.Provider == "git" {
			readTarget = q
		}
		if e = s.delta.reviewAutoHead(ctx, readTarget, disk, key, base); e != nil {
			return e
		}
	}
	p := &syncAutoPolicy{Version: 1, Target: target, ProfileRevision: revision, VaultID: q.VaultID, Workspace: disk.workspace,
		Minutes: q.AutoMinutes, SkipOnOpen: skipOnOpen, Bidirectional: q.Bidirectional, Next: now.Add(time.Duration(q.AutoMinutes) * time.Minute).UnixMilli()}
	s.mu.Lock()
	defer s.mu.Unlock()
	// Validation can involve a slow disk and a locked credential store. An
	// Off action at any point supersedes this entire request, including a
	// request whose goroutine had not yet started at the time of the click.
	if generation != s.generation || ctx.Err() != nil {
		return errors.New("定期同步设置已取消，未重新启用。")
	}
	if s.cancel != nil {
		return errSyncBusy
	}
	if e = s.save(p); e != nil {
		return e
	}
	s.policy = p
	s.restored = false
	s.offPending = false
	s.loadError = ""
	return nil
}
func (s *syncSchedule) disable() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.generation++
	s.restored = false
	s.offPending = true
	if s.cancel != nil {
		s.cancel()
		s.cancel = nil
	}
	s.policy = nil
	s.loadError = ""
	if e := guardFile(s.path(), true); e != nil {
		s.loadError = "本次运行已停止定期同步，但无法访问本机配置。请修复磁盘或文件权限，再关闭以防重启后重新运行。"
		return errors.New(s.loadError)
	}
	if e := os.Remove(s.path()); e != nil && !os.IsNotExist(e) {
		s.loadError = "本次运行已停止定期同步，但无法删除本机配置。请修复文件权限，再关闭以防重启后重新运行。"
		return errors.New(s.loadError)
	}
	if _, e := os.Lstat(s.path()); !os.IsNotExist(e) {
		s.loadError = "本次运行已停止，但未能确认配置已移除。请重试关闭以免重启后重新运行。"
		return errors.New(s.loadError)
	}
	s.offPending = false
	return nil
}

// Cancel only the active run; the receipt/error path still records why it
// stopped. Unlike disable, this never silently revokes a saved policy.
func (s *syncSchedule) cancelRun() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel == nil {
		return false
	}
	s.cancel()
	return true
}
func (s *syncSchedule) tick(parent context.Context, now time.Time, manual bool, lease string) error {
	if parent.Err() != nil {
		return parent.Err()
	}
	if !manual {
		s.mu.Lock()
		p := s.policy
		due := p != nil && !p.Bidirectional && !p.Paused && !p.InFlight && now.UnixMilli() >= p.Next
		s.mu.Unlock()
		if !due {
			return nil
		}
	}
	leave, e := s.gate.enter(lease, now)
	if e != nil {
		if manual {
			return e
		}
		return nil
	}
	defer leave()
	s.mu.Lock()
	p := s.policy
	if p == nil || p.Paused || p.InFlight || !manual && (p.Bidirectional || now.UnixMilli() < p.Next) {
		s.mu.Unlock()
		if manual {
			if p != nil && p.Paused {
				return errors.New("定期同步已暂停，请先处理提示中的问题，再重新启用。")
			}
			return errors.New("未启用定期同步，或已有一次正在执行。")
		}
		return nil
	}
	// Write the in-flight receipt before starting external work. A crash or
	// receipt-write failure after publication cannot cause an automatic retry.
	next := *p
	next.LastRun = now.UnixMilli()
	next.InFlight = true
	if e = s.save(&next); e != nil {
		p.Paused = true
		p.Next = 0
		p.Reason = e.Error()
		s.mu.Unlock()
		return e
	}
	started := time.Now()
	budget := 9 * time.Minute
	if p.Target.Provider == "webdav" || p.Target.Provider == "s3" {
		budget = deltaJobBudget("delta-auto", p.Target.Provider)
	}
	ctx, cancel := context.WithTimeout(parent, budget)
	defer cancel()
	s.policy = &next
	s.cancel = cancel
	meter := newSyncMeter(true)
	meter.state.Provider = p.Target.Provider
	s.meter = meter
	s.mu.Unlock()
	ctx = meter.context(ctx)
	defer meter.finish()
	var result inkSyncReply
	q := inkSyncRequest{Provider: p.Target.Provider}
	if p.Target.Provider != "git" {
		q, _, e = s.profiles.scheduled(p.Target, p.ProfileRevision)
	}
	if e == nil {
		q.Action = "delta-auto"
		q.VaultID = p.VaultID
		q.autoWorkspace = p.Workspace
		if q.Provider == "git" {
			q.Message = "砚记 · 定期保存笔记版本"
		}
		s.delta.store = s.store()
		result, e = s.delta.run(ctx, q)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.policy != &next {
		return e
	}
	s.cancel = nil
	if parent.Err() != nil {
		// Preserve the on-disk in-flight receipt even when the app is closing.
		next.Paused = true
		next.Next = 0
		next.Reason = "本次同步被中断，请手动核对远端。"
		return parent.Err()
	}
	updated := next
	// Do not immediately start a second transfer when a slow connection
	// consumed the entire interval. Keep short jobs on the original cadence.
	if elapsed := time.Since(started); elapsed >= time.Duration(next.Minutes)*time.Minute {
		now = now.Add(elapsed)
	}
	updated.InFlight = false
	updated.Next = now.Add(time.Duration(next.Minutes) * time.Minute).UnixMilli()
	if e == nil {
		updated.Failures = 0
		updated.LastOK = now.UnixMilli()
		updated.Reason = result.Info
	} else {
		updated.Reason = syncUserError(e)
		var retry syncTemporary
		switch {
		case errors.Is(e, errSyncScheduleEditing):
			// Someone kept editing; the committed baseline remains unchanged.
		case errors.As(e, &retry) && next.Failures < 2:
			updated.Failures = next.Failures + 1
			updated.Next = now.Add(time.Duration(next.Minutes*(1<<updated.Failures)) * time.Minute).UnixMilli()
			updated.Reason += " 已延后重试；重试前仍会检查远端版本。"
		default:
			updated.Paused = true
			updated.Next = 0
			if errors.Is(e, errDeltaConflict) {
				updated.Reason = "远端有新版本，已暂停。请手动拉取并确认合并，再重新启用。"
			}
		}
	}
	if saveErr := s.save(&updated); saveErr != nil {
		next.InFlight = false
		next.Paused = true
		next.Next = 0
		next.Reason = "本次同步结果无法保存，已暂停。请手动重新拉取核对。"
		return saveErr
	}
	s.policy = &updated
	return e
}

// The first call is gated by successful vault recovery in the renderer.
// Do not enroll an account by opening Inkstone. Only restore a previously
// confirmed target; never skip a safety pause or a pending retry backoff.
func (s *syncSchedule) startOnce(now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.policy
	if !s.restored || p == nil {
		return
	}
	s.restored = false
	if p.Paused || p.InFlight || p.Failures != 0 {
		return
	}
	if !p.SkipOnOpen {
		p.Next = now.UnixMilli()
	} else if p.Next <= now.UnixMilli() {
		p.Next = now.Add(time.Duration(p.Minutes) * time.Minute).UnixMilli()
	}
}
func (s *syncSchedule) loop(ctx context.Context, interval time.Duration, clock func() time.Time) {
	now := clock()
	s.startOnce(now)
	_ = s.tick(ctx, now, false, "")
	timer := time.NewTicker(interval)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
			_ = s.tick(ctx, clock(), false, "")
		}
	}
}

func syncUserError(err error) string {
	if err == nil {
		return ""
	}
	var path *os.PathError
	if errors.As(err, &path) {
		return "无法读取或写入本机数据。请检查磁盘和文件权限。"
	}
	var code syscall.Errno
	if errors.As(err, &code) {
		return "本机操作失败。请检查目录可用性和访问权限。"
	}
	return strings.TrimSpace(err.Error())
}
