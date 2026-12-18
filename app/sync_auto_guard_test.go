package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
	"time"
)

func TestSchedule214SameBytesNewRemoteVersion(t *testing.T) {
	f, d, q := fixture28(t)
	ctx := context.Background()
	now := time.Now()
	deltaFixture(t, d.store, 1, "原始已保存内容", false, "")
	if _, e := deltaSend(d, q); e != nil {
		t.Fatal(e)
	}
	profiles := testSyncStore(t)
	profiles.dir = d.dir
	approved := autoTestProfile(t, profiles, q)
	reopened := func() *syncSchedule {
		return openSyncSchedule(d.dir, profiles, func() *vaultStore { return d.store }, &syncGate{}, d.client)
	}
	s := reopened()
	if e := s.configure(ctx, approved, now); e != nil {
		t.Fatal(e)
	}
	f.mu.Lock()
	raw := bytes.Clone(f.files[deltaName])
	f.store(deltaName, raw)
	writes := f.attempts
	f.mu.Unlock()
	if e := s.tick(ctx, now.Add(time.Hour), false, ""); !errors.Is(e, errDeltaConflict) {
		t.Fatal("opaque head rewrite not held", e)
	}
	s = reopened()
	s.startOnce(now.Add(2 * time.Hour))
	if !s.current().Paused || s.current().Next != 0 {
		t.Fatal("pause lost on reopen")
	}
	if e := s.configure(ctx, approved, now); !errors.Is(e, errDeltaConflict) || !s.current().Paused {
		t.Fatal("timer edit cleared a pause", e)
	}
	f.mu.Lock()
	if writes != f.attempts || !bytes.Equal(raw, f.files[deltaName]) {
		t.Error("paused target written")
	}
	f.mu.Unlock()
	if _, e := deltaSend(d, q); e != nil {
		t.Fatal("explicit no-op confirm", e)
	}
	if e := s.configure(ctx, approved, now); e != nil || s.current().Paused {
		t.Fatal("reviewed head could not resume", e)
	}
}
func TestSchedule214InFlightDeletion(t *testing.T) {
	for _, phase := range []string{"staging", "publication"} {
		t.Run(phase, func(t *testing.T) {
			f, d, q := fixture28(t)
			ctx := context.Background()
			deltaFixture(t, d.store, 1, "已有原稿", false, "")
			if _, e := deltaSend(d, q); e != nil {
				t.Fatal(e)
			}
			profiles := testSyncStore(t)
			profiles.dir = d.dir
			s := openSyncSchedule(d.dir, profiles, func() *vaultStore { return d.store }, &syncGate{}, d.client)
			approved := autoTestProfile(t, profiles, q)
			if e := s.configure(ctx, approved, time.Now()); e != nil {
				t.Fatal(e)
			}
			deltaFixture(t, d.store, 2, "已保存的新正文", false, "")
			f.mu.Lock()
			before := bytes.Clone(f.files[deltaName])
			f.afterPut = func(f *dav28, k string) {
				if phase == "staging" && strings.HasPrefix(k, "note-") || phase == "publication" && k == deltaName {
					f.afterPut = nil
					deltaFixture(t, d.store, 3, "传输中删除", true, "")
				}
			}
			f.mu.Unlock()
			if e := s.tick(ctx, time.Now(), true, ""); !errors.Is(e, errSyncScheduleDeletes) || !s.current().Paused {
				t.Fatal("deletion not held", e, s.current())
			}
			f.mu.Lock()
			after := bytes.Clone(f.files[deltaName])
			attempts := f.attempts
			f.mu.Unlock()
			if phase == "staging" && !bytes.Equal(before, after) || phase == "publication" && bytes.Equal(before, after) {
				t.Fatal("unexpected publication")
			}
			m, e := decodeDelta(after)
			if e != nil || m.Notes["alpha"].Deleted {
				t.Fatal("remote deletion propagated", e)
			}
			s = openSyncSchedule(d.dir, profiles, func() *vaultStore { return d.store }, &syncGate{}, d.client)
			s.startOnce(time.Now())
			if !s.current().Paused {
				t.Fatal("lost durable pause")
			}
			_ = s.tick(ctx, time.Now().Add(24*time.Hour), false, "")
			f.mu.Lock()
			if f.attempts != attempts {
				t.Error("retried paused deletion")
			}
			f.mu.Unlock()
		})
	}
}
func TestSchedule214FolderOnlyAndLegacy(t *testing.T) {
	f, d, q, p, s := autoTestOpen(t, "webdav")
	ctx := context.Background()
	now := time.Now()
	approved := autoTestProfile(t, p, q)
	if e := s.configure(ctx, approved, now); e != nil {
		t.Fatal(e)
	}
	meta := map[string]any{"vaultId": "vault-01", "serial": 2, "folders": []string{"项目", "项目/测试", "空目录", "不会上传的空目录"}}
	if e := d.store.writeVault(vaultPatch{Meta: deltaJSON(meta)}); e != nil {
		t.Fatal(e)
	}
	f.reset()
	if e := s.tick(ctx, now, true, ""); e != nil {
		t.Fatal(e)
	}
	if n, _ := f.totals(); n != 0 {
		t.Fatal("published unused folder")
	}
	disk, e := deltaReadDisk(d.store, q.VaultID)
	if e != nil {
		t.Fatal(e)
	}
	key, e := deltaScope(disk, q)
	if e != nil {
		t.Fatal(e)
	}
	if e = os.Remove(d.headPath(key)); e != nil {
		t.Fatal(e)
	}
	if e = s.tick(ctx, now, true, ""); !errors.Is(e, errAutoHeadMissing) || !s.current().Paused {
		t.Fatal("legacy receipt not held", e, s.current())
	}
	if e = s.configure(ctx, approved, now); !errors.Is(e, errAutoHeadMissing) {
		t.Fatal(e)
	}
}
func TestSchedule214AttachmentDetachAndTombstones(t *testing.T) {
	f, d, q, p, s := autoTestOpen(t, "s3")
	ctx := context.Background()
	approved := autoTestProfile(t, p, q)
	if e := s.configure(ctx, approved, time.Now()); e != nil {
		t.Fatal(e)
	}
	body := map[string]any{"id": "alpha", "schemaVersion": 2, "title": "移除引用", "folder": "项目/测试", "doc": map[string]any{"type": "doc", "content": []any{}}}
	if e := d.store.writeVault(vaultPatch{Meta: deltaJSON(map[string]any{"vaultId": "vault-01", "serial": 2, "folders": []string{"项目", "项目/测试", "空目录"}}), Notes: []json.RawMessage{deltaJSON(body)}}); e != nil {
		t.Fatal(e)
	}
	f.reset()
	if e := s.tick(ctx, time.Now(), true, ""); !errors.Is(e, errSyncScheduleDeletes) || !s.current().Paused {
		t.Fatalf("attachment unlink %v", e)
	}
	if n, _ := f.totals(); n != 0 {
		t.Fatal("published unlink")
	}
	old := deltaManifest{Notes: map[string]deltaEntry{"previously-removed": {Deleted: true}}}
	if e := automaticDeletes(old, old); e != nil {
		t.Fatal("old tombstone blocked", e)
	}
	if e := automaticDeletes(deltaManifest{Notes: map[string]deltaEntry{}}, old); e != nil {
		t.Fatal("purging old confirmed marker blocked", e)
	}
}
