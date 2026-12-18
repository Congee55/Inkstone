package main

// Loopback TLS only. The timing test scales the old minute to fractions
// of a second; the optional wall-clock case runs through the actual timeout.
import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestDav29SlowContinuousOriginal(t *testing.T) {
	n := 1453295
	payload := bytes.Repeat([]byte{0x8d}, n)
	copy(payload, []byte("%PDF-1.7\n"))
	name := deltaAsset(syncSHA256(payload) + ".pdf")
	var calls atomic.Int32
	interval := 25 * time.Millisecond
	budget := 250 * time.Millisecond
	const parts = 32
	if os.Getenv("INKSTONE_SLOW_PDF_WALL_CLOCK") == "1" {
		budget = 60 * time.Second
		interval = 2100 * time.Millisecond
	}
	d, m := wire28Object(t, context.Background(), "webdav", false, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("ETag", `"object-opaque"`)
		w.Header().Set("Content-Length", fmt.Sprint(n))
		for i := 0; i < parts; i++ {
			if _, err := w.Write(payload[n*i/parts : n*(i+1)/parts]); err != nil {
				return
			}
			w.(http.Flusher).Flush()
			if i+1 < parts {
				select {
				case <-r.Context().Done():
					return
				case <-time.After(interval):
				}
			}
		}
	})
	d.timeout = budget
	start := time.Now()
	got, _, absent, e := d.get(name, int64(n))
	state := m.snapshot(true)
	t.Logf("idle=%v elapsed=%v calls=%d retries=%d expected=%d downloaded=%d err=%v", budget, time.Since(start), calls.Load(), state.Retries, n, state.Down, e)
	if e != nil || absent || !bytes.Equal(payload, got) || calls.Load() != 1 || state.Retries != 0 || state.Down != int64(n) {
		t.Fatal("an active original was cancelled or restarted")
	}
}

func TestDav29ResumeOriginal(t *testing.T) {
	const n = 1203706
	const partial = 393216
	payload := bytes.Repeat([]byte("abcD"), n/4+1)[:n]
	copy(payload, []byte("%PDF-1.7\n"))
	name := deltaAsset(syncSHA256(payload) + ".pdf")
	const tag = `"remote-opaque"`
	for _, mode := range []string{"resume", "ignored", "changed-tag", "wrong-range", "weak", "wrong-body", "refused", "double-tag", "double-range", "double-encoding", "s3"} {
		t.Run(mode, func(t *testing.T) {
			var calls atomic.Int32
			provider := "webdav"
			if mode == "s3" {
				provider = "s3"
			}
			d, m := wire28Object(t, context.Background(), provider, false, func(w http.ResponseWriter, r *http.Request) {
				i := calls.Add(1)
				w.Header().Set("ETag", tag)
				if i == 1 {
					if mode == "weak" {
						w.Header().Set("ETag", "W/"+tag)
					}
					w.Header().Set("Content-Length", fmt.Sprint(n))
					_, _ = w.Write(payload[:partial])
					w.(http.Flusher).Flush()
					return
				}
				if mode == "weak" || i == 3 {
					if r.Header.Get("Range") != "" || r.Header.Get("If-Range") != "" {
						t.Error("range must be cleared")
					}
					_, _ = w.Write(payload)
					return
				}
				fence := r.Header.Get("If-Range")
				if mode == "s3" {
					fence = r.Header.Get("If-Match")
					signed := r.Header.Get("Authorization")
					if !strings.Contains(signed, "if-match;range;") || r.Header.Get("If-Range") != "" {
						t.Error("range/request condition not covered by SigV4")
					}
				}
				if r.Header.Get("Range") != fmt.Sprintf("bytes=%d-", partial) || fence != tag {
					t.Error("missing fenced suffix request")
				}
				if mode == "double-encoding" {
					w.Header().Add("Content-Encoding", "identity")
					w.Header().Add("Content-Encoding", "gzip")
					_, _ = w.Write(payload)
					return
				}
				if mode == "ignored" {
					_, _ = w.Write(payload)
					return
				}
				if mode == "refused" {
					w.WriteHeader(416)
					return
				}
				if mode == "changed-tag" {
					w.Header().Set("ETag", `"another"`)
				}
				first := partial
				if mode == "wrong-range" {
					first++
				}
				w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", first, n-1, n))
				if mode == "double-tag" {
					w.Header().Add("ETag", tag)
				}
				if mode == "double-range" {
					w.Header().Add("Content-Range", fmt.Sprintf("bytes 0-%d/%d", n-1, n))
				}
				w.Header().Set("Content-Length", fmt.Sprint(n-partial))
				w.WriteHeader(206)
				b := payload[partial:]
				if mode == "wrong-body" {
					b = bytes.Clone(b)
					b[0] ^= 1
				}
				_, _ = w.Write(b)
			})
			got, _, absent, e := d.get(name, int64(n))
			s := m.snapshot(true)
			t.Logf("requests=%d downloaded=%d expected=%d err=%v", calls.Load(), s.Down, n, e)
			if mode == "wrong-body" {
				if !errors.Is(e, errDeltaInvalid) || got != nil {
					t.Fatal("bad resumed digest accepted")
				}
				return
			}
			if mode == "double-encoding" {
				if !errors.Is(e, errDeltaInvalid) || got != nil || deltaFaultCode(e) != "encoding" {
					t.Fatal("ambiguous encoding accepted", e)
				}
				return
			}
			if mode == "wrong-range" || mode == "changed-tag" || mode == "double-tag" || mode == "double-range" {
				if e != nil || !bytes.Equal(got, payload) {
					t.Error("invalid partial contents accepted")
				}
				if e == nil && calls.Load() < 3 {
					t.Error("unsafe suffix accepted without full read")
				}
				return
			}
			if e != nil || absent || !bytes.Equal(payload, got) {
				t.Fatal("resumption or fallback failed", e)
			}
			if (mode == "resume" || mode == "s3") && (s.Down != n || calls.Load() != 2) {
				t.Error("discarded valid prefix")
			}
			if mode == "refused" && calls.Load() != 3 {
				t.Error("no bounded full fallback")
			}
			if (mode == "ignored" || mode == "weak") && s.Down != n+partial {
				t.Error("failed to restart with a full response")
			}
		})
	}
}

// The same bytes and offsets as the two requests observed in the user’s
// diagnostics. They are generated data only, not copies of real documents.
func TestDav29TwoPDFsPreflight(t *testing.T) {
	f, d, q := fixture28(t)
	patch := vaultPatch{Meta: deltaJSON(map[string]any{"vaultId": "vault-01", "folders": []string{"fixture"}, "serial": 1})}
	split := map[string]int{}
	var pdfBytes int64
	for i := 0; i < 20; i++ {
		id := fmt.Sprintf("demo%02d", i)
		doc := map[string]any{"type": "doc", "content": []any{}}
		if i < 6 {
			ext, mime := "txt", "text/plain"
			n := 84000 + i
			if i < 2 {
				ext, mime = "pdf", "application/pdf"
				n = []int{1203706, 1453295}[i]
			}
			raw := bytes.Repeat([]byte{byte(0x41 + i)}, n)
			if i < 2 {
				copy(raw, []byte("%PDF-1.7\n"))
				pdfBytes += int64(n)
			}
			aid := syncSHA256(raw) + "." + ext
			d.store.mu.Lock()
			err := d.store.putAsset(aid, raw)
			d.store.mu.Unlock()
			if err != nil {
				t.Fatal(err)
			}
			if i < 2 {
				f.store(deltaAsset(aid), raw)
				split[deltaAsset(aid)] = []int{393216, 49152}[i]
			}
			doc["content"] = []any{map[string]any{"type": "paragraph", "content": []any{map[string]any{"type": "text", "text": "合成样本"}}}, map[string]any{"type": "attachment", "attrs": map[string]any{"assetId": aid, "size": n, "mime": mime, "open": false, "name": "synthetic." + ext}}}
		}
		patch.Notes = append(patch.Notes, json.RawMessage(deltaJSON(map[string]any{"id": id, "doc": doc, "title": id, "schemaVersion": 2, "revision": 1, "folder": "fixture", "trash": i >= 6})))
	}
	if e := d.store.writeVault(patch); e != nil {
		t.Fatal(e)
	}
	f.before = func(f *dav28, w http.ResponseWriter, r *http.Request, k string) bool {
		cut, ok := split[k]
		if !ok {
			return false
		}
		if r.Method != "GET" {
			t.Error("duplicate PDF write")
			w.WriteHeader(403)
			return true
		}
		raw := f.files[k]
		w.Header().Set("ETag", f.tags[k])
		if f.gets[k] == 1 {
			w.Header().Set("Content-Length", fmt.Sprint(len(raw)))
			_, _ = w.Write(raw[:cut])
			w.(http.Flusher).Flush()
			return true
		}
		if r.Header.Get("If-Range") != f.tags[k] || r.Header.Get("Range") != fmt.Sprintf("bytes=%d-", cut) {
			t.Error("no fenced suffix")
		}
		w.Header().Set("Content-Length", fmt.Sprint(len(raw)-cut))
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", cut, len(raw)-1, len(raw)))
		w.WriteHeader(206)
		_, _ = w.Write(raw[cut:])
		return true
	}
	q.Action = "delta-prepare"
	prep, err := d.run(context.Background(), q)
	if err != nil {
		t.Fatal(err)
	}
	b := prep.Delta.Breakdown
	if b == nil || b.Base || b.PDFs != 2 || b.PDFBytes != pdfBytes || b.AssetsBytes+b.NotesBytes != prep.Delta.Bytes || b.Candidate != prep.Delta.Bytes {
		t.Fatal("incorrect upload projection", b)
	}
	m := newSyncMeter(false)
	q.Action = "delta-push"
	q.DeltaTicket = prep.Delta.Ticket
	out, err := d.run(m.context(context.Background()), q)
	if err != nil {
		t.Fatal(err)
	}
	snap := m.snapshot(true)
	var read int64
	var suffix int
	for _, x := range snap.History {
		if x.Stage == "检查已有对象" && x.Status == 200 || x.Stage == "断点续读附件" && x.Status == 206 {
			read += x.Actual
		}
		if x.Stage == "断点续读附件" && x.Status == 206 {
			suffix++
		}
	}
	if suffix != 2 || read != pdfBytes || snap.Retries != 2 || out.Delta.Assets != 4 || out.Delta.Notes != 6 || snap.Verified != snap.Bytes || snap.Files != 13 || len(snap.Streams) != 0 {
		t.Fatal("preflight failed to resume", snap)
	}
	f.mu.Lock()
	f.before = nil
	if f.writes[deltaName] != 1 || f.lastWrite != deltaName {
		t.Error("manifest must be last")
	}
	for key := range split {
		if f.writes[key] != 0 || f.gets[key] != 2 {
			t.Error("unexpected PDF requests")
		}
	}
	f.mu.Unlock()
	t.Logf("%d notes, %d tombstones, %d originals: projection=%d B, notes=%d B; two PDFs=%d B, downloaded once across 2 interrupted GET + 2 suffix GET, 0 PDF PUT; avoided=%d B, manifest last", prep.Delta.NoteCount, prep.Delta.TrashCount, prep.Delta.Assets, prep.Delta.Bytes, b.NotesBytes, read, 393216+49152)
	q.Action = "delta-prepare"
	prep, err = d.run(context.Background(), q)
	if err != nil || !prep.Delta.Breakdown.Base || prep.Delta.Breakdown.Candidate != 0 {
		t.Fatal("duplicate transfer in preview", err, prep)
	}
	m = newSyncMeter(false)
	q.Action = "delta-push"
	q.DeltaTicket = prep.Delta.Ticket
	out, err = d.run(m.context(context.Background()), q)
	snap = m.snapshot(true)
	if err != nil || !out.Unchanged || len(snap.History) != 1 || snap.History[0].Stage != "读取增量清单" || snap.Up != 0 {
		t.Fatal("no-op re-read PDF", err, snap)
	}
	t.Logf("repeat: 1 manifest GET, %d bytes down, %d up, 0 PDF GET/PUT", snap.Down, snap.Up)
}

func TestDav29NoProgressAndStop(t *testing.T) {
	payload := bytes.Repeat([]byte("x"), 65536)
	for _, mode := range []string{"read_idle", "task_timeout", "cancelled"} {
		t.Run(mode, func(t *testing.T) {
			var n atomic.Int32
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			d, m := wire28Object(t, ctx, "webdav", false, func(w http.ResponseWriter, r *http.Request) {
				if n.Add(1) > 1 {
					_, _ = w.Write(payload)
					return
				}
				w.Header().Set("Content-Length", fmt.Sprint(len(payload)))
				_, _ = w.Write(payload[:1024])
				w.(http.Flusher).Flush()
				if mode == "cancelled" {
					cancel()
				}
				select {
				case <-r.Context().Done():
				case <-time.After(2 * time.Second):
					t.Error("server was not cancelled")
				}
			})
			d.timeout = 350 * time.Millisecond
			if mode == "task_timeout" {
				limited, stop := context.WithTimeout(d.ctx, 180*time.Millisecond)
				defer stop()
				d.ctx = limited
			}
			got, _, _, err := d.get(deltaAsset(syncSHA256(payload)+".pdf"), int64(len(payload)))
			snap := m.snapshot(true)
			if len(snap.History) == 0 || snap.History[0].Code != mode || len(snap.Streams) != 0 {
				t.Fatal("wrong reason or stream leak", snap, err)
			}
			if mode == "read_idle" {
				if err != nil || !bytes.Equal(got, payload) || n.Load() != 2 || snap.Retries != 1 {
					t.Fatal("idle did not recover", snap, err)
				}
			} else if !errors.Is(err, d.ctx.Err()) || got != nil || n.Load() != 1 || snap.Retries != 0 {
				t.Fatal("cancellation retried", err, snap)
			}
		})
	}
}

type stalled29 struct {
	ctx  context.Context
	once sync.Once
}

func (s *stalled29) Read(b []byte) (int, error) {
	n := 0
	s.once.Do(func() { n = copy(b, []byte("abc")) })
	if n > 0 {
		return n, nil
	}
	<-s.ctx.Done()
	return 0, s.ctx.Err()
}
func (*stalled29) Close() error { return nil }
func TestDav29ScheduledStreamCancellation(t *testing.T) {
	for _, action := range []string{"parent", "stop", "disable"} {
		t.Run(action, func(t *testing.T) {
			f, d, q, profiles, s := autoTestOpen(t, "webdav")
			now := time.Now()
			if e := s.configure(context.Background(), autoTestProfile(t, profiles, q), now); e != nil {
				t.Fatal(e)
			}
			initial := f.manifest()
			deltaFixture(t, d.store, 2, "新增正文，复用附件", false, "")
			var calls atomic.Int32
			c := *d.client
			original := c.Transport
			c.Transport = inkTransport(func(r *http.Request) (*http.Response, error) {
				if r.Method == "GET" && strings.Contains(r.URL.Path, "/asset-") {
					calls.Add(1)
					response := mockedInkResponse(200, "same-content-asset")
					response.ContentLength = int64(len("same-content-asset"))
					response.Body = &stalled29{ctx: r.Context()}
					return response, nil
				}
				return original.RoundTrip(r)
			})
			s.delta.client = &c
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			done := make(chan error, 1)
			go func() { done <- s.tick(ctx, now.Add(6*time.Minute), false, "") }()
			deadline := time.Now().Add(4 * time.Second)
			for {
				snap := s.progress(false)
				if snap != nil && len(snap.Streams) == 1 && snap.Streams[0].Current == 3 {
					break
				}
				if time.Now().After(deadline) {
					t.Fatal("no real stream progress before cancel")
				}
				time.Sleep(time.Millisecond * 5)
			}
			if _, e := s.gate.reserve(now.Add(2 * time.Hour)); !errors.Is(e, errSyncBusy) {
				t.Error("overlapping manual allowed")
			}
			switch action {
			case "parent":
				cancel()
			case "stop":
				if !s.cancelRun() {
					t.Error("failed to stop current run")
				}
			case "disable":
				if e := s.disable(); e != nil {
					t.Error(e)
				}
			}
			select {
			case err := <-done:
				if err == nil {
					t.Error("cancelled task reported success")
				}
			case <-time.After(2 * time.Second):
				t.Fatal("cancel/stop did not interrupt active body")
			}
			v := s.progress(true)
			if v.Running || len(v.Streams) > 0 || v.Retries != 0 || calls.Load() != 1 || !bytes.Equal(initial, f.manifest()) {
				t.Fatal("continued after cancellation", v)
			}
			if action == "disable" && s.current().Enabled {
				t.Error("disabled schedule resurrected")
			}
			if lease, e := s.gate.reserve(now.Add(2 * time.Hour)); e != nil {
				t.Error(e)
			} else {
				s.gate.release(lease)
			}
		})
	}
}

func TestDav29BudgetAndTicketFences(t *testing.T) {
	now := time.Now()
	p := &deltaPreview{until: now.Add(-time.Second), ackUntil: now.Add(time.Minute), ready: true}
	if p.validAt("delta-ready", now) || !p.validAt("delta-ack", now) || p.validAt("delta-ack", now.Add(2*time.Minute)) {
		t.Error("late ack became a new grant")
	}
	p.ready = false
	if p.validAt("delta-ack", now) {
		t.Error("missing verified ready")
	}
	for _, provider := range []string{"webdav", "s3"} {
		for _, action := range []string{"delta-push", "delta-ready", "delta-auto", "schedule-run"} {
			if x := deltaJobBudget(action, provider); x != 75*time.Minute {
				t.Fatal("wrong job cap", action, provider, x)
			}
		}
	}
	var trace deltaHTTPTrace
	ctx, stop := trace.timedContext(context.Background(), time.Minute, 1453295)
	defer stop()
	at, ok := ctx.Deadline()
	if !ok || time.Until(at) < 31*time.Minute || time.Until(at) > 50*time.Minute {
		t.Fatal("hit 60s wall again for a 1,453,295 B stream at 819 B/s", at)
	}
	var g syncGate
	lease, err := g.reserve(now)
	if err != nil {
		t.Fatal(err)
	}
	leave, err := g.enter(lease, now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = g.reserve(now.Add(time.Hour)); !errors.Is(err, errSyncBusy) {
		t.Fatal("active stream lock expired")
	}
	g.release(lease)
	leave()
	if _, err = g.enter(lease, now.Add(time.Minute)); !errors.Is(err, errSyncBusy) {
		t.Fatal("released lease revived")
	}
}

func TestDav29ProjectionConsistency(t *testing.T) {
	_, d, q := fixture28(t)
	vault28(t, d, 1)
	ctx := context.Background()
	disk, e := deltaReadDiskContext(ctx, d.store, q.VaultID)
	if e != nil {
		t.Fatal(e)
	}
	repeat, e := deltaProjectDisk(ctx, d.store, q.VaultID, &disk)
	if e != nil || repeat.stamp != disk.stamp || len(repeat.raw) != len(disk.raw) {
		t.Fatal("not same canonical projection", e)
	}
	for k, b := range repeat.raw {
		if &b[0] != &disk.raw[k][0] {
			t.Fatal("unchanged note was re-encoded")
		}
	}
	vault28(t, d, 2)
	updated, e := deltaProjectDisk(ctx, d.store, q.VaultID, &disk)
	full, e2 := deltaReadDiskContext(ctx, d.store, q.VaultID)
	if e != nil || e2 != nil || updated.stamp != full.stamp || updated.stamp == disk.stamp {
		t.Fatal("real edit missed", e, e2)
	}
}

var _ io.ReadCloser = (*stalled29)(nil)

// The RoundTripper in this test controls how quickly the transport consumes
// the request body without relying on a particular host's TCP send buffer.
func TestDav29ProgressingPUT(t *testing.T) {
	payload := bytes.Repeat([]byte("original"), 16384)
	m := newSyncMeter(false)
	client := &http.Client{Transport: inkTransport(func(r *http.Request) (*http.Response, error) {
		defer r.Body.Close()
		if r.Method != "PUT" || r.Header.Get("If-None-Match") != "*" {
			t.Error("wrong PUT condition")
		}
		var got bytes.Buffer
		chunk := make([]byte, 4096)
		for {
			n, err := r.Body.Read(chunk)
			got.Write(chunk[:n])
			if err == io.EOF {
				break
			}
			if err != nil {
				return nil, err
			}
			select {
			case <-r.Context().Done():
				return nil, r.Context().Err()
			case <-time.After(20 * time.Millisecond):
			}
		}
		if !bytes.Equal(got.Bytes(), payload) {
			t.Error("upload bytes changed")
		}
		return mockedInkResponse(201, ""), nil
	})}
	d, e := openDeltaObject(m.context(context.Background()), client, deltaQ("webdav"))
	if e != nil {
		t.Fatal(e)
	}
	d.timeout = 250 * time.Millisecond
	name := deltaAsset(syncSHA256(payload) + ".pdf")
	status, e := d.send("上传附件原件", name, deltaBytes(payload), "", 0)
	snap := m.snapshot(true)
	if status != 201 || e != nil || snap.Up != int64(len(payload)) || len(snap.Streams) > 0 {
		t.Fatal("progressing PUT interrupted", status, e, snap)
	}
}

// Timings are informational only; cancellation, identical projection and
// absence of previous note bodies in transfers are the regression assertions.
func TestDav29ProjectionWithHistory(t *testing.T) {
	_, d, q := fixture28(t)
	p := vaultPatch{Meta: deltaJSON(map[string]any{"vaultId": q.VaultID, "serial": 1, "folders": []string{"bench"}})}
	for i := 0; i < 48; i++ {
		id := fmt.Sprintf("history-%d", i)
		doc := func(s string) map[string]any {
			return map[string]any{"type": "doc", "content": []any{map[string]any{"type": "paragraph", "content": []any{map[string]any{"type": "text", "text": s}}}}}
		}
		prev := map[string]any{"title": "旧版本", "doc": doc("archived-only-" + strings.Repeat("版本", 384))}
		p.Notes = append(p.Notes, json.RawMessage(deltaJSON(map[string]any{"title": id, "id": id, "folder": "bench", "revision": 1, "schemaVersion": 2, "doc": doc(strings.Repeat("正文", 96)), "versions": []any{prev, prev, prev, prev}})))
	}
	if e := d.store.writeVault(p); e != nil {
		t.Fatal(e)
	}
	ctx := context.Background()
	disk, e := deltaReadDiskContext(ctx, d.store, q.VaultID)
	if e != nil {
		t.Fatal(e)
	}
	for _, v := range disk.raw {
		if bytes.Contains(v, []byte("archived-only-")) {
			t.Fatal("private history projected")
		}
	}
	sample := func(previous *deltaDisk) time.Duration {
		start := time.Now()
		r, e := deltaProjectDisk(ctx, d.store, q.VaultID, previous)
		elapsed := time.Since(start)
		if e != nil || r.stamp != disk.stamp {
			t.Fatal("projection differs", e)
		}
		return elapsed
	}
	var full, repeat []time.Duration
	for i := 0; i < 7; i++ {
		full = append(full, sample(nil))
		repeat = append(repeat, sample(&disk))
	}
	slices.Sort(full)
	slices.Sort(repeat)
	t.Logf("local synthetic 48 notes × 4 prior versions, paired 7-run median full=%v same-job recheck=%v (not network timings)", full[3], repeat[3])
}
