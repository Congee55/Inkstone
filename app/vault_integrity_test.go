package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"syscall"
	"testing"
	"time"
)

// All test fixtures are newly created local temporary vaults. No drive,
// credential, existing library or production connection is ever consulted.
func faultBatch(serial uint64, values ...string) vaultPatch {
	meta, _ := json.Marshal(map[string]any{"vaultId": "vault-a", "serial": serial, "current": "a"})
	p := vaultPatch{Meta: meta}
	for i := 0; i < len(values); i += 2 {
		n, _ := json.Marshal(map[string]any{
			"id": values[i], "schemaVersion": 2, "revision": serial, "title": values[i+1],
			"doc": map[string]any{"type": "doc", "content": []any{map[string]any{"type": "paragraph"}}},
		})
		p.Notes = append(p.Notes, n)
	}
	return p
}
func reopenFaultVault(t *testing.T, s *vaultStore) *vaultStore {
	t.Helper()
	r, err := openVaultStore(s.configHome, s.root)
	if err != nil {
		t.Fatal(err)
	}
	return r
}
func mustWriteFault(t *testing.T, s *vaultStore, p vaultPatch) vaultBaseline {
	t.Helper()
	r, err := s.writeVerified(p)
	if err != nil {
		t.Fatal(err)
	}
	return r
}
func rawFault(t *testing.T, s *vaultStore, path string) []byte {
	t.Helper()
	b, e := os.ReadFile(filepath.Join(s.root, path))
	if e != nil {
		t.Fatal(e)
	}
	return b
}
func putFault(t *testing.T, s *vaultStore, path string, data []byte) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(s.root, path), data, 0600); err != nil {
		t.Fatal(err)
	}
}
func dataSnapshot(t *testing.T, s *vaultStore) map[string]string {
	t.Helper()
	seen := map[string]string{}
	if err := filepath.WalkDir(s.root, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		name, e := filepath.Rel(s.root, p)
		if e != nil {
			return e
		}
		seen[name] = vaultHash(rawFault(t, s, name))
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return seen
}
func checkFaultTitle(t *testing.T, s *vaultStore, id, want string) {
	t.Helper()
	n, err := s.readNote(id)
	if err != nil || !bytes.Contains(n, []byte(`"title":"`+want+`"`)) {
		t.Fatalf("%s: raw=%s err=%v want=%s", id, n, err, want)
	}
}
func journalFault(t *testing.T, s *vaultStore, base vaultBaseline, next vaultPatch) vaultPatch {
	t.Helper()
	next.BaseHash = base.MetaHash
	next.BaseSerial = base.Serial
	next.BaseHashes = map[string]string{}
	for _, b := range next.Notes {
		id, _ := rawNoteID(b)
		next.BaseHashes[id] = base.Hashes[id]
	}
	raw, err := encodeCommit(vaultCommit{vaultPatch: next})
	if err != nil {
		t.Fatal(err)
	}
	putFault(t, s, vaultJournal, raw)
	return next
}

func TestVaultT01WriterLeaseAndVerifiedRetry(t *testing.T) {
	s, _ := tempVault(t)
	base := mustWriteFault(t, s, faultBatch(1, "a", "A0", "b", "B0"))
	other := reopenFaultVault(t, s)
	release, e := other.writer()
	if e != nil {
		t.Fatal(e)
	}
	err := s.writeVault(faultBatch(2, "a", "A1"))
	release()
	if err == nil {
		t.Fatal("second vault writer ignored held OS marker lease")
	}
	if _, err := os.Lstat(filepath.Join(s.root, vaultJournal)); !os.IsNotExist(err) {
		t.Fatal("failed save left a spurious transaction")
	}
	patch := faultBatch(4, "a", "A2", "b", "B1")
	patch.BaseSerial, patch.BaseHash, patch.BaseHashes = base.Serial, base.MetaHash, base.Hashes
	receipt := mustWriteFault(t, s, patch)
	if receipt.Serial != 4 || len(receipt.Hashes) != 2 || receipt.MetaHash != vaultHash(rawFault(t, s, vaultState)) {
		t.Fatal("receipt did not describe actual disk state")
	}
	for id, h := range receipt.Hashes {
		if h != vaultHash(rawFault(t, s, noteDir+"/"+id+".json")) {
			t.Fatalf("unverified note receipt %s", id)
		}
	}
	again := mustWriteFault(t, s, patch)
	if !reflect.DeepEqual(receipt, again) {
		t.Fatal("duplicate delivery changed receipt")
	}
	checkFaultTitle(t, reopenFaultVault(t, s), "a", "A2")
	checkFaultTitle(t, reopenFaultVault(t, s), "b", "B1")
	if err := s.writeVault(faultBatch(4, "a", "tampered")); !errors.Is(err, errDiskConflict) {
		t.Fatalf("same serial was reused for different bytes: %v", err)
	}
	t.Log("file lease rejected initial attempt; verified A2+B1 at serial 4, duplicate retry idempotent, reopened both")
}
func TestVaultT01ReplayOwnAttemptAndMerge(t *testing.T) {
	s, _ := tempVault(t)
	base := mustWriteFault(t, s, faultBatch(1, "a", "A0", "b", "B0"))
	next := journalFault(t, s, base, faultBatch(2, "a", "A1"))
	// Same instance failed after fsync, before updating its observed receipt.
	s.unacked = &next
	p := faultBatch(4, "b", "B1", "a", "A2")
	p.BaseSerial, p.BaseHash, p.BaseHashes = base.Serial, base.MetaHash, base.Hashes
	receipt := mustWriteFault(t, s, p)
	if receipt.Serial != 4 {
		t.Fatal(receipt)
	}
	reopened := reopenFaultVault(t, s)
	checkFaultTitle(t, reopened, "a", "A2")
	checkFaultTitle(t, reopened, "b", "B1")
}
func TestVaultT02InterruptedWAL(t *testing.T) {
	for _, step := range []string{"journal-only", "partially-applied", "already-committed"} {
		t.Run(step, func(t *testing.T) {
			s, _ := tempVault(t)
			base := mustWriteFault(t, s, faultBatch(1, "a", "A0", "b", "B0"))
			next := journalFault(t, s, base, faultBatch(2, "a", "A1", "b", "B1"))
			if step != "journal-only" {
				putFault(t, s, "notes/a.json", next.Notes[0])
			}
			if step == "already-committed" {
				putFault(t, s, "notes/b.json", next.Notes[1])
				putFault(t, s, vaultState, next.Meta)
			}
			reopened := reopenFaultVault(t, s)
			for range 2 {
				idx, e := reopened.index()
				if e != nil || idx.ReadOnly || idx.Baseline.Serial != 2 {
					t.Fatalf("index=%+v err=%v", idx, e)
				}
				checkFaultTitle(t, reopened, "a", "A1")
				checkFaultTitle(t, reopened, "b", "B1")
			}
			if _, e := os.Lstat(filepath.Join(s.root, vaultJournal)); !os.IsNotExist(e) {
				t.Fatal("WAL not released")
			}
		})
	}
}
func TestVaultT02ExternalChange(t *testing.T) {
	for _, kind := range []string{"same-size-same-mtime", "deleted", "wrong-session", "restart-with-client-baseline", "metadata-no-serial-change"} {
		t.Run(kind, func(t *testing.T) {
			s, _ := tempVault(t)
			base := mustWriteFault(t, s, faultBatch(1, "a", "A0", "b", "B0"))
			p := faultBatch(4, "a", "A2", "b", "B2")
			path := filepath.Join(s.root, noteDir, "b.json")
			switch kind {
			case "deleted":
				if err := os.Remove(path); err != nil {
					t.Fatal(err)
				}
			case "wrong-session":
				second := reopenFaultVault(t, s)
				mustWriteFault(t, second, faultBatch(2, "b", "other"))
			case "metadata-no-serial-change":
				putFault(t, s, vaultState, append(rawFault(t, s, vaultState), ' '))
			default:
				st, e := os.Stat(path)
				if e != nil {
					t.Fatal(e)
				}
				putFault(t, s, "notes/b.json", bytes.Replace(rawFault(t, s, "notes/b.json"), []byte("B0"), []byte("XX"), 1))
				if err := os.Chtimes(path, time.Now(), st.ModTime()); err != nil {
					t.Fatal(err)
				}
				if kind == "restart-with-client-baseline" {
					s = reopenFaultVault(t, s)
					if _, e := s.index(); e != nil {
						t.Fatal(e)
					}
					p.BaseSerial, p.BaseHash, p.BaseHashes = base.Serial, base.MetaHash, base.Hashes
				}
			}
			before := dataSnapshot(t, s)
			if e := s.writeVault(p); !errors.Is(e, errDiskConflict) {
				t.Fatalf("outside write was not rejected: %v", e)
			}
			if !reflect.DeepEqual(before, dataSnapshot(t, s)) {
				t.Fatal("changed one file before checking the whole batch")
			}
		})
	}
}
func TestVaultT02ErrorClassification(t *testing.T) {
	for k, v := range map[error]string{syscall.ENOSPC: "ENOSPC", syscall.EACCES: "EACCES", syscall.EROFS: "EACCES"} {
		e := classifyVaultWrite(&os.PathError{Op: "write", Path: "private-label", Err: k})
		if !strings.Contains(e.Error(), v) || strings.Contains(e.Error(), "private-label") {
			t.Fatalf("wrong classification or private path leaked: %v", e)
		}
	}
	t.Log("ENOSPC/EACCES/EROFS error values injected, not a full physical drive")
}

func TestVaultT03IsolatedNoteAndHealth(t *testing.T) {
	s, _ := tempVault(t)
	p := faultBatch(1, "a", "A0", "b", "B0", "c", "C0")
	var n map[string]any
	_ = json.Unmarshal(p.Notes[2], &n)
	n["versions"] = []any{map[string]any{"title": "old", "doc": map[string]any{"type": "doc", "content": []any{map[string]any{"type": "attachment", "attrs": map[string]any{"mime": "text/plain", "size": 3, "data": "YWJj"}}}}}}
	p.Notes[2], _ = json.Marshal(n)
	mustWriteFault(t, s, p)
	bad := []byte(`{"id":"b","title":"secret-fixture-should-not-leak",`)
	putFault(t, s, "notes/b.json", bad)
	path := filepath.Join(s.root, attachmentDir, vaultHash([]byte("abc"))+".txt")
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	reopened := reopenFaultVault(t, s)
	idx, err := reopened.index()
	if err != nil || idx.ReadOnly || len(idx.IDs) != 3 {
		t.Fatal(idx, err)
	}
	checkFaultTitle(t, reopened, "a", "A0")
	if _, e := reopened.readNote("b"); e == nil {
		t.Fatal("invalid JSON was accepted")
	}
	raw, e := reopened.readNoteBytes("c")
	if e != nil {
		t.Fatal(e)
	}
	refs, e := reopened.materializeNote(raw)
	if e != nil || !bytes.Contains(refs, []byte("assetId")) {
		t.Fatalf("missing historical asset prevented access to live text: %s %v", refs, e)
	}
	before := dataSnapshot(t, reopened)
	health, e := reopened.health()
	if e != nil || health.ReadOnly || health.NoteCount != 2 || health.HistoryBytes == 0 || health.NoteBytes == 0 {
		t.Fatalf("unexpected health %+v %v", health, e)
	}
	check := map[string]bool{}
	for _, issue := range health.Issues {
		check[issue.Code] = true
	}
	if !check["note"] || !check["history-asset"] {
		t.Fatalf("not all faults located: %+v", health.Issues)
	}
	encoded, _ := json.Marshal(health)
	if bytes.Contains(encoded, []byte("secret-fixture")) || bytes.Contains(encoded, []byte(s.root)) {
		t.Fatalf("unexpected diagnostic leak: %s", encoded)
	}
	if !reflect.DeepEqual(before, dataSnapshot(t, reopened)) {
		t.Fatal("health check rewrote disk")
	}
	if e := reopened.checkSyncReady(); e == nil {
		t.Fatal("partial read permitted sync")
	}
	if e := reopened.writeVault(faultBatch(2, "b", "blank")); e == nil {
		t.Fatal("blank note overwrote broken file")
	}
	mustWriteFault(t, reopened, faultBatch(3, "a", "A1"))
	checkFaultTitle(t, reopenFaultVault(t, s), "a", "A1")
	if !bytes.Equal(rawFault(t, s, "notes/b.json"), bad) {
		t.Fatal("corrupt note bytes changed")
	}
	t.Logf("healthy JSON count=%d, detected %v; write to healthy note preserved corrupt original, sync blocked", health.NoteCount, check)
}
func TestVaultT03AssetIntegrity(t *testing.T) {
	s, _ := tempVault(t)
	mustWriteFault(t, s, fixturePatch("healthy text", 1))
	loc, err := s.info("note-123")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(loc.Attachments[0].Path, []byte("xyz"), 0600); err != nil {
		t.Fatal(err)
	}
	h, err := s.health()
	if err != nil {
		t.Fatal(err)
	}
	if h.AssetCount != 3 || h.AssetBytes != 9 || len(h.Issues) != 1 || h.Issues[0].NoteID != "note-123" || h.Issues[0].AssetID != filepath.Base(loc.Attachments[0].Path) {
		t.Fatalf("integrity check failed: %+v", h)
	}
}
func TestVaultT04ReadOnlyRescue(t *testing.T) {
	for _, kind := range []string{"bad-meta", "foreign-meta", "wrong-pin", "bad-journal", "foreign-journal", "tampered-journal", "stale-journal", "second-file-conflict", "missing-state", "future-meta"} {
		t.Run(kind, func(t *testing.T) {
			s, _ := tempVault(t)
			base := mustWriteFault(t, s, faultBatch(1, "a", "A0", "b", "B0"))
			switch kind {
			case "bad-meta":
				putFault(t, s, vaultState, []byte("{invalid"))
			case "foreign-meta":
				putFault(t, s, vaultState, []byte(`{"vaultId":"other","serial":5}`))
			case "wrong-pin":
				putFault(t, s, vaultIdentity, []byte("another-vault\n"))
			case "bad-journal":
				putFault(t, s, vaultJournal, []byte("{"))
			case "foreign-journal":
				putFault(t, s, vaultJournal, []byte(`{"meta":{"vaultId":"foreign","serial":2},"notes":[]}`))
			case "tampered-journal":
				journalFault(t, s, base, faultBatch(2, "a", "A1", "b", "B1"))
				putFault(t, s, vaultJournal, bytes.Replace(rawFault(t, s, vaultJournal), []byte("B1"), []byte("XX"), 1))
			case "stale-journal":
				putFault(t, s, vaultJournal, []byte(`{"meta":{"vaultId":"vault-a","serial":1},"notes":[]}`))
			case "second-file-conflict":
				journalFault(t, s, base, faultBatch(2, "a", "A1", "b", "B1"))
				putFault(t, s, "notes/b.json", faultBatch(1, "b", "conflict").Notes[0])
			case "missing-state":
				if e := os.Remove(filepath.Join(s.root, vaultState)); e != nil {
					t.Fatal(e)
				}
			case "future-meta":
				putFault(t, s, vaultState, []byte(`{"vaultId":"vault-a","serial":2,"schemaVersion":999}`))
			}
			before := dataSnapshot(t, s)
			reopened := reopenFaultVault(t, s)
			idx, e := reopened.index()
			if e != nil || idx.Source != "rescue" || !idx.ReadOnly || len(idx.Issues) == 0 || len(idx.IDs) != 2 {
				t.Fatalf("no rescue: %+v %v", idx, e)
			}
			checkFaultTitle(t, reopened, "a", "A0")
			if e := reopened.checkSyncReady(); e == nil {
				t.Fatal("sync from rescue")
			}
			if e := reopened.checkAssetWrite(); e == nil {
				t.Fatal("asset write from rescue")
			}
			if e := reopened.writeVault(faultBatch(3, "a", "bad")); e == nil {
				t.Fatal("ordinary write from rescue")
			}
			if _, e := reopened.clearTrash(trashRequest{}); !errors.Is(e, errVaultRescue) {
				t.Fatalf("trash accepted: %v", e)
			}
			h, e := reopened.health()
			if e != nil || !h.ReadOnly {
				t.Fatalf("health failed %+v %v", h, e)
			}
			if !reflect.DeepEqual(before, dataSnapshot(t, s)) {
				t.Fatal("read-only rescue changed existing data")
			}
		})
	}
}
func TestVaultT04RescueLegacyNeverReplays(t *testing.T) {
	s, _ := tempVault(t)
	base := mustWriteFault(t, s, faultBatch(1, "a", "A0"))
	journalFault(t, s, base, faultBatch(2, "a", "A1"))
	putFault(t, s, vaultMarker, []byte(legacyVaultSignature))
	before := dataSnapshot(t, s)
	legacy, e := openRescueVault(s.configHome, s.root, "只读")
	if e != nil {
		t.Fatal(e)
	}
	idx, e := legacy.index()
	if e != nil || !idx.ReadOnly || len(idx.IDs) != 1 {
		t.Fatal(idx, e)
	}
	checkFaultTitle(t, legacy, "a", "A0")
	if !reflect.DeepEqual(before, dataSnapshot(t, legacy)) {
		t.Fatal("source changed")
	}
}
