package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

// An externally missing note is different from a trash operation that the
// writer confirmed. A truncated snapshot must never evict a good backup.
func TestArchiveDoesNotRotateAfterObservedNoteVanishes(t *testing.T) {
	s, folder := archiveFixture(t)
	if _, err := s.configureBackups(true, folder, 1, 1, true); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	good, err := s.runScheduledBackup(now)
	if err != nil || good.Notes != 2 {
		t.Fatalf("initial archive: %+v %v", good, err)
	}
	before, err := s.backupPolicy()
	if err != nil {
		t.Fatal(err)
	}
	if err = os.Remove(filepath.Join(s.root, noteDir, "note-b.json")); err != nil {
		t.Fatal(err)
	}
	if r, e := s.runScheduledBackup(now.Add(2 * time.Hour)); e == nil || r.Path != "" {
		t.Errorf("missing note produced a successful backup: %+v", r)
	}
	if check, e := verifyArchive(good.Path, ""); e != nil || check.Notes != 2 {
		t.Errorf("last complete backup not preserved: %+v %v", check, e)
	}
	if after, e := s.backupPolicy(); e != nil || !reflect.DeepEqual(before, after) {
		t.Errorf("failed run changed receipts: %+v %v", after, e)
	}
}

func TestVaultHealthReportsObservedNoteVanishes(t *testing.T) {
	s, _ := archiveFixture(t)
	if err := os.Remove(filepath.Join(s.root, noteDir, "note-b.json")); err != nil {
		t.Fatal(err)
	}
	before := dataSnapshot(t, s)
	health, err := s.health()
	if err != nil || health.NoteCount != 1 {
		t.Fatalf("health: %+v %v", health, err)
	}
	if !reflect.DeepEqual(before, dataSnapshot(t, s)) {
		t.Fatal("health check rewrote the vault")
	}
	for _, issue := range health.Issues {
		if issue.NoteID == "note-b" && issue.Code == "missing" {
			return
		}
	}
	t.Fatalf("missing observed note not reported: %+v", health.Issues)
}

func TestVaultRelocateRejectsIncompleteOrChangedCopies(t *testing.T) {
	for _, kind := range []string{"missing-note", "changed-note", "missing-history-asset", "damaged-asset"} {
		t.Run(kind, func(t *testing.T) {
			s, dest := archiveFixture(t)
			original := s.root
			note := filepath.Join(s.root, noteDir, "note-b.json")
			switch kind {
			case "missing-note":
				if err := os.Remove(note); err != nil {
					t.Fatal(err)
				}
			case "changed-note":
				var n map[string]any
				if err := json.Unmarshal(rawFault(t, s, "notes/note-b.json"), &n); err != nil {
					t.Fatal(err)
				}
				n["title"] = "其他窗口的新版"
				b, _ := json.Marshal(n)
				putFault(t, s, "notes/note-b.json", b)
			case "missing-history-asset":
				if err := os.Remove(filepath.Join(s.root, attachmentDir, archiveHash([]byte("history only"))+".txt")); err != nil {
					t.Fatal(err)
				}
			case "damaged-asset":
				p := filepath.Join(attachmentDir, archiveHash([]byte("history only"))+".txt")
				putFault(t, s, p, []byte("history ONLY"))
			}
			before := dataSnapshot(t, s)
			if e := s.relocate(dest); e == nil {
				t.Fatalf("accepted %s as a complete replica", kind)
			}
			if s.root != original || !reflect.DeepEqual(before, dataSnapshot(t, s)) {
				t.Fatal("source changed despite failed move")
			}
			if children, e := os.ReadDir(dest); e != nil || len(children) != 0 {
				t.Fatal("failed move published partial files")
			}
			if _, e := os.Stat(s.config); !os.IsNotExist(e) {
				t.Fatal("failed move changed the next-start pointer")
			}
		})
	}
}

func TestArchiveActivationRechecksTheSelectedVault(t *testing.T) {
	for _, kind := range []string{"missing-current", "broken-history", "broken-note", "stale-pointer"} {
		t.Run(kind, func(t *testing.T) {
			s, dest := archiveFixture(t)
			archive, err := s.archiveTo(dest, true, false)
			if err != nil {
				t.Fatal(err)
			}
			r, err := s.restoreToNew(archive.Path, dest)
			if err != nil {
				t.Fatal(err)
			}
			target := &vaultStore{root: r.Path}
			switch kind {
			case "missing-current":
				if err = os.Remove(filepath.Join(r.Path, noteDir, "note-a.json")); err != nil {
					t.Fatal(err)
				}
			case "broken-history":
				putFault(t, target, filepath.Join(attachmentDir, archiveHash([]byte("history only"))+".txt"), []byte("history ONLY"))
			case "broken-note":
				putFault(t, target, "notes/note-b.json", []byte("{bad"))
			case "stale-pointer":
				var state map[string]any
				if err := json.Unmarshal(rawFault(t, target, vaultState), &state); err != nil {
					t.Fatal(err)
				}
				state["current"] = "note-b" // trashed
				raw, _ := json.Marshal(state)
				putFault(t, target, vaultState, raw)
			}
			original := dataSnapshot(t, target)
			if err = s.useRestored(r.Path); err == nil {
				t.Error("activated an invalid next-start library")
			}
			if _, err = os.Stat(s.config); !os.IsNotExist(err) {
				t.Error("failed activation rewrote the pointer")
			}
			if !reflect.DeepEqual(original, dataSnapshot(t, target)) {
				t.Error("preflight changed the candidate library")
			}
		})
	}
}

func TestVaultV2MissingPointerDoesNotReopenRetiredCopy(t *testing.T) {
	for _, flow := range []string{"move", "restore"} {
		t.Run(flow, func(t *testing.T) {
			home := t.TempDir()
			profile, old, dest := filepath.Join(home, "profile"), filepath.Join(home, "v1"), filepath.Join(home, "other")
			for _, dir := range []string{profile, dest} {
				if err := os.Mkdir(dir, 0700); err != nil {
					t.Fatal(err)
				}
			}
			s, e := openV2VaultStore(profile, old)
			if e != nil {
				t.Fatal(e)
			}
			first := s.root
			mustWriteFault(t, s, faultBatch(1, "a", "初版"))
			if flow == "move" {
				e = s.relocate(dest)
			} else {
				restored, err := openVaultStore(dest, filepath.Join(dest, "Vault"))
				if err != nil {
					t.Fatal(err)
				}
				mustWriteFault(t, restored, faultBatch(1, "a", "恢复版"))
				e = s.useRestored(restored.root)
			}
			if e != nil {
				t.Fatal(e)
			}
			active, e := openV2VaultStore(profile, old)
			if e != nil || active.root == first {
				t.Fatalf("valid pointer failed: %v", e)
			}
			mustWriteFault(t, active, faultBatch(2, "a", "新位置的修改"))
			before := dataSnapshot(t, active)
			if e = os.Remove(active.config); e != nil {
				t.Fatal(e)
			}
			reopened, err := openV2VaultStore(profile, old)
			if err == nil && (reopened == nil || reopened.readOnly == "") {
				t.Error("missing pointer silently switched the user back to an editable retired copy")
			}
			if !reflect.DeepEqual(before, dataSnapshot(t, active)) {
				t.Error("newer copy changed")
			}
			if _, e = os.Stat(active.config); !os.IsNotExist(e) {
				t.Error("a replacement pointer was created")
			}
		})
	}
}
