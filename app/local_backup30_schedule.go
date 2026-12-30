package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"
)

type l30State struct {
	Local    string `json:"local"`
	Target   string `json:"target"`
	Enabled  bool   `json:"enabled"`
	Covered  int64  `json:"coveredAt"`
	Pending  int    `json:"pendingCount"`
	First    int64  `json:"firstDirtyAt"`
	Failures int    `json:"failures"`
	Warning  bool   `json:"warning"`
	Message  string `json:"message"`
}
type l30Ledger struct {
	Vault, Dir, Meta        string
	History                 bool
	Covered, First, LastTry int64
	Failures, Pending       int
	Disk                    map[string]string
	Snapshot                string
}

func (s *vaultStore) l30ledger(p archivePolicy) (file string, l l30Ledger, e error) {
	file, _, e = s.backupPolicyIdentity()
	if e != nil {
		return
	}
	file += ".local30"
	b, e := readChecked(file, 32<<20)
	if e == nil {
		if json.Unmarshal(b, &l) != nil {
			return file, l, errors.New("备份覆盖记录损坏，未覆盖历史")
		}
	} else if !os.IsNotExist(e) {
		return
	}
	if l.Vault != p.VaultID || l.Dir != p.Dir {
		l = l30Ledger{Vault: p.VaultID, Dir: p.Dir}
	}
	return file, l, nil
}
func l30save(file string, l l30Ledger) error {
	b, e := json.Marshal(l)
	if e != nil {
		return e
	}
	return saveAtomic(file, b)
}
func (s *vaultStore) l30identity() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, e := readChecked(filepath.Join(s.root, vaultState), maxStateSize)
	if e != nil {
		return "", e
	}
	var m archiveMeta
	if e = json.Unmarshal(b, &m); e != nil {
		return "", e
	}
	if m.LocalNamespace != "" {
		return m.LocalNamespace, nil
	}
	return m.VaultID, nil
}
func (s *vaultStore) l30dirty(l l30Ledger, p archivePolicy) (n int, metadata bool, e error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ids, e := s.snapshotIDs()
	if e != nil {
		return
	}
	raw, e := readChecked(filepath.Join(s.root, vaultState), maxStateSize)
	if e != nil {
		return
	}
	_, m, e := archiveMetaBytes(raw)
	if e != nil {
		return
	}
	if m.VaultID != p.VaultID {
		return 0, false, errBadIdentity
	}
	seen := map[string]bool{}
	for _, id := range ids {
		seen[id] = true
		b, er := s.diskNote(id)
		if er != nil {
			return n, false, er
		}
		if b == nil {
			return n, false, errBadDocument
		}
		if l.Disk[id] != vaultHash(b) {
			n++
		}
	}
	for id := range l.Disk {
		if !seen[id] {
			n++
		}
	}
	return n, l.Meta != l30logicalMeta(m) || l.History != p.History, nil
}
func l30status(p archivePolicy, l l30Ledger, local string, now time.Time) l30State {
	out := l30State{Local: local, Target: "local", Enabled: p.Enabled, Covered: l.Covered, Pending: l.Pending, First: l.First, Failures: l.Failures}
	dirty := l.Pending > 0 || l.First > 0
	out.Warning = p.Enabled && (l.Failures >= 3 || dirty && l.First > 0 && now.Sub(time.UnixMilli(l.First)) >= time.Duration(p.Hours)*time.Hour)
	switch {
	case !p.Enabled:
		out.Message = "未开启本机自动备份"
	case l.Failures > 0:
		out.Message = "本机备份未完成，请检查备份目录、可用空间和笔记完整性"
	case out.Warning:
		out.Message = "有改动超过备份周期，可立即补备"
	case dirty:
		out.Message = "已保存到本机，等待增量备份"
	case l.Covered > 0:
		out.Message = "已最新（覆盖至当前改动）"
	default:
		out.Message = "等待首次增量备份"
	}
	return out
}
func (s *vaultStore) l30statusNow(now time.Time) (l30State, error) {
	p, e := s.backupPolicy()
	if e != nil {
		return l30State{}, e
	}
	id, e := s.l30identity()
	if e != nil {
		return l30State{}, e
	}
	_, l, e := s.l30ledger(p)
	if e != nil {
		return l30State{}, e
	}
	st := l30status(p, l, id, now)
	if p.Enabled && l.Snapshot != "" {
		scope, e := s.l30location(p)
		if e == nil {
			var pool l30Pool
			pool, e = l30pool(p, scope, false)
			if e == nil && l30ID.MatchString(l.Snapshot) {
				e = guardFile(filepath.Join(pool.snaps, l.Snapshot+".json"), false)
			}
		}
		if e != nil {
			st.Warning = true
			st.Message = "无法访问上次本机恢复点，请重新连接备份目录或立即补备"
		}
	}
	return st, nil
}

// Event-driven: a 30s quiet window on durable saves, immediate checks on resume/
// sync, and an hourly (configurable) coverage threshold. Scan on startup even
// if the process died before a dirty notification reached disk.
func (s *vaultStore) l30attempt(now time.Time, force bool) (r archiveReceipt, err error) {
	l30Gate.Lock()
	defer l30Gate.Unlock()
	p, err := s.backupPolicy()
	if err != nil {
		return
	}
	if !p.Enabled {
		if force {
			return r, errors.New("请先选择本机备份目录并开启自动备份")
		}
		return
	}
	file, l, err := s.l30ledger(p)
	if err != nil {
		return
	}
	nowms := now.UnixMilli()
	if !force && l.Failures > 0 && l.LastTry > 0 && nowms >= l.LastTry && nowms-l.LastTry < min(900000, int64(30000)<<min(l.Failures-1, 5)) {
		return
	}
	fail := func(cause error) error {
		l.Failures++
		l.LastTry = nowms
		if l.First == 0 {
			l.First = nowms
		}
		if e := l30save(file, l); e != nil {
			return errors.Join(cause, e)
		}
		return cause
	}
	n, meta, err := s.l30dirty(l, p)
	if err != nil {
		return r, fail(err)
	}
	priorFirst := l.First
	dirty := n > 0 || meta || l.Snapshot == ""
	if dirty {
		if l.First == 0 {
			l.First = nowms
		}
	} else {
		l.First = 0
	}
	changed := n != l.Pending
	l.Pending = n
	// A note fingerprint does not cover external deletion or damage to its attachments.
	// Audit at most once per configured period, without creating another unchanged point.
	auditDue := l.LastTry <= 0 || nowms < l.LastTry || nowms-l.LastTry >= int64(time.Duration(p.Hours)*time.Hour/time.Millisecond)
	if !force && !dirty && l.Failures == 0 && !auditDue {
		if changed || priorFirst != l.First {
			return r, l30save(file, l)
		}
		return
	}
	if !force && dirty && l.Covered > 0 && now.Before(time.UnixMilli(l.Covered).Add(time.Duration(p.Hours)*time.Hour)) {
		return r, l30save(file, l)
	}
	l.LastTry = nowms
	if err = l30save(file, l); err != nil {
		return
	}
	var disk map[string]string
	var mh string
	previousID := l.Snapshot
	r, disk, mh, err = s.l30snapshot(p, now)
	if err != nil {
		return r, fail(err)
	}
	// Detect edits during lengthy original-file copying. The immutable snapshot
	// is still valid at capture; a later save must remain pending, never covered.
	l.Snapshot = r.SnapshotID
	l.Disk = disk
	l.Meta = mh
	l.History = p.History
	l.Failures = 0
	l.First = 0
	l.Pending = 0
	// Verifying unchanged contents must not postpone the next backup of an actual edit.
	l.Covered, err = strconv.ParseInt(r.SnapshotID[:13], 10, 64)
	if err != nil {
		return r, err
	}
	if n2, m2, e2 := s.l30dirty(l, p); e2 != nil {
		if er := l30save(file, l); er != nil {
			return r, er
		}
		return r, fail(e2)
	} else if n2 > 0 || m2 {
		l.First = nowms
		l.Pending = n2
	}
	if !force && !dirty && r.SnapshotID == previousID {
		// A verified existing point is not a newly created user-visible backup.
		r = archiveReceipt{}
	}
	return r, l30save(file, l)
}

type l30Controller struct {
	s                     *vaultStore
	mu                    sync.Mutex
	timer                 *time.Timer
	idle                  time.Duration
	due                   time.Time
	firstSave             time.Time
	stopped               bool
	working, rerun, force bool
	done                  chan struct{}
}

func (c *l30Controller) queue(delay time.Duration, force bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.stopped {
		return
	}
	c.force = c.force || force
	if c.working {
		c.rerun = true
		return
	}
	if c.timer != nil {
		if delay != c.idle && time.Now().Add(delay).After(c.due) {
			return
		}
		c.timer.Stop()
	}
	now := time.Now()
	if delay == c.idle && delay > 0 {
		if c.firstSave.IsZero() {
			c.firstSave = now
		}
		if capDelay := time.Until(c.firstSave.Add(3 * c.idle)); capDelay < delay {
			delay = max(time.Duration(0), capDelay)
		}
	}
	c.due = now.Add(delay)
	c.timer = time.AfterFunc(delay, c.fire)
}
func (c *l30Controller) fire() {
	c.mu.Lock()
	if c.stopped || c.working {
		c.mu.Unlock()
		return
	}
	if time.Until(c.due) > time.Millisecond {
		c.mu.Unlock()
		return
	}
	c.firstSave = time.Time{}
	c.working = true
	c.timer = nil
	c.done = make(chan struct{})
	force := c.force
	c.force = false
	c.mu.Unlock()
	c.s.l30attempt(time.Now(), force)
	c.mu.Lock()
	c.working = false
	close(c.done)
	r := c.rerun
	c.rerun = false
	c.mu.Unlock()
	if r {
		c.queue(250*time.Millisecond, false)
	} else {
		c.arm()
	}
}
func (c *l30Controller) arm() {
	p, e := c.s.backupPolicy()
	if e != nil || !p.Enabled {
		return
	}
	_, l, e := c.s.l30ledger(p)
	if e != nil {
		return
	}
	if l.First <= 0 && l.Failures == 0 {
		return
	}
	next := time.Until(time.UnixMilli(l.Covered).Add(time.Duration(p.Hours) * time.Hour))
	if l.Failures > 0 {
		next = time.Until(time.UnixMilli(l.LastTry).Add(time.Duration(min(900000, int64(30000)<<min(l.Failures-1, 5))) * time.Millisecond))
	}
	if next < time.Second {
		next = time.Second
	}
	c.mu.Lock()
	if !c.stopped && !c.working && c.timer == nil {
		c.due = time.Now().Add(next)
		c.timer = time.AfterFunc(next, c.fire)
	}
	c.mu.Unlock()
}

// Avoid waking the disk each minute from the old renderer polling loop.
func (s *vaultStore) l30uiPolicy() (archivePolicy, error) {
	p, e := s.backupPolicy()
	if e != nil {
		return p, e
	}
	_, l, e := s.l30ledger(p)
	if e != nil {
		return p, e
	}
	if l.Covered > 0 {
		p.Last = l.Covered
	}
	return p, nil
}

var l30reg struct {
	sync.RWMutex
	c *l30Controller
}

func l30controller(s *vaultStore) *l30Controller {
	l30reg.Lock()
	defer l30reg.Unlock()
	if l30reg.c != nil && l30reg.c.s == s {
		return l30reg.c
	}
	if l30reg.c != nil {
		l30reg.c.mu.Lock()
		l30reg.c.stopped = true
		if l30reg.c.timer != nil {
			l30reg.c.timer.Stop()
		}
		l30reg.c.mu.Unlock()
	}
	l30reg.c = &l30Controller{s: s, idle: 30 * time.Second}
	return l30reg.c
}
func l30wake(s *vaultStore, kind string) {
	l30reg.RLock()
	c := l30reg.c
	l30reg.RUnlock()
	if c == nil || s != nil && s != c.s {
		return
	}
	delay := time.Duration(0)
	if kind == "save" {
		delay = c.idle
	}
	c.queue(delay, kind == "tray")
}
func l30exit(limit time.Duration) {
	l30reg.RLock()
	c := l30reg.c
	l30reg.RUnlock()
	if c == nil {
		return
	}
	done := make(chan struct{})
	go func() { c.s.l30attempt(time.Now(), true); close(done) }()
	select {
	case <-done:
	case <-time.After(limit):
	}
}
