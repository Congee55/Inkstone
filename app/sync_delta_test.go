package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

const deltaPrivate = "do-not-send-fixture"

func deltaFixture(t *testing.T, s *vaultStore, serial int, text string, trash bool, changedHistory string) {
	t.Helper()
	b := []byte("same-content-asset")
	id := syncSHA256(b) + ".txt"
	s.mu.Lock()
	e := s.putAsset(id, b)
	s.mu.Unlock()
	if e != nil {
		t.Fatal(e)
	}
	notes := []json.RawMessage{}
	for _, note := range []string{"alpha", "beta"} {
		value := text
		if note == "beta" {
			value = "同名另一篇"
		}
		doc := map[string]any{"type": "doc", "content": []any{
			map[string]any{"type": "paragraph", "attrs": map[string]any{"blockId": "b-" + note}, "content": []any{map[string]any{"type": "text", "text": value}}},
			map[string]any{"type": "attachment", "attrs": map[string]any{"blockId": "r-" + note, "assetId": id, "mime": "text/plain", "size": len(b), "name": "照片 数据.txt", "data": "", "open": false}},
		}}
		n := map[string]any{"id": note, "doc": doc, "title": "同名笔记", "folder": "项目/测试", "star": false, "trash": trash && note == "alpha", "created": 1, "updated": serial, "revision": serial, "schemaVersion": 2, "tags": []string{"工作"},
			"versions": []any{map[string]any{"title": deltaPrivate + " " + changedHistory}}, "lastVersion": serial, "syncSource": map[string]any{"digest": deltaPrivate}, "aiSecret": deltaPrivate}
		notes = append(notes, deltaJSON(n))
	}
	m := map[string]any{"vaultId": "vault-01", "serial": serial, "folders": []string{"项目", "项目/测试", "空目录"}, "settings": map[string]any{"secret": deltaPrivate}, "syncBases": map[string]any{"x": deltaPrivate}, "current": "beta"}
	if e = s.writeVault(vaultPatch{Meta: deltaJSON(m), Notes: notes}); e != nil {
		t.Fatal("fixture", e)
	}
}
func deltaQ(provider string) inkSyncRequest {
	return inkSyncRequest{Provider: provider, VaultID: "vault-01", Endpoint: "https://fixture.test/bucket/砚记 工作.json", Username: "demo", Password: deltaPrivate}
}
func deltaSend(d *deltaService, q inkSyncRequest) (inkSyncReply, error) {
	q.Action = "delta-prepare"
	out, e := d.run(context.Background(), q)
	if e != nil {
		return out, e
	}
	q.Action = "delta-push"
	q.DeltaTicket = out.Delta.Ticket
	return d.run(context.Background(), q)
}
func deltaServiceFor(t *testing.T, c *http.Client) *deltaService {
	s, _ := tempVault(t)
	return &deltaService{store: s, dir: s.configHome, client: c}
}

type deltaTLS struct {
	mu                                  sync.Mutex
	t                                   *testing.T
	q                                   inkSyncRequest
	objects                             map[string][]byte
	puts                                []string
	total                               int
	failPublish, race, ignoreConditions bool
}

func (f *deltaTLS) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	prefix := "/bucket/砚记 工作.json.v2/"
	if !strings.HasPrefix(r.URL.Path, prefix) {
		f.t.Errorf("old or outside endpoint: %s", r.URL.Path)
		w.WriteHeader(400)
		return
	}
	key := strings.TrimPrefix(r.URL.Path, prefix)
	if f.q.Provider == "webdav" {
		name, pwd, ok := r.BasicAuth()
		if !ok || name != "demo" || pwd != deltaPrivate {
			f.t.Error("bad auth")
		}
	} else {
		sig := r.Header.Get("Authorization")
		if !strings.Contains(sig, "/"+f.q.Region+"/s3/aws4_request") || strings.Contains(sig, deltaPrivate) || r.Method == "PUT" && !strings.Contains(sig, "if-") {
			f.t.Error("bad AWS signed auth")
		}
	}
	old, exists := f.objects[key]
	rev := `"` + syncSHA256(old) + `"`
	switch r.Method {
	case "MKCOL":
		w.WriteHeader(201)
	case "GET":
		if !exists {
			w.WriteHeader(404)
			return
		}
		w.Header().Set("ETag", rev)
		if r.Header.Get("Range") == "bytes=0-0" && len(old) > 0 {
			w.Header().Set("Content-Range", fmt.Sprintf("bytes 0-0/%d", len(old)))
			w.WriteHeader(206)
			w.Write(old[:1])
			return
		}
		w.Write(old)
	case "PUT":
		if key == deltaName && f.failPublish {
			// Break the live TLS exchange before persisting the manifest.
			panic(http.ErrAbortHandler)
		}
		if key == deltaName && f.race {
			w.WriteHeader(412)
			return
		}
		if !f.ignoreConditions && !(exists && r.Header.Get("If-Match") == rev || !exists && r.Header.Get("If-None-Match") == "*") {
			w.WriteHeader(412)
			return
		}
		b, e := io.ReadAll(r.Body)
		if e != nil || bytes.Contains(b, []byte(deltaPrivate)) || bytes.Contains(b, []byte("versions")) || bytes.Contains(b, []byte("syncBases")) {
			f.t.Error("private fields transmitted")
		}
		f.objects[key] = b
		f.puts = append(f.puts, key)
		f.total += len(b)
		w.Header().Set("ETag", `"`+syncSHA256(b)+`"`)
		w.WriteHeader(201)
	default:
		f.t.Errorf("unexpected %s", r.Method)
		w.WriteHeader(405)
	}
}
func (f *deltaTLS) reset()             { f.mu.Lock(); defer f.mu.Unlock(); f.puts = nil; f.total = 0 }
func (f *deltaTLS) totals() (int, int) { f.mu.Lock(); defer f.mu.Unlock(); return len(f.puts), f.total }
func (f *deltaTLS) setFault(fail, race, ignore bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.failPublish = fail
	f.race = race
	f.ignoreConditions = ignore
}
func (f *deltaTLS) manifest() []byte {
	f.mu.Lock()
	defer f.mu.Unlock()
	return bytes.Clone(f.objects[deltaName])
}
func newDeltaHTTPS(t *testing.T, mode string) (*deltaTLS, *deltaService, inkSyncRequest) {
	q := deltaQ("webdav")
	if mode != "webdav" {
		q.Provider = "s3"
		q.Region = "us-east-1"
		q.SecretKey = deltaPrivate
		q.AccessKey = "test-public"
		if mode == "r2" {
			q.Region = "auto"
		}
	}
	f := &deltaTLS{t: t, q: q, objects: map[string][]byte{}}
	srv := httptest.NewTLSServer(f)
	t.Cleanup(srv.Close)
	client := srv.Client()
	q.Endpoint = srv.URL + "/bucket/砚记 工作.json"
	if mode == "r2" {
		q.Region = ""
		q.Endpoint = "https://account.r2.cloudflarestorage.com/bucket/砚记 工作.json"
		transport := client.Transport
		target, _ := url.Parse(srv.URL)
		client.Transport = inkTransport(func(r *http.Request) (*http.Response, error) {
			if r.URL.Host != "account.r2.cloudflarestorage.com" {
				t.Error("fixture escaped")
			}
			clone := r.Clone(r.Context())
			clone.URL.Host = target.Host
			return transport.RoundTrip(clone)
		})
	}
	return f, deltaServiceFor(t, client), q
}
func TestDeltaT11TLS(t *testing.T) {
	for _, p := range []string{"webdav", "s3", "r2"} {
		t.Run(p, func(t *testing.T) {
			f, d, q := newDeltaHTTPS(t, p)
			deltaFixture(t, d.store, 1, "原文", false, "before")
			a, e := deltaSend(d, q)
			if e != nil {
				t.Fatal(e)
			}
			if a.Delta.Notes != 2 || a.Delta.Assets != 1 {
				t.Fatal("did not deduplicate", a.Delta)
			}
			created, n := f.totals()
			t.Logf("synthetic HTTPS /bucket/砚记 工作.json.v2/ initial objects=%d body=%d (includes conditions.json), note revisions=2, unique assets=1", created, n)
			f.reset()
			q.Action = "delta-check"
			if _, e = d.run(context.Background(), q); e != nil {
				t.Fatal("probe", e)
			}
			if n, _ := f.totals(); n != 0 {
				t.Fatal("probe wrote")
			}
			deltaFixture(t, d.store, 2, "原稿", false, "same")
			a, e = deltaSend(d, q)
			if e != nil {
				t.Fatal(e)
			}
			got, n := f.totals()
			if a.Delta.Notes != 1 || a.Delta.Assets != 0 || got != 2 || int64(n) != a.Delta.Bytes {
				t.Fatalf("not incremental: %+v %v %v", a.Delta, got, n)
			}
			t.Logf("one character: accepted PUTs=%d payload=%dB (note + manifest); attachment PUTs=0", got, n)
			f.reset()
			deltaFixture(t, d.store, 3, "原稿", false, "new private history")
			a, e = deltaSend(d, q)
			if e != nil || !a.Unchanged {
				t.Fatalf("history-only change: %v %+v", e, a)
			}
			if got, _ := f.totals(); got != 0 {
				t.Fatal("uploaded history-only")
			}
			old := f.manifest()
			deltaFixture(t, d.store, 4, "新稿", false, "x")
			f.setFault(true, false, false)
			if _, e = deltaSend(d, q); e == nil {
				t.Fatal("accepted interrupted publish")
			}
			if !bytes.Equal(old, f.manifest()) {
				t.Fatal("lost previous manifest")
			}
			f.setFault(false, false, false)
			f.reset()
			a, e = deltaSend(d, q)
			if e != nil || a.Delta.Notes != 0 || a.Delta.Assets != 0 {
				t.Fatalf("resume: %v %+v", e, a)
			}
			if got, n := f.totals(); got != 1 {
				t.Fatalf("expected only manifest, got %d", got)
			} else {
				t.Logf("after interrupted PUT: resumed with manifest only, %dB", n)
			}
			old = f.manifest()
			deltaFixture(t, d.store, 5, "并发版本", false, "x")
			f.setFault(false, true, false)
			if _, e = deltaSend(d, q); !errors.Is(e, errDeltaConflict) {
				t.Fatal("lost CAS", e)
			}
			if !bytes.Equal(old, f.manifest()) {
				t.Fatal("stale write changed manifest")
			}
			f.setFault(false, false, false)
			if _, e = deltaSend(d, q); e != nil {
				t.Fatal("CAS failure advanced local base", e)
			}
		})
	}
}
func TestDeltaT11IgnoresConditions(t *testing.T) {
	f, d, q := newDeltaHTTPS(t, "webdav")
	f.setFault(false, false, true)
	deltaFixture(t, d.store, 1, "不会发布", false, "")
	if _, e := deltaSend(d, q); e == nil || !strings.Contains(e.Error(), "只允许读取") || f.manifest() != nil {
		t.Fatalf("conditional requirement ignored: %v", e)
	}
}
func TestDeltaT12NativeGit(t *testing.T) {
	d := deltaServiceFor(t, nil)
	q := deltaQ("git")
	deltaFixture(t, d.store, 1, "旧版", false, "a")
	a, e := deltaSend(d, q)
	if e != nil {
		t.Fatal(e)
	}
	deltaFixture(t, d.store, 2, "旧版", false, "b")
	same, e := deltaSend(d, q)
	if e != nil || !same.Unchanged {
		t.Fatal("history created git commit", e)
	}
	deltaFixture(t, d.store, 3, "新版", false, "c")
	b, e := deltaSend(d, q)
	if e != nil || b.Commit == a.Commit || b.Delta.Notes != 1 || b.Delta.Assets != 0 {
		t.Fatal("second commit", e, b)
	}
	git, e := exec.LookPath("git")
	if e != nil {
		t.Log("external Git command unavailable")
		return
	}
	run := func(args ...string) string {
		cmd := exec.Command(git, append([]string{"--git-dir", a.Path}, args...)...)
		cmd.Env = append(os.Environ(), "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null")
		o, e := cmd.CombinedOutput()
		if e != nil {
			t.Fatal(e, string(o))
		}
		return string(o)
	}
	run("fsck", "--full", "--strict")
	listing := run("ls-tree", "-r", "--name-only", "main")
	if strings.Contains(listing, "vault.json") || strings.Count(listing, "note-") != 2 || strings.Count(listing, "asset-") != 1 || strings.Count(listing, "view-") != 2 {
		t.Fatal("wrong Git tree", listing)
	}
	t.Log("git ls-tree -r --name-only main:\n" + listing)
	for _, nm := range strings.Fields(listing) {
		data := run("show", "main:"+nm)
		if strings.Contains(data, deltaPrivate) || strings.Contains(data, "versions") {
			t.Fatal("private data committed")
		}
	}
	diff := run("diff", "--name-only", a.Commit, b.Commit)
	if strings.Contains(diff, "asset-") || strings.Contains(diff, "beta.md") {
		t.Fatal("unmodified content changed", diff)
	}
	q.Action = "delta-pull"
	q.Commit = a.Commit
	r, e := d.run(context.Background(), q)
	if e != nil || len(r.Delta.Rows) != 1 || r.Delta.Rows[0].Mode != "copy" || r.Delta.Rows[0].Note.Title != "同名笔记（Git 恢复）" {
		t.Fatal("restore not as copy", e, r)
	}
	if _, e = os.Stat(filepath.Join(d.dir, "versions.git")); !os.IsNotExist(e) {
		t.Fatal("touched v1 git tree")
	}
}
func TestDeltaT12ConcurrentDevices(t *testing.T) {
	_, a, q := newDeltaHTTPS(t, "webdav")
	b := deltaServiceFor(t, a.client)
	deltaFixture(t, a.store, 1, "初始", false, "1")
	deltaFixture(t, b.store, 1, "初始", false, "1")
	if _, e := deltaSend(a, q); e != nil {
		t.Fatal(e)
	}
	q.Action = "delta-pull"
	pull := func() *deltaReport {
		r, e := b.run(context.Background(), q)
		if e != nil {
			t.Fatal(e)
		}
		return r.Delta
	}
	ready := func(r *deltaReport, act string) error {
		v := q
		v.Action = "delta-" + act
		v.DeltaTicket = r.Ticket
		_, e := b.run(context.Background(), v)
		return e
	}
	base := pull()
	if len(base.Rows) != 0 || ready(base, "ready") != nil || ready(base, "ack") != nil {
		t.Fatal("common base")
	}
	deltaFixture(t, a.store, 2, "A", false, "1")
	deltaFixture(t, b.store, 2, "B", false, "2")
	if _, e := deltaSend(a, q); e != nil {
		t.Fatal(e)
	}
	if _, e := deltaSend(b, q); !errors.Is(e, errDeltaConflict) {
		t.Fatal("stale upload accepted", e)
	}
	r := pull()
	if len(r.Rows) != 1 || r.Rows[0].Mode != "copy" || r.Rows[0].Note.ID == "alpha" {
		t.Fatal("conflict not preserved", r.Rows)
	}
	if e := ready(r, "ack"); e == nil {
		t.Fatal("accepted without approval")
	}
	if e := ready(r, "ready"); e != nil {
		t.Fatal(e)
	}
	if e := ready(r, "ack"); e == nil {
		t.Fatal("accepted before write")
	}
	copyNote := r.Rows[0].Note
	if e := b.store.writeVault(vaultPatch{Meta: deltaJSON(map[string]any{"vaultId": "vault-01", "serial": 3, "folders": []string{"项目", "项目/测试", "空目录"}}), Notes: []json.RawMessage{deltaJSON(copyNote)}}); e != nil {
		t.Fatal(e)
	}
	if e := ready(r, "ack"); e != nil {
		t.Fatal("failed verified merge", e)
	}
	deltaFixture(t, a.store, 3, "A", true, "3")
	if _, e := deltaSend(a, q); e != nil {
		t.Fatal(e)
	}
	r = pull()
	if len(r.Rows) != 1 || r.Rows[0].Mode != "keep" {
		t.Fatal("deleted concurrent local edit", r.Rows)
	}
	before, _ := deltaReadDisk(b.store, "vault-01")
	if before.data.Notes["alpha"].Deleted || before.data.Notes[copyNote.ID].Hash == "" {
		t.Fatal("lost conflict contents")
	}
	deltaFixture(t, b.store, 4, "用户编辑", false, "4")
	if e := ready(r, "ready"); !errors.Is(e, errDeltaChanged) {
		t.Fatal("accepted stale preview", e)
	}
	q.VaultID = "other-vault"
	if _, e := b.run(context.Background(), q); !errors.Is(e, errDeltaBlocked) {
		t.Fatal("wrong vault", e)
	}
}
func TestDeltaT13Boundary(t *testing.T) {
	f, d, q := newDeltaHTTPS(t, "webdav")
	deltaFixture(t, d.store, 1, "受保护", false, "s")
	q.Action = "delta-prepare"
	r, e := d.run(context.Background(), q)
	if e != nil {
		t.Fatal(e)
	}
	q.Action = "delta-push"
	q.DeltaTicket = r.Delta.Ticket
	q.Username = "another"
	if _, e = d.run(context.Background(), q); !errors.Is(e, errDeltaChanged) {
		t.Fatal("review not account bound", e)
	}
	q.Username = "demo"
	d.store.readOnly = "rescue"
	if _, e = deltaSend(d, q); !errors.Is(e, errDeltaBlocked) {
		t.Fatal("rescue upload succeeded")
	}
	if n, _ := f.totals(); n != 0 {
		t.Fatal("unexpected writes")
	}
}

func TestDeltaT11PullVerified(t *testing.T) {
	for _, mode := range []string{"webdav", "s3", "r2"} {
		t.Run(mode, func(t *testing.T) {
			f, a, q := newDeltaHTTPS(t, mode)
			b := deltaServiceFor(t, a.client)
			deltaFixture(t, a.store, 1, "从甲到乙", false, "a")
			if _, e := deltaSend(a, q); e != nil {
				t.Fatal(e)
			}
			meta := func(serial int) json.RawMessage {
				return deltaJSON(map[string]any{"vaultId": "vault-02", "serial": serial, "folders": []string{"项目", "项目/测试", "空目录"}})
			}
			seed := json.RawMessage(`{"id":"b-local","schemaVersion":2,"doc":{"type":"doc","content":[]}}`)
			if e := b.store.writeVault(vaultPatch{Meta: meta(1), Notes: []json.RawMessage{seed}}); e != nil {
				t.Fatal(e)
			}
			q.VaultID = "vault-02"
			run := func(action, ticket string) (inkSyncReply, error) {
				v := q
				v.Action = "delta-" + action
				v.DeltaTicket = ticket
				return b.run(context.Background(), v)
			}
			pull, e := run("pull", "")
			if e != nil || pull.Delta.Notes != 2 || pull.Delta.Assets != 0 {
				t.Fatal("pull preview", e, pull.Delta)
			}
			token := pull.Delta.Ticket
			name := deltaAsset(syncSHA256([]byte("same-content-asset")) + ".txt")
			f.mu.Lock()
			orig := f.objects[name]
			f.objects[name] = []byte("bad")
			f.mu.Unlock()
			if _, e = run("ready", token); !errors.Is(e, errDeltaInvalid) {
				t.Fatal("accepted invalid asset", e)
			}
			f.mu.Lock()
			f.objects[name] = orig
			f.mu.Unlock()
			ready, e := run("ready", token)
			if e != nil || ready.Delta.Assets != 1 {
				t.Fatal("wrong asset count", e, ready.Delta)
			}
			notes := []json.RawMessage{}
			for _, row := range pull.Delta.Rows {
				if row.Mode != "add" {
					t.Fatal("wrong merge mode", row.Mode)
				}
				notes = append(notes, deltaJSON(row.Note))
			}
			if e = b.store.writeVault(vaultPatch{Meta: meta(2), Notes: notes}); e != nil {
				t.Fatal(e)
			}
			if _, e = run("ack", token); e != nil {
				t.Fatal("ack", e)
			}
			if p, e := run("pull", ""); e != nil || p.Delta.Notes != 0 || len(p.Delta.Rows) != 0 {
				t.Fatal("not converged", e, p.Delta)
			}
			if next, e := deltaSend(b, q); e != nil || next.Delta.Notes != 1 || next.Delta.Assets != 0 {
				t.Fatal("return", e, next.Delta)
			}
			q.VaultID = "vault-01"
			q.Action = "delta-pull"
			back, e := a.run(context.Background(), q)
			if e != nil || len(back.Delta.Rows) != 1 || back.Delta.Rows[0].ID != "b-local" {
				t.Fatal("reverse", e, back.Delta)
			}
			t.Log("two independent temp vaults: A→B 2 notes, corrupt asset rejected; retry 1 unique asset, verified ack; repeat pull 0; B→A 1 new note preview, 0 attachment PUTs")
		})
	}
}
