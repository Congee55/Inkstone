package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The production scheduler creates incremental manifests, not ZIP files. Prove
// the recovery point by actually restoring both notes and historical assets.
func TestIncrementalAuditPreservesRecoverablePoint43(t *testing.T) {
	for _, kind := range []string{"missing-history", "same-size-history", "missing-note"} {
		t.Run(kind, func(t *testing.T) {
			s, folder := archiveFixture(t)
			p, e := s.configureBackups(true, folder, 1, 1, true)
			if e != nil {
				t.Fatal(e)
			}
			at := time.Now()
			good, e := s.runScheduledBackup(at)
			if e != nil || good.SnapshotID == "" || good.Notes != 2 {
				t.Fatal(good, e)
			}
			id := archiveHash([]byte("history only")) + ".txt"
			src := filepath.Join(s.root, attachmentDir, id)
			switch kind {
			case "missing-history":
				e = os.Remove(src)
			case "same-size-history":
				e = os.WriteFile(src, []byte("history BAD!"[:len("history only")]), 0600)
			case "missing-note":
				e = os.Remove(filepath.Join(s.root, noteDir, "note-b.json"))
			}
			if e != nil {
				t.Fatal(e)
			}
			if r, e := s.runScheduledBackup(at.Add(time.Hour)); e == nil || r.SnapshotID != "" {
				t.Fatalf("damaged source reported covered: %+v %v", r, e)
			}
			if _, e = os.Stat(good.Path); e != nil {
				t.Fatal("previous manifest lost", e)
			}
			_, ledger, e := s.l30ledger(p)
			if e != nil || ledger.Snapshot != good.SnapshotID || ledger.Failures < 1 {
				t.Fatal(ledger, e)
			}
			dest := t.TempDir()
			restored, e := s.l30recover(p, good.SnapshotID, dest)
			if e != nil || restored.Notes != 2 || restored.Assets != 2 {
				t.Fatal(restored, e)
			}
			old, e := os.ReadFile(filepath.Join(restored.Path, attachmentDir, id))
			if e != nil || !bytes.Equal(old, []byte("history only")) {
				t.Fatal("historical bytes not restored", e)
			}
			for _, id := range []string{"note-a", "note-b"} {
				if _, e = os.Stat(filepath.Join(restored.Path, noteDir, id+".json")); e != nil {
					t.Fatal("missing restored document", e)
				}
			}
		})
	}
}
func TestHealthyIncrementalAuditReusesPoint43(t *testing.T) {
	s, d := archiveFixture(t)
	p, e := s.configureBackups(true, d, 1, 1, true)
	if e != nil {
		t.Fatal(e)
	}
	at := time.Now()
	first, e := s.runScheduledBackup(at)
	if e != nil {
		t.Fatal(e)
	}
	r, e := s.runScheduledBackup(at.Add(time.Hour))
	if e != nil || r.SnapshotID != "" || r.Path != "" {
		t.Fatal("unchanged audit did not reuse point", r, e)
	}
	_, ledger, e := s.l30ledger(p)
	if e != nil || ledger.Snapshot != first.SnapshotID || ledger.Covered != at.UnixMilli() || ledger.LastTry != at.Add(time.Hour).UnixMilli() {
		t.Fatal(ledger, e)
	}
	if r, e = s.runScheduledBackup(at.Add(61 * time.Minute)); e != nil || r.Path != "" {
		t.Fatal("audited inside quiet interval", r, e)
	}
}
