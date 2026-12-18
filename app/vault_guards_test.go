package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
)

func TestVaultT02RealDeniedDirectoryThenRecover(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("requires a discretionary Linux directory write-denial fixture")
	}
	s, _ := tempVault(t)
	base := mustWriteFault(t, s, faultBatch(1, "a", "A0", "b", "B0"))
	dir := filepath.Join(s.root, noteDir)
	if e := os.Chmod(dir, 0500); e != nil {
		t.Fatal(e)
	}
	defer os.Chmod(dir, 0700)
	if f, e := os.CreateTemp(dir, "probe-"); e == nil {
		f.Close()
		t.Skip("test account can override directory permissions")
	}
	p := faultBatch(2, "a", "A1")
	p.BaseHash, p.BaseSerial, p.BaseHashes = base.MetaHash, base.Serial, base.Hashes
	if _, err := s.writeVerified(p); err == nil || !strings.Contains(err.Error(), "EACCES") {
		t.Fatalf("expected real permission error: %v", err)
	}
	if _, e := os.Stat(filepath.Join(s.root, vaultJournal)); e != nil {
		t.Fatalf("durable WAL missing: %v", e)
	}
	if !bytes.Contains(rawFault(t, s, "notes/a.json"), []byte("A0")) {
		t.Fatal("unwritable document unexpectedly changed")
	}
	if e := os.Chmod(dir, 0700); e != nil {
		t.Fatal(e)
	}
	p = faultBatch(4, "a", "A2", "b", "B1")
	p.BaseHash, p.BaseSerial, p.BaseHashes = base.MetaHash, base.Serial, base.Hashes
	r := mustWriteFault(t, s, p)
	if r.Serial != 4 || len(r.Hashes) != 2 {
		t.Fatal(r)
	}
	after := reopenFaultVault(t, s)
	checkFaultTitle(t, after, "a", "A2")
	checkFaultTitle(t, after, "b", "B1")
	t.Log("Linux owner directory 0500, actual EACCES after WAL fsync, restored 0700, writer retried A+B and verified latest bytes")
}

func TestVaultT02MoveRetainsPendingScopeOnlyOnDestination(t *testing.T) {
	s, workspace := tempVault(t)
	mustWriteFault(t, s, faultBatch(1, "a", "A0"))
	original, token := s.root, s.cacheID()
	old := &vaultStore{root: original}
	snapshot := dataSnapshot(t, old)
	for _, name := range []string{"first", "second"} {
		dest := filepath.Join(workspace, name)
		if e := os.Mkdir(dest, 0700); e != nil {
			t.Fatal(e)
		}
		if e := s.relocate(dest); e != nil {
			t.Fatal(e)
		}
		if s.cacheID() != token || s.root != dest {
			t.Fatal("move detached current writer")
		}
		reopened := reopenFaultVault(t, s)
		if reopened.root != dest || reopened.cacheID() != token {
			t.Fatal("cached outbox not attached to copied vault after restart")
		}
		s = reopened
	}
	if !reflect.DeepEqual(snapshot, dataSnapshot(t, old)) {
		t.Fatal("move changed the original files")
	}
	if e := s.useRestored(original); e != nil {
		t.Fatal(e)
	}
	prior := reopenFaultVault(t, s)
	if prior.root != original || prior.cacheID() == token {
		t.Fatal("v2 old copy can access new pending drafts")
	}
}
func TestVaultT04MalformedJournalCannotReplaceAnyTarget(t *testing.T) {
	s, req := trashFixture(t)
	j, next, e := s.prepareTrash(req)
	if e != nil {
		t.Fatal(e)
	}
	raw, e := encodeCommit(vaultCommit{Trash: j})
	if e != nil {
		t.Fatal(e)
	}
	putFault(t, s, vaultJournal, raw)
	for i, row := range req.Targets {
		old, staged := s.trashPaths(row.ID)
		if e = os.Rename(old, staged); e != nil {
			t.Fatal(e)
		}
		if i == 1 {
			if e = os.WriteFile(staged, []byte("damaged"), 0600); e != nil {
				t.Fatal(e)
			}
		}
	}
	putFault(t, s, vaultState, next)
	before := dataSnapshot(t, s)
	idx, e := reopenFaultVault(t, s).index()
	if e != nil || !idx.ReadOnly {
		t.Fatalf("corrupt trash WAL did not enter rescue %v %+v", e, idx)
	}
	if !reflect.DeepEqual(before, dataSnapshot(t, s)) {
		t.Fatal("a valid target was removed before the entire trash WAL was checked")
	}
}
func TestVaultT04UnsafePathAndCacheGuards(t *testing.T) {
	for _, kind := range []string{"document", "journal", "state", "cache-map", "marker", "missing-pin", "unsigned-v2-commit", "future-document"} {
		t.Run(kind, func(t *testing.T) {
			s, workspace := tempVault(t)
			mustWriteFault(t, s, faultBatch(1, "a", "A0", "b", "B0"))
			outside := filepath.Join(workspace, "unrelated.json")
			untouched := faultBatch(1, "a", "unrelated").Notes[0]
			if e := os.WriteFile(outside, untouched, 0600); e != nil {
				t.Fatal(e)
			}
			checkExternal := func() {
				if b, e := os.ReadFile(outside); e != nil || !bytes.Equal(b, untouched) {
					t.Fatal("external file changed")
				}
			}
			defer checkExternal()
			switch kind {
			case "missing-pin":
				if e := os.Remove(filepath.Join(s.root, vaultIdentity)); e != nil {
					t.Fatal(e)
				}
			case "unsigned-v2-commit":
				raw, _ := json.Marshal(faultBatch(2, "a", "attempted"))
				putFault(t, s, vaultJournal, raw)
			case "future-document":
				raw := rawFault(t, s, "notes/a.json")
				putFault(t, s, "notes/a.json", bytes.Replace(raw, []byte(`"schemaVersion":2`), []byte(`"schemaVersion":99`), 1))
			default:
				file := map[string]string{"document": "notes/a.json", "journal": vaultJournal, "state": vaultState, "marker": vaultMarker}[kind]
				path := filepath.Join(s.root, file)
				if kind == "cache-map" {
					path = filepath.Join(s.configHome, cacheRouteFile)
				}
				if e := os.Remove(path); e != nil && !os.IsNotExist(e) {
					t.Fatal(e)
				}
				if e := os.Symlink(outside, path); e != nil {
					t.Skip("symlink creation is not permitted")
				}
			}
			reopened, e := openVaultStore(s.configHome, s.root)
			if kind == "cache-map" || kind == "marker" {
				if e == nil {
					t.Fatal("unsafe configured path trusted")
				}
				reopened, e = openRescueVault(s.configHome, s.root, "故障测试")
			}
			if e != nil {
				t.Fatal(e)
			}
			idx, e := reopened.index()
			if e != nil {
				t.Fatal(e)
			}
			if kind == "document" || kind == "future-document" {
				if _, e := reopened.readNote("a"); e == nil {
					t.Fatal("bad file became editable")
				}
			} else if !idx.ReadOnly {
				t.Fatalf("global issue not isolated: %+v", idx)
			}
			checkFaultTitle(t, reopened, "b", "B0")
			if e := reopened.writeVault(faultBatch(3, "a", "replacement")); e == nil {
				t.Fatal("guarded target modified")
			}
			if e := reopened.checkSyncReady(); e == nil {
				t.Fatal("unsafe vault passed sync eligibility")
			}
		})
	}
}
