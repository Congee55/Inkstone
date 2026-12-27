//go:build windows

package main

import (
	"bytes"
	"context"
	"encoding/json"
	u "inkstone/syncadapters/client"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestTakeoverIndependentBackup(t *testing.T) {
	s, folder := archiveFixture(t)
	p, e := s.configureBackups(true, folder, 1, 7, true)
	if e != nil {
		t.Fatal(e)
	}
	now := time.Now()
	good, e := s.runScheduledBackup(now)
	if e != nil || good.SnapshotID == "" || good.Notes != 2 || good.Assets != 2 {
		t.Fatal("initial snapshot", good, e)
	}
	receipt := mustReadTakeover(t, good.Path)
	if e = os.WriteFile(filepath.Join(s.configHome, syncAutoFilename), []byte("opaque policy"), 0600); e != nil {
		t.Fatal(e)
	}
	b := takeoverBinder{}
	stop, e := bindInkstoneSync(b, s.configHome)
	if e != nil {
		t.Fatal(e)
	}
	defer stop()
	if !b["inkSyncTakeover"].(func(bool) takeoverState)(false).Archived {
		t.Fatal("not archived")
	}
	if r, e := s.runScheduledBackup(now.Add(2 * time.Hour)); e != nil || r.SnapshotID != "" {
		t.Fatal("unchanged vault backed up again", r, e)
	}
	if e = os.Remove(filepath.Join(s.root, noteDir, "note-b.json")); e != nil {
		t.Fatal(e)
	}
	if r, e := s.runScheduledBackup(now.Add(3 * time.Hour)); e == nil || r.SnapshotID != "" {
		t.Fatal("incomplete vault accepted", r)
	}
	restore, e := s.l30recover(p, good.SnapshotID, t.TempDir())
	if e != nil || restore.Notes != 2 || restore.Assets != 2 || restore.Path == s.root {
		t.Fatal("independent recovery", restore, e)
	}
	if !bytes.Equal(receipt, mustReadTakeover(t, good.Path)) {
		t.Fatal("old snapshot overwritten")
	}
}
func TestTakeoverVerifiedFolderRoundTrip(t *testing.T) {
	dir := t.TempDir()
	cfg := u.Request{Op: "create", Local: "fixture-client", Vault: "a53eaded-4404-4e1a-ab91-6def24b823ea", Provider: "folder", Endpoint: t.TempDir(), Confirm: true}
	root := filepath.Join(dir, "unified-sync")
	res := u.Run(context.Background(), root, cfg)
	if res.Error != "" {
		t.Fatal("establish real local fixture", res.Error)
	}
	wp := &winResumeStore{dir: filepath.Join(dir, "unified-connections-v1"), protect: windowsAIKeyCodec(true), unprotect: windowsAIKeyCodec(false)}
	wp.observe(cfg, res)
	cfg.Op = "persistent-start"
	cfg.ResumeOnOpen = true
	if r, _, _ := wp.scopeFor(&cfg); r.Error != "" || !r.Enabled {
		t.Fatal("approve fixture folder", r.Error)
	}
	if e := os.WriteFile(filepath.Join(dir, syncAutoFilename), []byte("retired schedule"), 0600); e != nil {
		t.Fatal(e)
	}
	b := takeoverBinder{}
	stop, e := bindInkstoneSync(b, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer stop()
	r := b.req(t, "resume-on-open", cfg.Local)
	resume, ok := r.Unified.(u.Reply)
	if !r.OK || !ok || !resume.Enabled || resume.Config["ResumeHandle"] == "" {
		t.Fatal("verified connection unavailable", r.Error)
	}
	cfg.ResumeHandle = resume.Config["ResumeHandle"]
	cfg.ResumeOnOpen = false
	call := func(op string) u.Reply {
		t.Helper()
		cfg.Op = op
		raw, _ := json.Marshal(cfg)
		rr := b.call(t, inkSyncRequest{Action: "unified", VaultID: cfg.Local, Unified: raw})
		o, ok := rr.Unified.(u.Reply)
		if !rr.OK || !ok || o.Error != "" {
			t.Fatal(op, rr.Error, o.Error)
		}
		return o
	}
	call("join")
	call("scan")
	cfg.Item = "24548f69-7fd0-4927-ab45-1efddab0d183"
	cfg.Kind = "note"
	cfg.Body = &u.Body{Note: json.RawMessage(`{"id":"24548f69-7fd0-4927-ab45-1efddab0d183","title":"Fixture only","schemaVersion":2,"doc":{"type":"doc","content":[]}}`)}
	wrote := call("commit")
	if wrote.Rev == "" {
		t.Fatal("missing write receipt")
	}
	cfg.Rev = wrote.Rev
	cfg.Body = nil
	got := call("read")
	if got.Body == nil || !bytes.Contains(got.Body.Note, []byte("Fixture only")) {
		t.Fatal("readback does not match")
	}
}
