package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"testing"
	"time"
)

func seededSearchNote(root string, i int, body string, trash bool) error {
	path := filepath.Join(root, noteDir, fmt.Sprintf("n-%05d.json", i))
	return os.WriteFile(path, searchNoteFixture(i, body, trash), 0600)
}

func searchNoteFixture(i int, body string, trash bool) []byte {
	id := fmt.Sprintf("n-%05d", i)
	raw := fmt.Sprintf(`{"id":%q,"title":%q,"updated":%d,"trash":%t,"folder":"测试","tags":["索引样本"],"doc":{"type":"doc","content":[{"type":"paragraph","attrs":{"blockId":"test-block"},"content":[{"type":"text","text":%q,"marks":[{"type":"wikiTarget","attrs":{"targetId":"n-source"}}]}]},{"type":"taskList","content":[{"type":"taskItem","attrs":{"blockId":"task-01","checked":false},"content":[{"type":"paragraph","content":[{"type":"text","text":"待办"}]}]}]}]}}`, id, fmt.Sprintf("笔记 %d", i), i, trash, body)
	return []byte(raw)
}

var searchTerms = []string{"书", "工作", "项目管理", "Go 1.27"}

func waitSearch(t *testing.T, s *vaultSearch) {
	t.Helper()
	for deadline := time.Now().Add(30 * time.Second); s.dirty.Load() > 0 && time.Now().Before(deadline); {
		time.Sleep(4 * time.Millisecond)
	}
	if s.dirty.Load() > 0 {
		t.Fatal("index timeout")
	}
}
func TestVaultIndexChineseIncrementalAndRebuild(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, noteDir), 0700); err != nil {
		t.Fatal(err)
	}
	for i, body := range []string{"读书、整理书籍", "第一次工作", "复杂的项目管理", "讨论 Go 1.27", "工作已回收", "引号\"特殊符号"} {
		if err := seededSearchNote(root, i, body, i == 4); err != nil {
			t.Fatal(err)
		}
	}
	ids := []string{"n-00000", "n-00001", "n-00002", "n-00003", "n-00004", "n-00005"}
	indexWarm(root, ids)
	waitSearch(t, vaultSearchState(root))
	for i, q := range append(append([]string(nil), searchTerms...), "引号\"特殊") {
		got, err := searchVault(root, q, "", 50)
		want := ids[i]
		if i == 4 {
			want = ids[5]
		}
		if err != nil || !got.Ready || len(got.Hits) != 1 || got.Hits[0].ID != want {
			t.Fatalf("%s: %+v %v", q, got, err)
		}
	}
	db, err := openSearchDB(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{"tags", "links", "tasks"} {
		var n int
		if err = db.QueryRow("SELECT COUNT(*) FROM " + s).Scan(&n); err != nil || n != 6 {
			t.Fatalf("%s=%d %v", s, n, err)
		}
	}
	db.Close()
	if err = seededSearchNote(root, 0, "新的资源", false); err != nil {
		t.Fatal(err)
	}
	indexNotesCommitted(root, []json.RawMessage{json.RawMessage(`{"id":"n-00000"}`)}, nil)
	waitSearch(t, vaultSearchState(root))
	if got, err := searchVault(root, "书", "", 50); err != nil || len(got.Hits) != 0 || !got.Ready {
		t.Fatalf("stale index: %+v %v", got, err)
	}
	if err = os.Remove(filepath.Join(root, ".inkstone", "index.db")); err != nil {
		t.Fatal(err)
	}
	if err = rebuildSearch(root, ids); err != nil {
		t.Fatal(err)
	}
	if got, err := searchVault(root, "新的", "", 50); err != nil || len(got.Hits) != 1 {
		t.Fatalf("rebuild didn't recover: %+v %v", got, err)
	}
}
func TestVaultIndexSyntheticPerformance(t *testing.T) {
	if os.Getenv("INKSTONE_INDEX_BENCH") == "" {
		t.Skip("opt-in timing")
	}
	for _, size := range []int{100, 1000, 3000} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			root := t.TempDir()
			if err := os.Mkdir(filepath.Join(root, noteDir), 0700); err != nil {
				t.Fatal(err)
			}
			ids := make([]string, size)
			for i := range ids {
				ids[i] = fmt.Sprintf("n-%05d", i)
				body := strings.Repeat("这是一个用于索引测试的合成记录，不含用户资料。 "+searchTerms[i%4]+"。", 40)
				if err := seededSearchNote(root, i, body, false); err != nil {
					t.Fatal(err)
				}
			}
			var mem runtime.MemStats
			var times []time.Duration
			for range 5 {
				os.Remove(filepath.Join(root, ".inkstone", "index.db"))
				start := time.Now()
				if err := rebuildSearch(root, ids); err != nil {
					t.Fatal(err)
				}
				times = append(times, time.Since(start))
			}
			s := vaultSearchState(root)
			s.started.Store(true)
			s.ready = true
			samples := make([]time.Duration, 100)
			for i := range samples {
				q := searchTerms[i%4]
				beg := time.Now()
				got, err := searchVault(root, q, "", 50)
				samples[i] = time.Since(beg)
				if err != nil || len(got.Hits) != min(50, size/4) {
					t.Fatalf("%s: %d hits %v", q, len(got.Hits), err)
				}
				for _, h := range got.Hits {
					var seq int
					fmt.Sscanf(h.ID, "n-%d", &seq)
					if seq%4 != i%4 {
						t.Fatal("wrong query hit", h.ID)
					}
				}
			}
			sort.Slice(samples, func(i, j int) bool { return samples[i] < samples[j] })
			runtime.ReadMemStats(&mem)
			t.Logf("cold index builds: %v; 100 mixed searches: P50 %v P95 %v; Go heap live %d MiB (not process peak or desktop startup)", times, samples[49], samples[94], mem.HeapAlloc/(1024*1024))
		})
	}
}
