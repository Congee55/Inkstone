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
	"sync/atomic"
	"testing"
	"time"
)

func autoTestProfile(t *testing.T, profiles *syncProfileStore, q inkSyncRequest) inkSyncRequest {
	t.Helper()
	in := q
	in.Action = "profile-save"
	in.Remember = true
	if _, e := profiles.manage(in); e != nil {
		t.Fatal(e)
	}
	q.UseStored = true
	q.Password = ""
	q.SecretKey = ""
	q.Token = ""
	q.SessionToken = ""
	q.AutoMinutes = 5
	return q
}
func autoTestOpen(t *testing.T, mode string) (*deltaTLS, *deltaService, inkSyncRequest, *syncProfileStore, *syncSchedule) {
	t.Helper()
	f, d, q := newDeltaHTTPS(t, mode)
	deltaFixture(t, d.store, 1, "手动建立基线", false, "")
	if _, e := deltaSend(d, q); e != nil {
		t.Fatal(e)
	}
	p := testSyncStore(t)
	p.dir = d.dir
	sched := openSyncSchedule(d.dir, p, func() *vaultStore { return d.store }, &syncGate{}, d.client)
	return f, d, q, p, sched
}

func TestInkSync27ScheduleWebDAV(t *testing.T) {
	f, d, q, p, s := autoTestOpen(t, "webdav")
	now := time.Now()
	f.reset()
	if s.current().Enabled {
		t.Fatal("enabled by default")
	}
	if e := s.tick(context.Background(), now.Add(time.Hour), false, ""); e != nil {
		t.Fatal(e)
	}
	if n, _ := f.totals(); n != 0 {
		t.Fatal("unapproved publish")
	}
	if e := s.configure(context.Background(), q, now); e == nil {
		t.Fatal("accepted temporary credentials")
	}
	approved := autoTestProfile(t, p, q)
	if e := s.configure(context.Background(), approved, now); e != nil {
		t.Fatal(e)
	}
	disk, e := os.ReadFile(s.path())
	if e != nil || bytes.Contains(disk, []byte(q.Password)) || bytes.Contains(disk, []byte(q.Endpoint)) {
		t.Fatal("policy not encrypted", e)
	}
	s = openSyncSchedule(d.dir, p, func() *vaultStore { return d.store }, &syncGate{}, d.client)
	if state := s.current(); !state.Enabled || state.Paused || state.Minutes != 5 || state.Next != now.Add(5*time.Minute).UnixMilli() {
		t.Fatal("bad reopened policy", state)
	}
	deltaFixture(t, d.store, 2, "已保存的新编辑", false, "")
	if e := s.tick(context.Background(), now.Add(time.Minute), false, ""); e != nil {
		t.Fatal(e)
	}
	if n, _ := f.totals(); n != 0 {
		t.Fatal("ran before due")
	}
	lease, e := s.gate.reserve(now.Add(4 * time.Minute))
	if e != nil {
		t.Fatal(e)
	}
	if e = s.tick(context.Background(), now.Add(6*time.Minute), false, ""); e != nil {
		t.Fatal(e)
	}
	if n, _ := f.totals(); n != 0 {
		t.Fatal("ran during multi-step manual reservation")
	}
	leave, e := s.gate.enter(lease, now.Add(6*time.Minute))
	if e != nil {
		t.Fatal(e)
	}
	leave()
	s.gate.release(lease)
	if e = s.tick(context.Background(), now.Add(6*time.Minute), false, ""); e != nil {
		t.Fatal(e)
	}
	if n, _ := f.totals(); n != 2 {
		t.Fatal("not incremental, expected note + manifest", n)
	}
	m, e := deltaReadDisk(d.store, q.VaultID)
	if e != nil {
		t.Fatal(e)
	}
	key, e := deltaScope(m, q)
	if e != nil {
		t.Fatal(e)
	}
	base, e := d.base(key)
	if e != nil || !bytes.Equal(deltaJSON(base), f.manifest()) {
		t.Fatal("published but did not verify/persist baseline", e)
	}
	if state := s.current(); state.LastOK != now.Add(6*time.Minute).UnixMilli() || state.Paused {
		t.Fatal("schedule did not record readback", state)
	}
	// A second device's actual HTTP commit (same test transport and vault ID
	// but independent disk and baseline) must not be overwritten automatically.
	other := deltaServiceFor(t, d.client)
	deltaFixture(t, other.store, 1, "本机副本", false, "")
	r := q
	r.Action = "delta-pull"
	preview, e := other.run(context.Background(), r)
	if e != nil {
		t.Fatal(e)
	}
	r.DeltaTicket = preview.Delta.Ticket
	r.Action = "delta-ready"
	if _, e = other.run(context.Background(), r); e != nil {
		t.Fatal(e)
	}
	// Other's conflict-copy is deliberately not written here; it is enough to
	// emulate the second publish directly with the real conditional protocol.
	ob, e := openDeltaObject(context.Background(), d.client, q)
	if e != nil {
		t.Fatal(e)
	}
	raw, tag, missing, e := ob.get(deltaName, deltaLimit)
	if e != nil || missing {
		t.Fatal(e)
	}
	previous, e := decodeDelta(raw)
	if e != nil {
		t.Fatal(e)
	}
	previous.Generation++
	previous.Folders = append(previous.Folders, "远端新增")
	if _, e = ob.publish(deltaJSON(previous), tag); e != nil {
		t.Fatal(e)
	}
	f.reset()
	deltaFixture(t, d.store, 3, "未提交冲突", false, "")
	if e = s.tick(context.Background(), now.Add(12*time.Minute), false, ""); !errors.Is(e, errDeltaConflict) {
		t.Fatal("failed to notice remote changes", e)
	}
	if state := s.current(); !state.Paused || !strings.Contains(state.Reason, "手动拉取") {
		t.Fatal("did not pause visibly", state)
	}
	if n, _ := f.totals(); n != 0 {
		t.Fatal("scheduled force overwrite", n)
	}
	if !bytes.Equal(deltaJSON(previous), f.manifest()) {
		t.Fatal("remote changed")
	}
	t.Log("OFF default, encrypted restart, full manual lease, 2-object delta and verified base, pauses on concurrent remote commit")
}
func TestInkSync27ScheduleDestructiveOrForeignTargets(t *testing.T) {
	for _, fault := range []string{"trash", "folder-delete", "changed-credential", "auth", "different-vault", "new-target"} {
		t.Run(fault, func(t *testing.T) {
			f, d, q, p, s := autoTestOpen(t, "webdav")
			now := time.Now()
			approved := autoTestProfile(t, p, q)
			if e := s.configure(context.Background(), approved, now); e != nil {
				t.Fatal(e)
			}
			f.reset()
			switch fault {
			case "trash":
				deltaFixture(t, d.store, 2, "用户移除", true, "")
			case "folder-delete":
				patch := vaultPatch{Meta: json.RawMessage("{\"vaultId\":\"vault-01\",\"serial\":2,\"current\":\"beta\",\"folders\":[\"项目\",\"项目/测试\"]}")}
				if e := d.store.writeVault(patch); e != nil {
					t.Fatal(e)
				}
			case "changed-credential", "new-target":
				q.Action = "profile-save"
				q.Remember = true
				if fault == "changed-credential" {
					q.Password = "only-a-fixture"
				} else {
					q.Endpoint += "-new"
				}
				if _, e := p.manage(q); e != nil {
					t.Fatal(e)
				}
			case "different-vault":
				other := deltaServiceFor(t, d.client)
				deltaFixture(t, other.store, 1, "同编号不同磁盘位置", false, "")
				s.store = func() *vaultStore { return other.store }
			case "auth":
				c := *d.client
				c.Transport = inkTransport(func(req *http.Request) (*http.Response, error) {
					return mockedInkResponse(403, "secret server error"), nil
				})
				s.delta.client = &c
			}
			if e := s.tick(context.Background(), now.Add(5*time.Minute), false, ""); e == nil {
				t.Fatal("condition did not block")
			}
			if state := s.current(); !state.Paused || strings.Contains(state.Reason, "secret server error") {
				t.Fatal("wrong pause state", state)
			}
			if n, _ := f.totals(); n != 0 {
				t.Fatal("paused operation wrote remote", n)
			}
			if e := s.disable(); e != nil {
				t.Fatal(e)
			}
			if s.current().Enabled {
				t.Fatal("did not turn off")
			}
		})
	}
}
func TestInkSync27ScheduleTimerCancelAndBackoff(t *testing.T) {
	t.Run("ticker and native stop under manual competition", func(t *testing.T) {
		f, d, q, p, s := autoTestOpen(t, "s3")
		now := time.Now()
		if e := s.configure(context.Background(), autoTestProfile(t, p, q), now); e != nil {
			t.Fatal(e)
		}
		deltaFixture(t, d.store, 2, "定期新增", false, "")
		f.reset()
		started := make(chan struct{})
		end := make(chan struct{})
		var mark sync.Once
		c := *d.client
		original := c.Transport
		c.Transport = inkTransport(func(r *http.Request) (*http.Response, error) {
			if r.Method == "GET" && strings.HasSuffix(r.URL.Path, deltaName) {
				mark.Do(func() { close(started) })
				select {
				case <-r.Context().Done():
					return nil, r.Context().Err()
				case <-end:
				}
			}
			return original.RoundTrip(r)
		})
		s.delta.client = &c
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		go func() {
			defer close(done)
			s.loop(ctx, 15*time.Millisecond, func() time.Time { return now.Add(10 * time.Minute) })
		}()
		defer func() { cancel(); <-done; close(end) }()
		select {
		case <-started:
		case <-time.After(5 * time.Second):
			t.Fatal("native ticker did not run")
		}
		if !s.current().Busy {
			t.Fatal("missing busy status")
		}
		if _, e := s.gate.reserve(now); !errors.Is(e, errSyncBusy) {
			t.Fatal("manual operation overlapped active background", e)
		}
		if err := s.disable(); err != nil {
			t.Fatal(err)
		}
		cancel()
		select {
		case <-done:
		case <-time.After(2 * time.Second):
			t.Fatal("cancel did not reach native HTTPS request")
		}
		if n, _ := f.totals(); n != 0 {
			t.Fatal("disabled scheduler wrote data", n)
		}
		if s.current().Enabled {
			t.Fatal("stopped task reenabled its policy")
		}
	})
	t.Run("bounded temporary errors", func(t *testing.T) {
		f, d, q, p, s := autoTestOpen(t, "webdav")
		now := time.Now()
		if e := s.configure(context.Background(), autoTestProfile(t, p, q), now); e != nil {
			t.Fatal(e)
		}
		f.reset()
		var requests atomic.Int64
		c := *d.client
		c.Transport = inkTransport(func(r *http.Request) (*http.Response, error) {
			requests.Add(1)
			return mockedInkResponse(503, "synthetic service busy"), nil
		})
		s.delta.client = &c
		for i, m := range []int{5, 15, 35} {
			attempt := now.Add(time.Duration(m) * time.Minute)
			if e := s.tick(context.Background(), attempt, false, ""); e == nil {
				t.Fatal("false success")
			}
			st := s.current()
			if i < 2 {
				want := attempt.Add(time.Duration(5<<uint(i+1)) * time.Minute).UnixMilli()
				if st.Next != want || st.Paused {
					t.Fatal("wrong bounded delay", st, want)
				}
			} else if !st.Paused || st.Next != 0 {
				t.Fatal("did not stop after retry budget", st)
			}
		}
		_ = s.tick(context.Background(), now.Add(time.Hour), false, "")
		if requests.Load() != 3 {
			t.Fatal("retry loop exceeded budget", requests.Load())
		}
		if n, _ := f.totals(); n != 0 {
			t.Fatal("fault wrote remote", n)
		}
	})
}
func TestInkSync27ScheduleLocalGitAndInterruptedReceipt(t *testing.T) {
	d := deltaServiceFor(t, nil)
	deltaFixture(t, d.store, 1, "原始 Git 版本", false, "")
	profiles := testSyncStore(t)
	clock := time.Now()
	fresh := func() *syncSchedule {
		return openSyncSchedule(d.dir, profiles, func() *vaultStore { return d.store }, &syncGate{}, nil)
	}
	s := fresh()
	q := inkSyncRequest{Provider: "git", VaultID: "vault-01", AutoMinutes: 5}
	if e := s.configure(context.Background(), q, clock); !errors.Is(e, errSyncScheduleBase) {
		t.Fatal("scheduled an uninitialized Git target", e)
	}
	if _, e := os.Stat(filepath.Join(d.dir, "git-v2-vault-01")); !os.IsNotExist(e) {
		t.Fatal("configuration created a repository")
	}
	first, e := deltaSend(d, q)
	if e != nil {
		t.Fatal(e)
	}
	if e = s.configure(context.Background(), q, clock); e != nil {
		t.Fatal(e)
	}
	deltaFixture(t, d.store, 2, "定期 Git 版本", false, "")
	if e = s.tick(context.Background(), clock.Add(5*time.Minute), false, ""); e != nil {
		t.Fatal(e)
	}
	g, e := openDeltaGit(d.dir, q.VaultID, "", "")
	if e != nil || g.head == first.Commit {
		t.Fatal("native Git version not created", e)
	}
	obj, e := g.repo.readCommit(g.head)
	if e != nil || obj.parent != first.Commit {
		t.Fatal("old Git history replaced", e)
	}
	p := *s.policy
	p.InFlight = true
	if e = s.save(&p); e != nil {
		t.Fatal(e)
	}
	stopped := fresh()
	if st := stopped.current(); !st.Paused || !strings.Contains(st.Reason, "中断") {
		t.Fatal("restart retried ambiguous commit", st)
	}
	if e = stopped.tick(context.Background(), clock.Add(time.Hour), false, ""); e != nil {
		t.Fatal(e)
	}
	if head, e := g.repo.head(); e != nil || head != g.head {
		t.Fatal("unexpected restart write", e)
	}
}
