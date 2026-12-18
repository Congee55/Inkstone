package main

// Loopback TLS only. No real WebDAV account or production vault. The
// mock transport tests below exercise framing errors that net/http normally
// translates to unexpected EOF before it reaches the application.
import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Run real condition probes before testing writes. Keep their progress out
// of the per-request measurements. All network paths must stay on loopback.
func wire28Object(t *testing.T, ctx context.Context, provider string, writable bool, h http.HandlerFunc) (*deltaObject, *syncMeter) {
	t.Helper()
	q := deltaQ(provider)
	if provider == "s3" {
		q.Region = "us-east-1"
		q.AccessKey = "access-fixture"
		q.SecretKey = deltaPrivate
	}
	f := &deltaTLS{t: t, q: q, objects: map[string][]byte{}}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/bucket/砚记 工作.json.v2/") || r.Method == "DELETE" {
			t.Error("unexpected request")
			w.WriteHeader(400)
			return
		}
		if strings.HasSuffix(r.URL.Path, "/conditions.json") || r.Method == "MKCOL" {
			f.ServeHTTP(w, r)
			return
		}
		if r.Method == "GET" && (r.Header.Get("Accept-Encoding") != "identity" || r.Header.Get("Cache-Control") != "no-cache") {
			t.Error("not a canonical GET")
		}
		h(w, r)
	}))
	t.Cleanup(srv.Close)
	q.Endpoint = srv.URL + "/bucket/砚记 工作.json"
	d, e := openDeltaObject(ctx, srv.Client(), q)
	if e != nil {
		t.Fatal(e)
	}
	if writable {
		if e := d.ensureWritable(); e != nil {
			t.Fatal(e)
		}
	}
	m := newSyncMeter(false)
	d.ctx = m.context(ctx)
	return d, m
}

func wire28Local(t *testing.T, raw []byte) (string, string) {
	t.Helper()
	dir := filepath.Join(t.TempDir(), attachmentDir)
	if e := os.MkdirAll(dir, 0700); e != nil {
		t.Fatal(e)
	}
	id := syncSHA256(raw) + ".txt"
	path := filepath.Join(dir, id)
	if e := os.WriteFile(path, raw, 0600); e != nil {
		t.Fatal(e)
	}
	return deltaAsset(id), path
}

func TestInkSync28FramingAndPrivacy(t *testing.T) {
	want := []byte("private-fixture-note-body")
	object := deltaAsset(syncSHA256(want) + ".txt")
	for _, tc := range []struct {
		mode, code string
		requests   int
	}{
		{"chunked-ok", "", 1},
		{"chunked-cut", "unexpected_eof", 3},
		{"declared-too-large", "too_large", 1},
		{"complete-but-short", "content_length", 1},
		{"wrong-sha-correct-looking-etag", "sha256", 1},
		{"wrong-representation", "encoding", 1},
		{"auth-error", "http_status", 1},
		{"gateway-then-recover", "", 3},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			var count atomic.Int64
			d, m := wire28Object(t, context.Background(), "webdav", false, func(w http.ResponseWriter, r *http.Request) {
				n := count.Add(1)
				if r.Method != "GET" {
					t.Error("read test attempted a write")
				}
				// An opaque validator, even if it *looks* like a digest, is not
				// evidence that these are the expected bytes.
				w.Header().Set("ETag", `"`+syncSHA256(want)+`"`)
				switch tc.mode {
				case "chunked-ok", "chunked-cut":
					w.WriteHeader(200)
					w.(http.Flusher).Flush()
					_, _ = w.Write(want[:5])
					w.(http.Flusher).Flush()
					if tc.mode == "chunked-cut" {
						panic(http.ErrAbortHandler)
					}
					_, _ = w.Write(want[5:])
				case "declared-too-large":
					w.Header().Set("Content-Length", fmt.Sprint(len(want)+1))
					_, _ = w.Write(want)
				case "complete-but-short":
					_, _ = w.Write(want[:5])
				case "wrong-sha-correct-looking-etag":
					_, _ = w.Write(bytes.Repeat([]byte("x"), len(want)))
				case "wrong-representation":
					w.Header().Set("Content-Encoding", "gzip")
					_, _ = w.Write(want)
				case "auth-error":
					w.WriteHeader(401)
					fmt.Fprintf(w, "<Error><Code>%s</Code><Message>%s</Message></Error>", deltaPrivate, want)
				case "gateway-then-recover":
					if n < 3 {
						w.WriteHeader(503)
						return
					}
					_, _ = w.Write(want)
				}
			})
			b, _, absent, e := d.get(object, int64(len(want)))
			if tc.code == "" && (e != nil || absent || !bytes.Equal(b, want)) {
				t.Fatal("lost correct body", e)
			}
			if tc.code != "" && (e == nil || b != nil || deltaFaultCode(e) != tc.code) {
				t.Fatalf("wrong classification: %v code=%s", e, deltaFaultCode(e))
			}
			state := m.snapshot(true)
			if n := count.Load(); n != int64(tc.requests) || len(state.History) != tc.requests || state.Retries != tc.requests-1 {
				t.Fatalf("unbounded attempts or wrong progress: %d %+v", n, state)
			}
			if tc.requests == 3 && !d.flow.serial {
				t.Fatal("did not reduce concurrency")
			}
			if tc.mode == "chunked-cut" {
				last := state.History[2]
				if last.Expected != -1 || last.Actual != 5 || !errors.Is(e, io.ErrUnexpectedEOF) {
					t.Fatal("lost EOF cause or lengths", last, e)
				}
			}
			data, _ := json.Marshal(state.History)
			for _, s := range []string{deltaPrivate, string(want), "Authorization", "https://", "砚记 工作.json", object} {
				if bytes.Contains(data, []byte(s)) || strings.Contains(fmt.Sprint(e), s) {
					t.Fatalf("sensitive field in diagnostics: %s", s)
				}
			}
			t.Logf("GET=%d retries=%d read=%d final=%q", count.Load(), state.Retries, state.Down, deltaFaultCode(e))
		})
	}
}

func TestInkSync28MismatchedDeclaredLength(t *testing.T) {
	var calls atomic.Int64
	m := newSyncMeter(false)
	c := &http.Client{Transport: inkTransport(func(r *http.Request) (*http.Response, error) {
		calls.Add(1)
		resp := mockedInkResponse(200, "short")
		resp.ContentLength = 10
		return resp, nil
	})}
	d, e := openDeltaObject(m.context(context.Background()), c, deltaQ("webdav"))
	if e != nil {
		t.Fatal(e)
	}
	b, _, _, e := d.get(deltaName, deltaLimit)
	if b != nil || calls.Load() != 3 || deltaFaultCode(e) != "content_length" || !errors.Is(e, io.ErrUnexpectedEOF) {
		t.Fatalf("unverified short read accepted: %v", e)
	}
	for _, v := range m.snapshot(true).History {
		if v.Actual != 5 || v.Expected != 10 || v.Code != "content_length" || v.Status != 200 {
			t.Fatal("missing diagnostic lengths", v)
		}
	}
	t.Log(e)
}

func TestInkSync28RequestDeadlineAndCancel(t *testing.T) {
	for _, mode := range []string{"connect_timeout", "header_timeout", "read_timeout", "cancelled", "task_timeout"} {
		t.Run(mode, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			var calls atomic.Int64
			var d *deltaObject
			var m *syncMeter
			const text = "validated-body"
			if mode == "connect_timeout" {
				m = newSyncMeter(false)
				var last time.Time
				c := &http.Client{Transport: inkTransport(func(r *http.Request) (*http.Response, error) {
					deadline, ok := r.Context().Deadline()
					if !ok || !deadline.After(last) {
						t.Error("missing fresh per-request deadline")
					}
					last = deadline
					if calls.Add(1) == 1 {
						return nil, &net.OpError{Op: "dial", Net: "tcp", Err: context.DeadlineExceeded}
					}
					return mockedInkResponse(200, text), nil
				})}
				var err error
				d, err = openDeltaObject(m.context(ctx), c, deltaQ("webdav"))
				if err != nil {
					t.Fatal(err)
				}
			} else {
				d, m = wire28Object(t, ctx, "webdav", false, func(w http.ResponseWriter, r *http.Request) {
					if calls.Add(1) > 1 {
						_, _ = io.WriteString(w, text)
						return
					}
					if mode != "header_timeout" {
						w.Header().Set("Content-Length", fmt.Sprint(len(text)))
						_, _ = io.WriteString(w, text[:4])
						w.(http.Flusher).Flush()
					}
					if mode == "cancelled" {
						cancel()
					}
					select {
					case <-r.Context().Done():
					case <-time.After(2 * time.Second):
						t.Error("request context did not stop")
					}
				})
				d.timeout = 250 * time.Millisecond
			}
			if mode == "task_timeout" {
				limited, stop := context.WithTimeout(d.ctx, 120*time.Millisecond)
				defer stop()
				d.ctx = limited
			}
			b, _, _, e := d.get(deltaName, deltaLimit)
			state := m.snapshot(true)
			if len(state.History) == 0 || state.History[0].Code != mode {
				t.Fatalf("expected %s: err=%v %+v", mode, e, state.History)
			}
			switch mode {
			case "cancelled", "task_timeout":
				if calls.Load() != 1 || !errors.Is(e, d.ctx.Err()) || len(b) != 0 || state.Retries != 0 {
					t.Fatal("retried a stopped job", e, calls.Load())
				}
			default:
				if calls.Load() != 2 || e != nil || string(b) != text || state.Retries != 1 {
					t.Fatal("request timeout did not recover", e, calls.Load())
				}
			}
			t.Logf("%s: requests=%d first length=%d/%d, retry=%d", mode, calls.Load(), state.History[0].Actual, state.History[0].Expected, state.Retries)
		})
	}
}

func TestInkSync28StreamedPUTReconciliation(t *testing.T) {
	for _, mode := range []string{"lost-success", "not-stored", "short-receipt", "local-file-swapped", "signed-s3", "empty-file"} {
		t.Run(mode, func(t *testing.T) {
			payload := bytes.Repeat([]byte("streaming fixture 28"), 16384)
			if mode == "empty-file" {
				payload = nil
			}
			digest := syncSHA256(payload)
			name, path := wire28Local(t, payload)
			provider := "webdav"
			if mode == "signed-s3" {
				provider = "s3"
			}
			var mu sync.Mutex
			var put, get int
			var exists bool
			d, m := wire28Object(t, context.Background(), provider, true, func(w http.ResponseWriter, r *http.Request) {
				mu.Lock()
				defer mu.Unlock()
				if !strings.HasSuffix(r.URL.Path, "/"+name) {
					t.Error("unexpected object")
				}
				switch r.Method {
				case "GET":
					get++
					if !exists {
						w.WriteHeader(404)
						return
					}
					w.Header().Set("ETag", `"not-a-sha256"`)
					_, _ = w.Write(payload)
				case "PUT":
					put++
					if put > 1 && get < 2 {
						t.Error("second PUT sent before GET reconciliation")
					}
					if r.Header.Get("If-None-Match") != "*" || r.Header.Get("Content-Type") != "application/octet-stream" || r.ContentLength != int64(len(payload)) || len(r.TransferEncoding) > 0 {
						t.Error("wrong write framing or condition")
					}
					if mode == "signed-s3" && (r.Header.Get("X-Amz-Content-Sha256") != digest || !strings.Contains(r.Header.Get("Authorization"), "if-none-match")) {
						t.Error("streamed SigV4 body digest or signed condition lost")
					}
					b, e := io.ReadAll(r.Body)
					if e != nil || !bytes.Equal(b, payload) {
						t.Error("retry did not start from byte zero")
					}
					if put == 1 {
						switch mode {
						case "lost-success":
							exists = true
							panic(http.ErrAbortHandler)
						case "short-receipt":
							exists = true
							w.Header().Set("Content-Length", "20")
							w.WriteHeader(201)
							_, _ = io.WriteString(w, "half")
							w.(http.Flusher).Flush()
							panic(http.ErrAbortHandler)
						case "local-file-swapped":
							if e := os.WriteFile(path, bytes.Repeat([]byte("Z"), len(payload)), 0600); e != nil {
								t.Error(e)
							}
							w.WriteHeader(503)
							return
						case "not-stored", "signed-s3":
							w.WriteHeader(503)
							return
						}
					}
					exists = true
					w.WriteHeader(201)
				default:
					t.Error("unexpected request type")
				}
			})
			wrote, e := d.putFile(name, path, int64(len(payload)), digest)
			mu.Lock()
			defer mu.Unlock()
			if mode == "local-file-swapped" {
				if !errors.Is(e, errDeltaBlocked) || put != 1 || wrote || exists {
					t.Fatal("unverified local replacement uploaded", e)
				}
			} else {
				expected := 1
				if mode == "not-stored" || mode == "signed-s3" {
					expected = 2
				}
				if !wrote || e != nil || !exists || put != expected || get < 2 {
					t.Fatalf("did not safely reconcile: wrote=%v error=%v put=%d get=%d", wrote, e, put, get)
				}
			}
			s := m.snapshot(true)
			if s.Up != int64(put*len(payload)) {
				t.Fatalf("upload progress not actual bytes: %+v", s)
			}
			t.Logf("GET=%d PUT=%d uploaded=%d downloaded=%d retries=%d error=%v", get, put, s.Up, s.Down, s.Retries, e)
		})
	}
}

func TestInkSync28RejectUnsafeRepair(t *testing.T) {
	for _, mode := range []string{"weak-tag", "not-a-prefix", "head-unavailable", "head-size-disagrees", "object-raced", "head-raced", "manifest-raced", "referenced", "repair-cas-conflict"} {
		t.Run(mode, func(t *testing.T) {
			raw := []byte("only this verified prefix may be repaired")
			name, path := wire28Local(t, raw)
			partial := raw[:12]
			if mode == "not-a-prefix" {
				partial = []byte("bogus")
			}
			var manifests, reads, heads, writes atomic.Int64
			d, _ := wire28Object(t, context.Background(), "webdav", true, func(w http.ResponseWriter, r *http.Request) {
				if strings.HasSuffix(r.URL.Path, "/"+deltaName) {
					n := manifests.Add(1)
					if mode == "referenced" || (mode == "manifest-raced" && n > 1) {
						m := deltaManifest{Kind: deltaProtocol, Version: 2, Vault: "vault-01", Generation: 1, Notes: map[string]deltaEntry{"other": {Hash: syncSHA256([]byte("a valid reference")), Assets: []string{filepath.Base(path)}}}}
						w.Header().Set("ETag", `"manifest-id"`)
						_, _ = w.Write(deltaJSON(m))
					} else {
						w.WriteHeader(404)
					}
					return
				}
				if !strings.HasSuffix(r.URL.Path, "/"+name) {
					t.Error("unexpected object")
				}
				w.Header().Set("ETag", `"short-tag"`)
				switch r.Method {
				case "GET":
					n := reads.Add(1)
					if mode == "weak-tag" {
						w.Header().Set("ETag", `W/"weak"`)
					}
					if mode == "object-raced" && n >= 2 {
						w.Header().Set("ETag", `"new-owner"`)
					}
					_, _ = w.Write(partial)
				case "HEAD":
					heads.Add(1)
					if r.Header.Get("If-Match") != `"short-tag"` || r.Header.Get("Accept-Encoding") != "identity" || r.Header.Get("Cache-Control") != "no-cache" {
						t.Error("unfenced HEAD representing a different object")
					}
					if mode == "head-unavailable" {
						w.WriteHeader(405)
						return
					}
					if mode == "head-raced" {
						w.WriteHeader(412)
						return
					}
					if mode == "head-size-disagrees" {
						w.Header().Set("Content-Length", fmt.Sprint(len(raw)))
					} else {
						w.Header().Set("Content-Length", fmt.Sprint(len(partial)))
					}
					w.WriteHeader(200)
				case "PUT":
					writes.Add(1)
					if mode != "repair-cas-conflict" || r.Header.Get("If-Match") != `"short-tag"` || r.Header.Get("If-None-Match") != "" {
						t.Error("attempted unsafe repair")
					}
					w.WriteHeader(412)
				default:
					t.Error("unsupported mutation")
				}
			})
			if _, _, _, e := d.get(deltaName, deltaLimit); e != nil {
				t.Fatal(e)
			}
			// Deliberately permissive outer predicate: even if the caller
			// errs, independent live checks must protect every active version.
			d.repairCheck = func(string) bool { return true }
			ok, e := d.putFile(name, path, int64(len(raw)), syncSHA256(raw))
			wantWrites := int64(0)
			if mode == "repair-cas-conflict" {
				wantWrites = 1
				if !errors.Is(e, errDeltaConflict) {
					t.Fatal("a repair CAS race must remain a conflict", e)
				}
			}
			if ok || e == nil || writes.Load() != wantWrites {
				t.Fatalf("unsafe repair: %d PUT; error=%v", writes.Load(), e)
			}
			t.Logf("GET=%d HEAD=%d conditional attempts=%d accepted=0: %v", reads.Load(), heads.Load(), writes.Load(), e)
		})
	}
}

func TestInkSync28ManifestNotReplayed(t *testing.T) {
	for _, mode := range []string{"lost-committed", "lost-not-committed", "412", "missing-etag", "stale-etag", "raced"} {
		t.Run(mode, func(t *testing.T) {
			raw := func(g uint64) []byte {
				return deltaJSON(deltaManifest{Kind: deltaProtocol, Version: 2, Vault: "vault-01", Generation: g, Notes: map[string]deltaEntry{}})
			}
			var calls atomic.Int64
			d, m := wire28Object(t, context.Background(), "webdav", true, func(w http.ResponseWriter, r *http.Request) {
				if !strings.HasSuffix(r.URL.Path, "/"+deltaName) {
					t.Error("unexpected request")
				}
				if r.Method == "PUT" {
					if calls.Add(1) != 1 || r.Header.Get("If-Match") != `"revision-A"` {
						t.Error("replayed or unguarded manifest")
					}
					body, e := io.ReadAll(r.Body)
					if e != nil || !bytes.Equal(body, raw(2)) {
						t.Error("wrong manifest bytes")
					}
					if mode == "412" {
						w.WriteHeader(412)
						return
					}
					if strings.HasPrefix(mode, "lost-") {
						panic(http.ErrAbortHandler)
					}
					w.WriteHeader(204)
					return
				}
				if calls.Load() == 0 || mode == "lost-not-committed" {
					w.Header().Set("ETag", `"revision-A"`)
					_, _ = w.Write(raw(1))
					return
				}
				if mode != "missing-etag" {
					w.Header().Set("ETag", `"revision-B"`)
				}
				if mode == "stale-etag" {
					w.Header().Set("ETag", `"revision-A"`)
				}
				if mode == "raced" {
					_, _ = w.Write(raw(3))
					return
				}
				_, _ = w.Write(raw(2))
			})
			_, tag, absent, err := d.get(deltaName, deltaLimit)
			if err != nil || absent {
				t.Fatal(err)
			}
			_, err = d.publish(raw(2), tag)
			if calls.Load() != 1 || (err == nil) != (mode == "lost-committed") {
				t.Fatalf("commit incorrectly decided: attempts=%d err=%v", calls.Load(), err)
			}
			if (mode == "412" || mode == "stale-etag") && !errors.Is(err, errDeltaConflict) {
				t.Fatal("not a conflict", err)
			}
			t.Logf("PUT=%d HTTP exchanges=%d result=%v", calls.Load(), len(m.snapshot(true).History), err)
		})
	}
}

func TestInkSync28AdaptiveConcurrency(t *testing.T) {
	var failures, active, peak atomic.Int64
	d, _ := wire28Object(t, context.Background(), "webdav", false, func(w http.ResponseWriter, r *http.Request) {
		if failures.Add(-1) >= 0 {
			w.WriteHeader(503)
			return
		}
		n := active.Add(1)
		defer active.Add(-1)
		for p := peak.Load(); n > p && !peak.CompareAndSwap(p, n); p = peak.Load() {
		}
		time.Sleep(35 * time.Millisecond)
		_, _ = io.WriteString(w, "x")
	})
	burst := func() int64 {
		peak.Store(0)
		e := deltaParallel(d.ctx, []int{1, 2, 3, 4, 5, 6}, 4, func(work context.Context, _ int) error {
			_, _, _, err := scopedDeltaBackend(work, d).get("conditions-read", 10)
			return err
		})
		if e != nil {
			t.Fatal(e)
		}
		return peak.Load()
	}
	first := burst()
	failures.Store(2)
	if _, _, _, err := d.get("retry-read", 10); err != nil {
		t.Fatal(err)
	}
	second := burst()
	if first != 2 || second != 1 {
		t.Fatalf("network fan-out before=%d after=%d", first, second)
	}
	if err := d.flow.enter(context.Background()); err != nil {
		t.Fatal(err)
	}
	defer d.flow.leave(false, 0)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	if err := d.flow.enter(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("cancelled waiter not released", err)
	}
	t.Logf("active HTTP exchanges: %d -> %d after two 503s; queued cancellation delivered", first, second)
}
