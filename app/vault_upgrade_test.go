package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
)

// Optional exact-code test:
// INKSTONE_T20_SOURCE_023=/path/Inkstone-0.2.3-Source.zip go test -run '^TestVaultT20' -v .
// Only two standard-library Go files, pinned to the SHA of the previous
// delivery, are compiled. The old executable never opens a v2 directory.
const originalSource023SHA = "83f6a34bad7271ff152c3e49b1fdd0f13e2f6cb186dd40168597e463771a9b08"
const legacyHarness = `package main
import("encoding/json";"os";"path/filepath";"bytes";"fmt")
func check(e error){if e!=nil{panic(e)}}
func main(){
 if len(os.Args)!=2 {panic("no test phase")}
 base,e:=os.Getwd();check(e)
 if os.Args[1]=="seed" {
   home:=filepath.Join(base,"legacy")
   check(os.Mkdir(home,0700))
   s,e:=openVaultStore(home,filepath.Join(home,"Vault"));check(e)
   var p vaultPatch
   data,e:=os.ReadFile(filepath.Join(base,"seed.json"));check(e)
   check(json.Unmarshal(data,&p))
   check(s.writeVault(p))
   for i,n:=range p.Notes {
      var row map[string]any
      check(json.Unmarshal(n,&row))
      row["title"]="T20-replay"
      check(s.transform(row,true,nil))
      p.Notes[i],e=json.Marshal(row);check(e)
   }
   var m map[string]any;check(json.Unmarshal(p.Meta,&m));m["serial"]=5
   p.Meta,e=json.Marshal(m);check(e)
   wal,e:=json.Marshal(p);check(e)
   check(saveAtomic(filepath.Join(s.root,vaultJournal),wal))
   fmt.Println("original writer: serial 1 and durable uncommitted WAL serial 5")
 } else if os.Args[1]=="rollback" {
   home:=filepath.Join(base,"rollback")
   s,e:=openVaultStore(home,filepath.Join(home,"Vault"));check(e)
   idx,e:=s.index();check(e)
   if len(idx.IDs)!=1{panic("wrong old data")}
   b,e:=s.readNote(idx.IDs[0]);check(e)
   if !bytes.Contains(b,[]byte("T20-replay"))||!bytes.Contains(b,[]byte("b2xk"))||bytes.Contains(b,[]byte("T20-v2-only")){panic("old rollback copy was not intact")}
   fmt.Println("original reader: replayed old WAL, found old title + attachment and no v2-only note")
 } else {panic("unknown test phase")}
}
`

func legacy023CLI(t *testing.T, workspace, path string) func(string) {
	t.Helper()
	if runtime.GOOS != "linux" {
		t.Skip("exact original store harness is tested on Linux; Windows remains separate")
	}
	raw, e := readChecked(path, 3<<20)
	if e != nil || vaultHash(raw) != originalSource023SHA {
		t.Fatalf("only the original, pinned 0.2.3 source package is accepted: %v", e)
	}
	z, e := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"vault_store.go", "vault_path_other.go"} {
		f, e := z.Open("Inkstone-0.2.3/" + name)
		if e != nil {
			t.Fatal(e)
		}
		data, e := io.ReadAll(io.LimitReader(f, 1<<20))
		f.Close()
		if e != nil {
			t.Fatal(e)
		}
		if e = os.WriteFile(filepath.Join(workspace, name), data, 0600); e != nil {
			t.Fatal(e)
		}
	}
	if e = os.WriteFile(filepath.Join(workspace, "legacy_fixture.go"), []byte(legacyHarness), 0600); e != nil {
		t.Fatal(e)
	}
	exe := filepath.Join(workspace, "legacy-fixture")
	cmd := exec.Command(filepath.Join(runtime.GOROOT(), "bin", "go"), "build", "-trimpath", "-buildvcs=false", "-o", exe, "vault_store.go", "vault_path_other.go", "legacy_fixture.go")
	cmd.Dir = workspace
	cmd.Env = append(os.Environ(), "GOFLAGS=", "GOWORK=off", "GOTOOLCHAIN=local", "CGO_ENABLED=0", "GOPROXY=off")
	if out, e := cmd.CombinedOutput(); e != nil {
		t.Fatalf("original writer build failed %v: %s", e, out)
	}
	return func(phase string) {
		cmd := exec.Command(exe, phase)
		cmd.Dir = workspace
		cmd.Env = []string{"LANG=C"}
		out, e := cmd.CombinedOutput()
		if e != nil {
			t.Fatalf("original %s failed %v: %s", phase, e, out)
		}
		t.Log(strings.TrimSpace(string(out)))
	}
}
func TestVaultT20UpgradeAndRollback(t *testing.T) { exerciseT20(t, "") }
func TestVaultT20Original023(t *testing.T) {
	path := os.Getenv("INKSTONE_T20_SOURCE_023")
	if path == "" {
		t.Skip("opt-in: provide the original 0.2.3 ZIP")
	}
	exerciseT20(t, path)
}
func exerciseT20(t *testing.T, original string) {
	dir := t.TempDir()
	home := filepath.Join(dir, "legacy")
	source := filepath.Join(home, "Vault")
	p := vaultPatch{Meta: json.RawMessage(`{"vaultId":"oldvault","serial":1,"current":"a000000000000001","folders":["工作"],"tabs":["a000000000000001"],"settings":{"size":17}}`), Notes: []json.RawMessage{json.RawMessage(`{"id":"a000000000000001","title":"T20-unchanged","folder":"工作","tags":["会议"],"doc":{"type":"doc","content":[{"type":"attachment","attrs":{"name":"old.txt","mime":"text/plain","data":"b2xk","size":3}}]}}`)}}
	var run func(string)
	if original != "" {
		data, _ := json.Marshal(p)
		if err := os.WriteFile(filepath.Join(dir, "seed.json"), data, 0600); err != nil {
			t.Fatal(err)
		}
		run = legacy023CLI(t, dir, original)
		run("seed")
	} else {
		if e := os.Mkdir(home, 0700); e != nil {
			t.Fatal(e)
		}
		s, e := openVaultStore(home, source)
		if e != nil {
			t.Fatal(e)
		}
		mustWriteFault(t, s, p)
		if e := os.Remove(filepath.Join(source, vaultIdentity)); e != nil {
			t.Fatal(e)
		}
		putFault(t, s, vaultMarker, []byte(legacyVaultSignature))
		raw := rawFault(t, s, "notes/a000000000000001.json")
		n := bytes.Replace(raw, []byte("T20-unchanged"), []byte("T20-replay"), 1)
		wal, _ := json.Marshal(vaultPatch{Meta: bytes.Replace(p.Meta, []byte(`"serial":1`), []byte(`"serial":5`), 1), Notes: []json.RawMessage{n}})
		putFault(t, s, vaultJournal, wal)
	}
	// Separate v1 endpoint, simulated as an immutable local object; no live sync.
	endpoint := filepath.Join(dir, "inkstone.json")
	snapshot, _ := json.Marshal(map[string]any{"kind": "inkstone-vault", "version": 1, "folders": []string{"工作"}, "notes": p.Notes})
	if e := os.WriteFile(endpoint, snapshot, 0600); e != nil {
		t.Fatal(e)
	}
	legacy := &vaultStore{root: source}
	before := dataSnapshot(t, legacy)
	if got := string(rawFault(t, legacy, vaultMarker)); got != legacyVaultSignature {
		t.Fatalf("unexpected v1 marker %q", got)
	}
	if err := checkVaultPath(source); err == nil {
		t.Fatal("legacy directory accepted as v2 write target")
	}
	v2, e := openV2VaultStore(home, source)
	if e != nil {
		t.Fatal(e)
	}
	idx, e := v2.index()
	if e != nil || v2.root == source || idx.ReadOnly || idx.Baseline.Serial != 5 || len(idx.IDs) != 1 {
		t.Fatalf("v1 migration failed: %+v %v", idx, e)
	}
	if raw := rawFault(t, v2, "notes/a000000000000001.json"); !bytes.Contains(raw, []byte("assetId")) || !bytes.Contains(raw, []byte("T20-replay")) || bytes.Contains(raw, []byte("b2xk")) {
		t.Fatalf("bad migrated JSON %s", raw)
	}
	if b := rawFault(t, v2, "attachments/"+vaultHash([]byte("old"))+".txt"); string(b) != "old" {
		t.Fatal("lost legacy asset")
	}
	next := vaultPatch{Meta: bytes.Replace(idx.Meta, []byte(`"serial":5`), []byte(`"serial":6`), 1), Notes: []json.RawMessage{json.RawMessage(`{"id":"b000000000000002","title":"T20-v2-only","schemaVersion":2,"revision":1,"folder":"工作","tags":["升级后新增"],"doc":{"type":"doc","content":[{"type":"attachment","attrs":{"mime":"text/plain","name":"new.txt","size":3,"data":"bmV3"}}]}}`)}}
	mustWriteFault(t, v2, next)
	fresh, e := openV2VaultStore(home, source)
	if e != nil {
		t.Fatal(e)
	}
	h, e := fresh.health()
	if e != nil || h.NoteCount != 2 || h.AssetCount != 2 || len(h.Issues) != 0 {
		t.Fatalf("after restart: %v %+v", e, h)
	}
	backup := filepath.Join(dir, "backups")
	if e = os.Mkdir(backup, 0700); e != nil {
		t.Fatal(e)
	}
	exported, e := fresh.archiveTo(backup, true, false)
	if e != nil || exported.Notes != 2 || exported.Assets != 2 {
		t.Fatalf("v2 export %+v %v", exported, e)
	}
	// Fault injected only into the new independent copy; retain the complete ZIP.
	putFault(t, fresh, vaultState, []byte("{truncated"))
	damaged, e := openV2VaultStore(home, source)
	if e != nil {
		t.Fatal(e)
	}
	bad, e := damaged.index()
	if e != nil || !bad.ReadOnly || len(bad.IDs) != 2 {
		t.Fatalf("bad v2 not rescued %+v %v", bad, e)
	}
	restored, e := damaged.restoreToNew(exported.Path, backup)
	if e != nil {
		t.Fatal(e)
	}
	recovered := &vaultStore{root: restored.Path}
	checkFaultTitle(t, recovered, "b000000000000002", "T20-v2-only")
	if got := rawFault(t, recovered, "attachments/"+vaultHash([]byte("new"))+".txt"); string(got) != "new" {
		t.Fatal("new asset lost")
	}
	if recovered.cacheID() == fresh.cacheID() {
		t.Fatal("restored vault shares pending cache")
	}
	// The older reader gets only an isolated copy of the old environment.
	rollback := filepath.Join(dir, "rollback", "Vault")
	if e := os.MkdirAll(rollback, 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.CopyFS(rollback, os.DirFS(source)); e != nil {
		t.Fatal(e)
	}
	if run != nil {
		run("rollback")
	} else {
		if !reflect.DeepEqual(before, dataSnapshot(t, &vaultStore{root: rollback})) {
			t.Fatal("rollback seed changed")
		}
	}
	if !reflect.DeepEqual(before, dataSnapshot(t, legacy)) {
		t.Fatal("v1 directory, including original WAL, changed")
	}
	if b, e := os.ReadFile(endpoint); e != nil || !bytes.Equal(b, snapshot) {
		t.Fatal("v1 endpoint changed")
	}
	t.Logf("v1 untouched: %d files including pending WAL, local v1 snapshot SHA-256 %s; restored ZIP: %d notes, %d original assets, v2-only edit retained", len(before), vaultHash(snapshot), restored.Notes, restored.Assets)
}
