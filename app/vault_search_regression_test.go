package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func reviewWitness(t *testing.T) (string, []string) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, noteDir), 0700); err != nil {
		t.Fatal(err)
	}
	ids := []string{"n-00000", "n-00001"}
	for i, body := range []string{"开会图书馆", "香蕉检测例"} {
		if err := seededSearchNote(root, i, body, false); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() { searchRoots.Delete(root) })
	return root, ids
}

func reviewWarm(t *testing.T, root string, ids []string) {
	t.Helper()
	indexWarm(root, ids)
	waitSearch(t, vaultSearchState(root))
	if q, e := searchVault(root, "香蕉检测例", "", 50); e != nil || !q.Ready || len(q.Hits) != 1 {
		t.Fatalf("bad initial index %+v %v", q, e)
	}
}
func reviewExpect(t *testing.T, root, q string, want int) {
	t.Helper()
	result, e := searchVault(root, q, "", 50)
	if e != nil || !result.Ready {
		t.Fatalf("expected a complete index for %q: %v %v", q, result, e)
	}
	if len(result.Hits) != want {
		t.Errorf("index claimed ready %q, expected %d hits, actual %v", q, want, result)
	}
}
func expectIndexUnavailable(t *testing.T, root string) {
	t.Helper()
	result, err := searchVault(root, "香蕉检测例", "", 50)
	if err != nil || result.Ready {
		t.Fatalf("missing or incomplete index must return a fallback, got %v %v", result, err)
	}
}
func TestVaultIndexRegressionDBRemoved(t *testing.T) {
	root, ids := reviewWitness(t)
	reviewWarm(t, root, ids)
	if e := os.Remove(filepath.Join(root, ".inkstone", "index.db")); e != nil {
		t.Fatal(e)
	}
	expectIndexUnavailable(t, root)
}
func TestVaultIndexRegressionDBTruncatedThenIncrementalCommit(t *testing.T) {
	root, ids := reviewWitness(t)
	reviewWarm(t, root, ids)
	if e := os.Truncate(filepath.Join(root, ".inkstone", "index.db"), 0); e != nil {
		t.Fatal(e)
	}
	if e := seededSearchNote(root, 0, "更新图书馆", false); e != nil {
		t.Fatal(e)
	}
	indexNotesCommitted(root, []json.RawMessage{json.RawMessage(`{"id":"n-00000"}`)}, nil)
	waitSearch(t, vaultSearchState(root))
	expectIndexUnavailable(t, root)
	if err := rebuildSearch(root, ids); err != nil {
		t.Fatal(err)
	}
	s := vaultSearchState(root)
	s.mu.Lock()
	s.ready = true
	s.broken = false
	s.mu.Unlock()
	reviewExpect(t, root, "香蕉检测例", 1)
	reviewExpect(t, root, "更新图书馆", 1)
}
func TestVaultIndexRegressionEqualMtimeSizeChangedBetweenBoots(t *testing.T) {
	root, ids := reviewWitness(t)
	reviewWarm(t, root, ids)
	p := filepath.Join(root, noteDir, ids[0]+".json")
	old, e := os.Stat(p)
	if e != nil {
		t.Fatal(e)
	}
	if e := seededSearchNote(root, 0, "武汉大学校", false); e != nil {
		t.Fatal(e)
	}
	if e := os.Chtimes(p, old.ModTime(), old.ModTime()); e != nil {
		t.Fatal(e)
	}
	st, e := os.Stat(p)
	if e != nil || st.Size() != old.Size() || st.ModTime() != old.ModTime() {
		t.Fatalf("fixture changed %v %v %v", st, old, e)
	}
	searchRoots.Delete(root)
	reviewWarm(t, root, ids)
	reviewExpect(t, root, "武汉大学校", 1)
	reviewExpect(t, root, "开会图书馆", 0)
}
func TestVaultIndexRegressionColdRace(t *testing.T) {
	prior := runtime.GOMAXPROCS(1)
	defer runtime.GOMAXPROCS(prior)
	root, ids := reviewWitness(t)
	s := vaultSearchState(root)
	// Both goroutines start together: the first save can complete before the worker from indexWarm takes its lock.
	indexWarm(root, ids[0:1])
	indexNotesCommitted(root, []json.RawMessage{json.RawMessage(`{"id":"n-00001"}`)}, nil)
	waitSearch(t, s)
	reviewExpect(t, root, "香蕉检测例", 1)
}
func TestVaultIndexRegressionAssetTextIndexed(t *testing.T) {
	root, ids := reviewWitness(t)
	data := fmt.Sprintf(`{"id":"%s","title":"插图","updated":100,"folder":"测试","tags":[],"doc":{"type":"doc","content":[{"type":"image","attrs":{"assetId":"%064d.png","alt":"出行路线图"}},{"type":"attachment","attrs":{"assetId":"%064d.pdf","name":"实验数据集.pdf"}}]}}`, ids[0], 1, 2)
	if e := os.WriteFile(filepath.Join(root, noteDir, ids[0]+".json"), []byte(data), 0600); e != nil {
		t.Fatal(e)
	}
	reviewWarm(t, root, ids)
	reviewExpect(t, root, "出行路线图", 1)
	reviewExpect(t, root, "实验数据集", 1)
}
func TestVaultIndexRegressionSearchImmediatelyWhileUpdating(t *testing.T) {
	root, ids := reviewWitness(t)
	reviewWarm(t, root, ids)
	for i := range 10 {
		// Model the production commit path, not a truncate-and-write that
		// exposes partially-written JSON to an already-running reader.
		path := filepath.Join(root, noteDir, "n-00000.json")
		if e := saveAtomic(path, searchNoteFixture(0, fmt.Sprintf("更新图书馆%d", i), false)); e != nil {
			t.Fatal(e)
		}
		indexNotesCommitted(root, []json.RawMessage{json.RawMessage(`{"id":"n-00000"}`)}, nil)
		time.Sleep(time.Millisecond)
	}
	waitSearch(t, vaultSearchState(root))
	reviewExpect(t, root, "更新图书馆9", 1)
	reviewExpect(t, root, "更新图书馆0", 0)
}
