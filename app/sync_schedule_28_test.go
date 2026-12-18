package main

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"
)

func TestInkSync28DisableBeatsLateConfiguration(t *testing.T) {
	_, d, q, p, s := autoTestOpen(t, "webdav")
	approved := autoTestProfile(t, p, q)
	if e := s.configure(context.Background(), approved, time.Now()); e != nil {
		t.Fatal(e)
	}
	// Pause an update during validation, before the final lock and disk write.
	entered, release := make(chan struct{}), make(chan struct{})
	s.store = func() *vaultStore { close(entered); <-release; return d.store }
	done := make(chan error, 1)
	go func() { done <- s.configure(context.Background(), approved, time.Now()) }()
	<-entered
	if e := s.disable(); e != nil {
		close(release)
		t.Fatal(e)
	}
	close(release)
	e := <-done
	if e == nil || s.current().Enabled {
		t.Fatalf("late validation resurrected the disabled schedule, err=%v enabled=%v", e, s.current().Enabled)
	}
	if _, e := os.Stat(s.path()); !errors.Is(e, os.ErrNotExist) {
		t.Fatalf("disabled policy was written again: %v", e)
	}
}

func TestInkSync28StartupAndCustomInterval(t *testing.T) {
	t.Run("custom minutes", func(t *testing.T) {
		for _, m := range []int{1, 2, 7, 59, 90, 240, 1440, 10080} {
			if !validSyncMinutes(m) {
				t.Errorf("rejected valid user interval: %d", m)
			}
		}
		for _, m := range []int{-1, 0, 10081} {
			if validSyncMinutes(m) {
				t.Errorf("accepted invalid interval: %d", m)
			}
		}
	})
	t.Run("relaunch enabled target before next due time", func(t *testing.T) {
		f, d, q, p, s := autoTestOpen(t, "webdav")
		now := time.Now()
		if e := s.configure(context.Background(), autoTestProfile(t, p, q), now); e != nil {
			t.Fatal(e)
		}
		deltaFixture(t, d.store, 2, "重新打开后应仅发布一次", false, "")
		f.reset()
		fresh := openSyncSchedule(d.dir, p, func() *vaultStore { return d.store }, &syncGate{}, d.client)
		ctx, cancel := context.WithTimeout(context.Background(), 1200*time.Millisecond)
		defer cancel()
		stopped := make(chan struct{})
		go func() {
			defer close(stopped)
			fresh.loop(ctx, 10*time.Millisecond, func() time.Time { return now.Add(time.Second) })
		}()
		for ctx.Err() == nil && fresh.current().LastOK == 0 {
			time.Sleep(5 * time.Millisecond)
		}
		cancel()
		<-stopped
		if got, _ := f.totals(); got != 2 || fresh.current().LastOK == 0 {
			t.Fatalf("relaunch expected note and manifest, got writes=%d, state=%+v", got, fresh.current())
		}
	})
}

func TestInkSync28StartupRespectsConsentAndPauses(t *testing.T) {
	f, d, q, p, s := autoTestOpen(t, "webdav")
	now := time.Now()
	off := false
	approved := autoTestProfile(t, p, q)
	approved.AutoMinutes = 90
	approved.AutoOnOpen = &off
	if e := s.configure(context.Background(), approved, now); e != nil {
		t.Fatal(e)
	}
	f.reset()
	fresh := func() *syncSchedule {
		return openSyncSchedule(d.dir, p, func() *vaultStore { return d.store }, &syncGate{}, d.client)
	}
	open := fresh()
	if got := open.current(); got.OnOpen || got.Minutes != 90 {
		t.Fatal("did not keep startup opt-out or user interval", got)
	}
	launch := now.Add(24 * time.Hour)
	open.startOnce(launch)
	if e := open.tick(context.Background(), launch, false, ""); e != nil {
		t.Fatal(e)
	}
	if st := open.current(); st.LastRun != 0 || st.Next != launch.Add(90*time.Minute).UnixMilli() {
		t.Fatal("overdue run ignored opt-out", st)
	}
	// Neither a manual operation nor repeated notifications can consume a
	// second launch. A retry with a later deadline may not be accelerated.
	approved.AutoOnOpen = nil
	if e := s.configure(context.Background(), approved, now); e != nil {
		t.Fatal(e)
	}
	retry := *s.policy
	retry.Failures = 1
	if e := s.save(&retry); e != nil {
		t.Fatal(e)
	}
	open = fresh()
	open.startOnce(now.Add(time.Minute))
	if got := open.current().Next; got != retry.Next {
		t.Fatal("launch skipped backoff", got)
	}
	retry.Paused = true
	retry.Failures = 0
	retry.Next = 0
	if e := s.save(&retry); e != nil {
		t.Fatal(e)
	}
	open = fresh()
	open.startOnce(launch)
	if e := open.tick(context.Background(), launch, false, ""); e != nil {
		t.Fatal(e)
	}
	if !open.current().Paused || open.current().LastRun != 0 {
		t.Fatal("launch ignored pause")
	}
	if e := s.disable(); e != nil {
		t.Fatal(e)
	}
	open = fresh()
	open.startOnce(launch)
	if e := open.tick(context.Background(), launch, false, ""); e != nil {
		t.Fatal(e)
	}
	if open.current().Enabled || open.progress(false) != nil {
		t.Fatal("unenrolled target started work")
	}
	if writes, _ := f.totals(); writes != 0 {
		t.Fatal("unapproved publish", writes)
	}
}

func TestInkSync28DisableFailureIsRecoverable(t *testing.T) {
	_, _, q, p, s := autoTestOpen(t, "webdav")
	approved := autoTestProfile(t, p, q)
	if e := s.configure(context.Background(), approved, time.Now()); e != nil {
		t.Fatal(e)
	}
	before := s.generationNow()
	// A directory at the expected path emulates an inaccessible local
	// configuration without requiring chmod or a privileged test account.
	old := s.path() + ".fixture"
	if e := os.Rename(s.path(), old); e != nil {
		t.Fatal(e)
	}
	if e := os.Mkdir(s.path(), 0700); e != nil {
		t.Fatal(e)
	}
	if e := s.disable(); e == nil {
		t.Fatal("reported success without checking the path")
	}
	if st := s.current(); st.Enabled || !st.OffPending || st.Reason == "" {
		t.Fatal("missing explicit retry state", st)
	}
	if e := os.Remove(s.path()); e != nil {
		t.Fatal(e)
	}
	if e := os.Rename(old, s.path()); e != nil {
		t.Fatal(e)
	}
	if e := s.disable(); e != nil {
		t.Fatal(e)
	}
	if st := s.current(); st.Enabled || st.OffPending || st.Reason != "" {
		t.Fatal("retry did not complete", st)
	}
	if e := s.configureAt(context.Background(), approved, time.Now(), before); e == nil {
		t.Fatal("late native ticket undid Off")
	}
	if _, e := os.Stat(s.path()); !errors.Is(e, os.ErrNotExist) {
		t.Fatal("configuration was resurrected", e)
	}
}
