package main

// These are real HTTP exchanges over loopback TLS, NOT a live provider.
// The transport below cannot dial the synthetic InfiniCLOUD/TeraCloud host.
// The files and all credentials exist only in this disposable fixture.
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
	"strconv"
	"strings"
	"sync"
	"testing"
)

type dav28 struct {
	mu               sync.Mutex
	t                *testing.T
	files            map[string][]byte
	tags             map[string]string
	serial, attempts int
	gets, writes     map[string]int
	lastWrite        string
	before           func(*dav28, http.ResponseWriter, *http.Request, string) bool
	afterPut         func(*dav28, string)
}

func (f *dav28) store(key string, data []byte) {
	f.serial++
	f.files[key] = bytes.Clone(data)
	// Deliberately opaque and NOT a digest. A legitimate ETag is a CAS token.
	f.tags[key] = fmt.Sprintf(`"webdav-opaque-%x"`, f.serial)
}

func (f *dav28) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	const prefix = "/dav/inkstone.json.v2/"
	u, p, auth := r.BasicAuth()
	if !strings.HasPrefix(r.URL.Path, prefix) || !auth || u != "demo" || p != deltaPrivate {
		f.t.Error("fixture scope or Basic authentication changed")
		w.WriteHeader(403)
		return
	}
	key := strings.TrimPrefix(r.URL.Path, prefix)
	var body []byte
	if r.Method == "PUT" {
		var err error
		body, err = io.ReadAll(io.LimitReader(r.Body, deltaNoteLimit+1))
		if err != nil {
			return
		} // a cancelled sibling transfer
		if bytes.Contains(body, []byte(deltaPrivate)) {
			f.t.Error("credential exposed in payload")
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.Method == "GET" {
		f.gets[key]++
	} else if r.Method == "PUT" || r.Method == "MKCOL" {
		f.attempts++
	}
	if f.before != nil && f.before(f, w, r, key) {
		return
	}
	b, exists := f.files[key]
	switch r.Method {
	case "MKCOL":
		if key != "" {
			f.t.Error("unexpected collection")
		}
		w.WriteHeader(405) // the collection already exists
	case "GET", "HEAD":
		if !exists {
			w.WriteHeader(404)
			return
		}
		if r.Header.Get("If-None-Match") == f.tags[key] {
			w.Header().Set("ETag", f.tags[key])
			w.WriteHeader(304)
			return
		}
		w.Header().Set("ETag", f.tags[key])
		w.Header().Set("Content-Length", strconv.Itoa(len(b)))
		w.WriteHeader(200)
		if r.Method == "GET" {
			_, _ = w.Write(b)
		}
	case "PUT":
		if exists && r.Header.Get("If-Match") != f.tags[key] || !exists && r.Header.Get("If-None-Match") != "*" {
			w.WriteHeader(412)
			return
		}
		if r.Header.Get("If-Match") == "" && r.Header.Get("If-None-Match") != "*" {
			f.t.Error("unconditional PUT")
		}
		if key == deltaName {
			m, err := decodeDelta(body)
			if err != nil {
				f.t.Error("invalid manifest")
			}
			for _, e := range m.Notes {
				if e.Deleted {
					continue
				}
				if syncSHA256(f.files[deltaFile(e.Hash)]) != e.Hash {
					f.t.Error("manifest references missing or corrupt note")
				}
				for _, a := range e.Assets {
					if syncSHA256(f.files[deltaAsset(a)]) != a[:64] {
						f.t.Error("manifest references missing or corrupt asset")
					}
				}
			}
		}
		f.writes[key]++
		f.lastWrite = key
		f.store(key, body)
		if f.afterPut != nil {
			f.afterPut(f, key)
		}
		w.Header().Set("ETag", f.tags[key])
		w.WriteHeader(201)
	default:
		f.t.Errorf("unexpected method %s", r.Method)
		w.WriteHeader(405)
	}
}

func fixture28(t *testing.T) (*dav28, *deltaService, inkSyncRequest) {
	t.Helper()
	f := &dav28{t: t, files: map[string][]byte{}, tags: map[string]string{}, gets: map[string]int{}, writes: map[string]int{}}
	srv := httptest.NewTLSServer(f)
	t.Cleanup(srv.Close)
	u, _ := url.Parse(srv.URL)
	c := srv.Client()
	tr := c.Transport
	const hostname = "fixture.infini-cloud.net"
	c.Transport = inkTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != hostname || r.URL.Scheme != "https" {
			return nil, fmt.Errorf("fixture escaped")
		}
		x := r.Clone(r.Context())
		x.URL.Host = u.Host
		return tr.RoundTrip(x)
	})
	q := deltaQ("webdav")
	q.Endpoint = "https://" + hostname + "/dav/"
	return f, deltaServiceFor(t, c), q
}

// Match the reported 6 live notes, 14 tombstones and 6 resources (~2.85 MiB).
func vault28(t *testing.T, d *deltaService, serial int) (string, []byte) {
	t.Helper()
	p := vaultPatch{Meta: deltaJSON(map[string]any{"vaultId": "vault-01", "serial": serial, "folders": []string{"试验"}})}
	var first string
	var target []byte
	for i := 0; i < 20; i++ {
		id := fmt.Sprintf("synthetic-%02d", i)
		doc := map[string]any{"type": "doc", "content": []any{}}
		if i < 6 {
			b := bytes.Repeat([]byte{byte('a' + i)}, 497600+i)
			aid := syncSHA256(b) + ".txt"
			d.store.mu.Lock()
			e := d.store.putAsset(aid, b)
			d.store.mu.Unlock()
			if e != nil {
				t.Fatal(e)
			}
			if i == 0 {
				first, target = deltaAsset(aid), b
			}
			text := "不应进入日志的合成正文"
			if i == 1 {
				text += strconv.Itoa(serial)
			}
			doc["content"] = []any{
				map[string]any{"type": "paragraph", "content": []any{map[string]any{"type": "text", "text": text}}},
				map[string]any{"type": "attachment", "attrs": map[string]any{"assetId": aid, "size": len(b), "mime": "text/plain", "name": "测试资源.txt", "open": false}},
			}
		}
		p.Notes = append(p.Notes, json.RawMessage(deltaJSON(map[string]any{"id": id, "folder": "试验", "title": id, "doc": doc, "revision": serial, "schemaVersion": 2, "updated": serial, "created": 1, "trash": i >= 6})))
	}
	if e := d.store.writeVault(p); e != nil {
		t.Fatal(e)
	}
	return first, target
}

func cut28(w http.ResponseWriter, b []byte) {
	w.Header().Set("Content-Length", strconv.Itoa(len(b)))
	w.WriteHeader(200)
	_, _ = w.Write(b[:len(b)/2])
	w.(http.Flusher).Flush() // HTTP/1.1 must close an incomplete fixed-length response.
}

func TestDav28InterruptedExistingGET(t *testing.T) {
	f, d, q := fixture28(t)
	name, b := vault28(t, d, 1)
	q.Action = "delta-prepare"
	r, e := d.run(context.Background(), q)
	if e != nil {
		t.Fatal(e)
	}
	p := r.Delta
	t.Logf("synthetic TLS /dav/ · %d notes · %d tombstones · %d assets · %d bytes (%.2f MiB)", p.NoteCount, p.TrashCount, p.Assets, p.Bytes, float64(p.Bytes)/(1<<20))
	if p.NoteCount != 6 || p.TrashCount != 14 || p.Assets != 6 || p.Bytes < 2980000 || p.Bytes > 3000000 {
		t.Fatal("unexpected upload projection")
	}
	// An earlier attempt wrote this object but never advanced the manifest.
	f.store(name, b)
	f.before = func(f *dav28, w http.ResponseWriter, r *http.Request, k string) bool {
		if r.Method == "GET" && k == name && f.gets[k] == 1 {
			cut28(w, b)
			return true
		}
		return false
	}
	q.Action = "delta-push"
	q.DeltaTicket = p.Ticket
	out, e := d.run(context.Background(), q)
	if e != nil {
		t.Fatalf("resume failed on first GET interruption: %v", e)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.gets[name] < 2 || f.writes[name] != 0 || out.Delta.Assets != 5 || out.Delta.Notes != 6 || f.writes[deltaName] != 1 || f.lastWrite != deltaName {
		t.Fatalf("interrupted GET did not recover without duplicate PUT: gets=%d asset PUT=%d report=%+v", f.gets[name], f.writes[name], out.Delta)
	}
	t.Logf("recovery: existing resource GET=%d PUT=%d, new assets=%d, note revisions=%d, manifest PUT=%d (last)", f.gets[name], f.writes[name], out.Delta.Assets, out.Delta.Notes, f.writes[deltaName])
}

func TestDav28TruncatedOrphan(t *testing.T) {
	f, d, q := fixture28(t)
	name, b := vault28(t, d, 1)
	f.store(name, b[:len(b)/2])
	out, e := deltaSend(d, q)
	if e != nil {
		t.Fatalf("orphan could not be recovered: %v", e)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if !bytes.Equal(f.files[name], b) || f.gets[name] < 3 || f.writes[name] != 1 || out.Delta.Assets != 6 || f.lastWrite != deltaName {
		t.Fatalf("unsafe repair or incomplete commit: %+v", out.Delta)
	}
}

func TestDav28PreviouslyReferencedCannotBeReplaced(t *testing.T) {
	f, d, q := fixture28(t)
	name, b := vault28(t, d, 1)
	if _, e := deltaSend(d, q); e != nil {
		t.Fatal(e)
	}
	f.mu.Lock()
	previous := f.files[deltaName]
	f.store(name, b[:len(b)/2])
	f.mu.Unlock()
	vault28(t, d, 2)
	_, e := deltaSend(d, q)
	f.mu.Lock()
	defer f.mu.Unlock()
	if e == nil || f.writes[name] != 1 || f.writes[deltaName] != 1 || !bytes.Equal(f.files[deltaName], previous) {
		t.Fatalf("published with previously referenced short resource; writes=%d manifests=%d error=%v", f.writes[name], f.writes[deltaName], e)
	}
	t.Logf("previous manifest preserved: %v", e)
}

func push28(t *testing.T, d *deltaService, q inkSyncRequest, ctx context.Context) (inkSyncReply, error) {
	t.Helper()
	q.Action = "delta-prepare"
	out, err := d.run(context.Background(), q)
	if err != nil {
		t.Fatal(err)
	}
	q.Action = "delta-push"
	q.DeltaTicket = out.Delta.Ticket
	return d.run(ctx, q)
}

func scope28(t *testing.T, d *deltaService, q inkSyncRequest) (deltaDisk, string) {
	t.Helper()
	disk, e := deltaReadDisk(d.store, q.VaultID)
	if e != nil {
		t.Fatal(e)
	}
	key, e := deltaScope(disk, q)
	if e != nil {
		t.Fatal(e)
	}
	return disk, key
}

func TestDav28NormalIncrementalDiagnostics(t *testing.T) {
	f, d, q := fixture28(t)
	vault28(t, d, 1)
	preReads := d.store.assetReads.Load()
	meter := newSyncMeter(false)
	out, e := push28(t, d, q, meter.context(context.Background()))
	meter.finish()
	if e != nil {
		t.Fatal(e)
	}
	v := meter.snapshot(true)
	if v.Files != 13 || v.Done != v.Files || v.Verified != v.Bytes || v.Verified != out.Delta.Bytes || v.Up < v.Verified || v.Down < v.Verified || v.UpRate <= 0 || v.DownRate <= 0 {
		t.Fatalf("incorrect logical progress or actual wire totals: %+v", v)
	}
	for _, s := range []string{q.Username, q.Password, q.Endpoint, "Authorization", "不应进入日志的合成正文", "测试资源.txt", d.store.root} {
		if bytes.Contains(deltaJSON(v), []byte(s)) {
			t.Fatal("diagnostics exposed private input")
		}
	}
	if out.Delta.Assets != 6 || out.Delta.Notes != 6 || d.store.assetReads.Load() != preReads {
		t.Fatalf("expected six streamed originals, not buffered vault.readAsset calls: %+v", out.Delta)
	}
	t.Logf("first publish: objects %d/%d; logical %d/%d bytes; wire up=%d down=%d (including probes/checks)", v.Done, v.Files, v.Verified, v.Bytes, v.Up, v.Down)
	f.mu.Lock()
	previous := f.attempts
	f.mu.Unlock()
	unchanged, e := deltaSend(d, q)
	if e != nil || !unchanged.Unchanged {
		t.Fatal("not a no-op", e)
	}
	f.mu.Lock()
	if previous != f.attempts {
		t.Error("unchanged sync attempted a write, including probe PUT")
	}
	f.mu.Unlock()
	if d.store.assetReads.Load() != preReads {
		t.Fatal("unchanged asset verification reloaded a full object")
	}
	vault28(t, d, 2)
	edit, e := deltaSend(d, q)
	if e != nil || edit.Delta.Notes != 1 || edit.Delta.Assets != 0 {
		t.Fatal("one-note delta expected", edit.Delta, e)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.writes[deltaName] != 2 || f.lastWrite != deltaName {
		t.Fatal("manifest is not the final write")
	}
	for k, n := range f.writes {
		if strings.HasPrefix(k, "asset-") && n != 1 {
			t.Fatal("verified resource was uploaded twice")
		}
	}
	t.Logf("unchanged: zero write attempts; one-note edit: %d revision, %d resources, %d bytes with manifest", edit.Delta.Notes, edit.Delta.Assets, edit.Delta.Bytes)
}

func TestDav28RepeatedEOFAndContinue(t *testing.T) {
	f, d, q := fixture28(t)
	name, b := vault28(t, d, 1)
	f.before = func(f *dav28, w http.ResponseWriter, r *http.Request, k string) bool {
		if k == name && r.Method == "GET" && f.writes[k] == 1 {
			cut28(w, b)
			return true
		}
		return false
	}
	meter := newSyncMeter(false)
	_, e := push28(t, d, q, meter.context(context.Background()))
	meter.finish()
	if !errors.Is(e, io.ErrUnexpectedEOF) || !strings.Contains(e.Error(), "248800") || !strings.Contains(e.Error(), "497600") {
		t.Fatal("not a precise readback failure", e)
	}
	v := meter.snapshot(true)
	matches := 0
	for _, r := range v.History {
		if r.Method == "GET" && r.Status == 200 && r.Stage == "上传后回读" && r.Expected == int64(len(b)) && r.Actual == int64(len(b)/2) && r.Code == "unexpected_eof" {
			matches++
		}
	}
	if v.Retries != 2 || matches != 3 || v.Done >= v.Files {
		t.Fatalf("incorrect retry evidence: retries=%d interrupted GETs=%d", v.Retries, matches)
	}
	f.mu.Lock()
	if f.writes[name] != 1 || f.files[deltaName] != nil {
		t.Error("uncertain PUT repeated or partial manifest published")
	}
	f.before = nil
	f.mu.Unlock()
	reopened := &deltaService{dir: d.dir, store: reopenFaultVault(t, d.store), client: d.client}
	if _, e = deltaSend(reopened, q); e != nil {
		t.Fatal(e)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.writes[deltaName] != 1 || f.writes[name] != 1 {
		t.Fatal("repeat attempt overwrote verified remote content")
	}
	t.Log("three truncated TLS GETs, two bounded retries, no early manifest; reopened vault reused the existing original")
}

func TestDav28RestartAfterUnconfirmedPublication(t *testing.T) {
	for _, mode := range []string{"first", "incremental", "cancel-after-PUT", "damaged-resource", "edited-local", "automatic"} {
		t.Run(mode, func(t *testing.T) {
			f, d, q := fixture28(t)
			if mode != "first" {
				deltaFixture(t, d.store, 1, "同步前", false, "")
				if _, e := deltaSend(d, q); e != nil {
					t.Fatal(e)
				}
			}
			deltaFixture(t, d.store, 2, "待发布", false, "")
			disk, key := scope28(t, d, q)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			f.mu.Lock()
			n := f.writes[deltaName]
			prior := bytes.Clone(f.files[deltaName])
			f.afterPut = func(f *dav28, k string) {
				if k == deltaName {
					if mode == "cancel-after-PUT" {
						cancel()
					}
					panic(http.ErrAbortHandler) // persisted but no PUT response
				}
			}
			f.before = func(f *dav28, w http.ResponseWriter, r *http.Request, k string) bool {
				if k == deltaName && r.Method == "GET" && f.writes[k] > n {
					w.WriteHeader(403) // also deny immediate reconciliation
					return true
				}
				return false
			}
			f.mu.Unlock()
			if _, e := push28(t, d, q, ctx); e == nil {
				t.Fatal("reported an unconfirmed commit as successful")
			}
			pending, e := os.ReadFile(d.intentPath(key))
			if e != nil || !deltaHash(string(pending)) {
				t.Fatal("expected only one opaque local digest", e)
			}
			f.mu.Lock()
			if f.writes[deltaName] != n+1 {
				t.Error("unexpected number of manifest writes")
			}
			published := bytes.Clone(f.files[deltaName])
			attempts := f.attempts
			f.before = nil
			f.afterPut = nil
			if mode == "damaged-resource" {
				for k, b := range f.files {
					if strings.HasPrefix(k, "asset-") {
						b[0] ^= 1
					}
				}
			}
			f.mu.Unlock()
			d = &deltaService{dir: d.dir, store: reopenFaultVault(t, d.store), client: d.client}
			base, e := d.base(key)
			if e != nil || n == 0 && base.Vault != "" || n > 0 && !bytes.Equal(deltaJSON(base), prior) {
				t.Fatal("advanced unconfirmed baseline", e)
			}
			if mode == "edited-local" {
				deltaFixture(t, d.store, 3, "用户继续编辑", false, "")
			}
			var out inkSyncReply
			if mode == "automatic" {
				q.Action = "delta-auto"
				q.autoWorkspace = disk.workspace
				out, e = d.run(context.Background(), q)
			} else {
				out, e = deltaSend(d, q)
			}
			f.mu.Lock()
			if f.attempts != attempts || !bytes.Equal(published, f.files[deltaName]) {
				t.Error("unconfirmed version was blindly rewritten")
			}
			f.mu.Unlock()
			saved, readErr := d.base(key)
			if readErr != nil {
				t.Fatal(readErr)
			}
			switch mode {
			case "damaged-resource", "edited-local", "automatic":
				if e == nil || !bytes.Equal(deltaJSON(saved), prior) {
					t.Fatal("invalid receipt accepted", e)
				}
				if mode != "damaged-resource" && !errors.Is(e, errDeltaConflict) {
					t.Fatal("expected conflict", e)
				}
			default:
				if e != nil || !out.Unchanged || out.Delta.Bytes != 0 || !bytes.Equal(deltaJSON(saved), published) {
					t.Fatal("failed read-only reconciliation", out, e)
				}
				if _, err := os.Stat(d.intentPath(key)); !os.IsNotExist(err) {
					t.Fatal("intent should be retired")
				}
				t.Log("reopened vault and sync service: exact original proposal, all verified objects and matching strong head; zero PUT/MKCOL attempts")
			}
		})
	}
}

func TestDav28HeadConflictAndLateEdit(t *testing.T) {
	for _, mode := range []string{"before-CAS", "at-CAS", "local-edit", "cancel-staging"} {
		t.Run(mode, func(t *testing.T) {
			f, d, q := fixture28(t)
			deltaFixture(t, d.store, 1, "初稿", false, "")
			if _, e := deltaSend(d, q); e != nil {
				t.Fatal(e)
			}
			deltaFixture(t, d.store, 2, "待提交", false, "")
			_, key := scope28(t, d, q)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			f.mu.Lock()
			initial := bytes.Clone(f.files[deltaName])
			other, e := decodeDelta(initial)
			if e != nil {
				f.mu.Unlock()
				t.Fatal(e)
			}
			other.Generation++
			other.Folders = append(other.Folders, "其他设备")
			var once sync.Once
			var edited chan struct{}
			if mode == "local-edit" {
				edited = make(chan struct{})
			}
			f.before = func(f *dav28, w http.ResponseWriter, r *http.Request, k string) bool {
				if mode == "at-CAS" && k == deltaName && r.Method == "PUT" {
					f.store(deltaName, deltaJSON(other))
				}
				if strings.HasPrefix(k, "note-") && r.Method == "PUT" {
					once.Do(func() {
						switch mode {
						case "before-CAS":
							f.store(deltaName, deltaJSON(other))
						case "local-edit":
							// Let the ordinary writer run before this request returns.
							close(edited)
						case "cancel-staging":
							cancel()
						}
					})
				}
				return false
			}
			f.mu.Unlock()
			if mode == "local-edit" {
				// Deterministic local mutation at the final head check, via the
				// in-process transport on the user action's goroutine.
				c := *d.client
				orig := c.Transport
				c.Transport = inkTransport(func(r *http.Request) (*http.Response, error) {
					if r.Method == "GET" && strings.HasSuffix(r.URL.Path, deltaName) {
						select {
						case <-edited:
							deltaFixture(t, d.store, 3, "仍在编辑", false, "")
						default:
						}
					}
					return orig.RoundTrip(r)
				})
				d.client = &c
			}
			_, e = push28(t, d, q, ctx)
			if e == nil {
				t.Fatal("ignored conflict or cancellation")
			}
			if mode == "local-edit" && !errors.Is(e, errDeltaChanged) {
				t.Fatal("local edit not detected", e)
			}
			if (mode == "before-CAS" || mode == "at-CAS") && !errors.Is(e, errDeltaConflict) {
				t.Fatal("head race not detected", e)
			}
			base, e := d.base(key)
			if e != nil || !bytes.Equal(deltaJSON(base), initial) {
				t.Fatal("lost prior accepted version")
			}
			if _, e = os.Stat(d.intentPath(key)); !os.IsNotExist(e) {
				t.Fatal("definite cancellation/rejection left adoption authority")
			}
			f.mu.Lock()
			defer f.mu.Unlock()
			want := initial
			if mode == "before-CAS" || mode == "at-CAS" {
				want = deltaJSON(other)
			}
			if f.writes[deltaName] != 1 || !bytes.Equal(f.files[deltaName], want) {
				t.Fatal("overwrote previous or concurrent version")
			}
		})
	}
}

func TestDav28RechecksConditionalSupport(t *testing.T) {
	f, d, q := newDeltaHTTPS(t, "webdav")
	deltaFixture(t, d.store, 1, "旧挂载点", false, "")
	if _, e := deltaSend(d, q); e != nil {
		t.Fatal(e)
	}
	old := f.manifest()
	f.setFault(false, false, true)
	deltaFixture(t, d.store, 2, "同一地址换成不安全的挂载点", false, "")
	if _, err := deltaSend(d, q); err == nil || !strings.Contains(err.Error(), "只允许读取") || !bytes.Equal(old, f.manifest()) {
		t.Fatal("stale condition probe allowed an unsafe write", err)
	}
}

// Moving a vault deliberately preserves its cache route, but an approval
// given for its old location is not authorization to use the new path.
func TestDav28WorkspaceMoveInvalidatesApproval(t *testing.T) {
	for _, action := range []string{"delta-prepare", "delta-pull"} {
		t.Run(action, func(t *testing.T) {
			f, d, q := fixture28(t)
			vault28(t, d, 1)
			if action == "delta-pull" {
				if _, e := deltaSend(d, q); e != nil {
					t.Fatal(e)
				}
			}
			before, key := scope28(t, d, q)
			q.Action = action
			r, e := d.run(context.Background(), q)
			if e != nil {
				t.Fatal(e)
			}
			f.mu.Lock()
			attempts, gets := f.attempts, f.gets[deltaName]
			f.mu.Unlock()
			if e = d.store.relocate(t.TempDir()); e != nil {
				t.Fatal(e)
			}
			after, newKey := scope28(t, d, q)
			if before.workspace == after.workspace || before.stamp != after.stamp || key != newKey {
				t.Fatal("fixture did not preserve data and move the active workspace")
			}
			q.DeltaTicket = r.Delta.Ticket
			q.Action = "delta-push"
			if action == "delta-pull" {
				q.Action = "delta-ready"
			}
			_, e = d.run(context.Background(), q)
			f.mu.Lock()
			defer f.mu.Unlock()
			if !errors.Is(e, errDeltaChanged) || f.attempts != attempts || f.gets[deltaName] != gets {
				t.Fatal("stale approval reached network after a vault move", e)
			}
		})
	}
}

func TestDav28ReusedDependencyProtection(t *testing.T) {
	for _, mode := range []string{"missing-note", "wrong-note-sha", "missing-asset", "wrong-asset-sha", "removed-while-staging"} {
		t.Run(mode, func(t *testing.T) {
			f, d, q := fixture28(t)
			deltaFixture(t, d.store, 1, "原稿", false, "")
			if _, e := deltaSend(d, q); e != nil {
				t.Fatal(e)
			}
			_, scope := scope28(t, d, q)
			base, e := d.base(scope)
			if e != nil {
				t.Fatal(e)
			}
			n := base.Notes["beta"]
			name := deltaAsset(n.Assets[0])
			if strings.Contains(mode, "note") {
				name = deltaFile(n.Hash)
			}
			f.mu.Lock()
			switch {
			case mode == "removed-while-staging":
				f.afterPut = func(f *dav28, k string) {
					if strings.HasPrefix(k, "note-") {
						delete(f.files, name)
					}
				}
			case strings.HasPrefix(mode, "missing-"):
				delete(f.files, name)
			default:
				f.files[name][0] ^= 1 // stale opaque ETag, unchanged length
			}
			f.mu.Unlock()
			deltaFixture(t, d.store, 2, "仅修改另一篇", false, "")
			_, e = deltaSend(d, q)
			got, readErr := d.base(scope)
			f.mu.Lock()
			defer f.mu.Unlock()
			if e == nil || readErr != nil || !bytes.Equal(deltaJSON(got), deltaJSON(base)) || !bytes.Equal(f.files[deltaName], deltaJSON(base)) || f.writes[deltaName] != 1 || f.writes[name] != 1 {
				t.Fatal("corrupt dependency was accepted or overwritten", e)
			}
		})
	}
}

func TestDav28ScheduleNeverRepairsOrphans(t *testing.T) {
	f, d, q := fixture28(t)
	p := vaultPatch{Meta: deltaJSON(map[string]any{"vaultId": q.VaultID, "serial": 1, "folders": []string{"项目", "项目/测试", "空目录"}}), Notes: []json.RawMessage{[]byte(`{"id":"alpha","schemaVersion":2,"doc":{"type":"doc","content":[]}}`)}}
	if e := d.store.writeVault(p); e != nil {
		t.Fatal(e)
	}
	if _, e := deltaSend(d, q); e != nil {
		t.Fatal(e)
	}
	deltaFixture(t, d.store, 2, "仅手动确认可以修复", false, "")
	disk, _ := scope28(t, d, q)
	name := deltaAsset(disk.data.Notes["alpha"].Assets[0])
	b := []byte("same-content-asset")
	f.mu.Lock()
	f.store(name, b[:8])
	f.mu.Unlock()
	q.Action = "delta-auto"
	q.autoWorkspace = disk.workspace
	_, e := d.run(context.Background(), q)
	f.mu.Lock()
	if e == nil || f.writes[deltaName] != 1 || f.writes[name] != 0 || !bytes.Equal(f.files[name], b[:8]) {
		t.Error("background task repaired a remote object", e)
	}
	f.mu.Unlock()
	if _, e = deltaSend(d, q); e != nil {
		t.Fatal(e)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.writes[name] != 1 || f.writes[deltaName] != 2 || !bytes.Equal(f.files[name], b) {
		t.Fatal("manual repair did not converge after the scheduled hold")
	}
}

func TestDav28UnwritableLocalPublicationReceipt(t *testing.T) {
	f, d, q := fixture28(t)
	deltaFixture(t, d.store, 1, "回执目录暂不可写", false, "")
	_, key := scope28(t, d, q)
	blocked := d.intentPath(key)
	// A directory at the file path deterministically blocks atomic writes
	// even on hosts where chmod does not enforce read-only for a test user.
	if e := os.Mkdir(blocked, 0700); e != nil {
		t.Fatal(e)
	}
	_, e := deltaSend(d, q)
	f.mu.Lock()
	if e == nil || !strings.Contains(e.Error(), "回执") || f.writes[deltaName] != 0 || f.files[deltaName] != nil {
		t.Error("published despite inability to durably recognize a lost reply", e)
	}
	f.mu.Unlock()
	if e := os.Rename(blocked, blocked+".fixture"); e != nil {
		t.Fatal(e)
	}
	out, e := deltaSend(d, q)
	if e != nil || out.Delta.Notes != 0 || out.Delta.Assets != 0 {
		t.Fatal("failed to resume pre-commit without duplicate object PUT", e)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.writes[deltaName] != 1 || f.lastWrite != deltaName {
		t.Fatal("wrong commit order")
	}
}
