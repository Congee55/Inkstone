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
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestInkSync27WebDAVCompatibility(t *testing.T) {
	for _, mode := range []string{"previously-applied", "missing-etag", "ignored-condition", "visible-late", "different-bytes", "known-manifest-without-etag"} {
		t.Run(mode, func(t *testing.T) {
			f := &deltaTLS{t: t, q: deltaQ("webdav"), objects: map[string][]byte{}}
			var once sync.Once
			var lateReads, identity, attemptedManifest atomic.Int64
			var hadAsset atomic.Bool
			wrap := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				key := r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:]
				if r.Method == "GET" {
					if r.Header.Get("Accept-Encoding") == "identity" {
						identity.Add(1)
					}
					if (key == "conditions.json" && mode == "missing-etag") || (key == deltaName && mode == "known-manifest-without-etag") {
						f.mu.Lock()
						data, ok := f.objects[key]
						f.mu.Unlock()
						if ok {
							w.Header().Set("ETag", `W/"fixture-weak"`)
							w.Write(data)
							return
						}
					}
					if strings.HasPrefix(key, "asset-") && hadAsset.Load() {
						if mode == "visible-late" {
							hidden := false
							once.Do(func() { hidden = true })
							if hidden {
								lateReads.Add(1)
								w.WriteHeader(404)
								return
							}
						}
						if mode == "different-bytes" {
							f.mu.Lock()
							data := bytes.Clone(f.objects[key])
							f.mu.Unlock()
							if len(data) > 0 {
								data[0] ^= 1
								w.Write(data)
								return
							}
						}
					}
				}
				if r.Method == "PUT" {
					if key == deltaName {
						attemptedManifest.Add(1)
					}
					if key == "conditions.json" && mode == "previously-applied" && strings.HasPrefix(r.Header.Get("If-Match"), "\"never-inkstone-") {
						b, _ := io.ReadAll(r.Body)
						defer r.Body.Close()
						f.mu.Lock()
						already := bytes.Equal(f.objects[key], b)
						f.mu.Unlock()
						if already {
							// RFC 9110 permits success for an already applied change although
							// the ETag does not match. Not proof that concurrency is unsafe.
							w.WriteHeader(204)
							return
						}
						r.Body = io.NopCloser(bytes.NewReader(b))
					}
				}
				f.ServeHTTP(w, r)
				if strings.HasPrefix(key, "asset-") && r.Method == "PUT" {
					hadAsset.Store(true)
				}
			})
			server := httptest.NewTLSServer(wrap)
			defer server.Close()
			d := deltaServiceFor(t, server.Client())
			q := deltaQ("webdav")
			q.Endpoint = server.URL + "/bucket/砚记 工作.json"
			if mode == "ignored-condition" {
				f.setFault(false, false, true)
			}
			deltaFixture(t, d.store, 1, "演练正文", false, "")
			if mode == "known-manifest-without-etag" {
				dsk, e := deltaReadDisk(d.store, q.VaultID)
				if e != nil {
					t.Fatal(e)
				}
				m := dsk.data
				m.Generation = 1
				scope, e := deltaScope(dsk, q)
				if e != nil {
					t.Fatal(e)
				}
				if e = d.accept(scope, m); e != nil {
					t.Fatal(e)
				}
				f.mu.Lock()
				f.objects[deltaName] = deltaJSON(m)
				f.mu.Unlock()
			}
			_, e := deltaSend(d, q)
			if identity.Load() < 1 {
				t.Fatal("not requesting canonical representation")
			}
			switch mode {
			case "previously-applied", "visible-late":
				if e != nil || attemptedManifest.Load() != 1 || f.manifest() == nil {
					t.Fatal("compatible server refused", e)
				}
				if mode == "visible-late" && lateReads.Load() != 1 {
					t.Fatal("did not probe delayed visibility")
				}
			case "missing-etag", "ignored-condition", "known-manifest-without-etag":
				if e == nil || !strings.Contains(e.Error(), "只允许读取") || attemptedManifest.Load() != 0 {
					t.Fatal("unsafe write or unhelpful reason", e)
				}
			case "different-bytes":
				if e == nil || !strings.Contains(e.Error(), "附件原件上传后内容校验失败") || attemptedManifest.Load() != 0 {
					t.Fatal("accepted mismatching bytes", e)
				}
			}
		})
	}
}

type serialDeltaBackend struct{ deltaBackend }

func TestInkSync27BoundedObjectThroughput(t *testing.T) {
	type measure struct {
		duration                time.Duration
		peak, writes, noteReads int
	}
	measureUpload := func(t *testing.T, parallel bool) (upload, pull measure) {
		t.Helper()
		f, d, q := newDeltaHTTPS(t, "webdav")
		patch := vaultPatch{Meta: json.RawMessage(`{"vaultId":"vault-01","serial":1,"folders":["演练"]}`)}
		for i := 0; i < 9; i++ {
			id := fmt.Sprintf("test-note-%d", i)
			patch.Notes = append(patch.Notes, deltaJSON(map[string]any{"id": id, "title": id, "folder": "演练", "doc": map[string]any{"type": "doc", "content": []any{}}, "schemaVersion": 2}))
		}
		if e := d.store.writeVault(patch); e != nil {
			t.Fatal(e)
		}
		var active, peak, noteReads atomic.Int64
		c := *d.client
		upstream := c.Transport
		c.Transport = inkTransport(func(r *http.Request) (*http.Response, error) {
			if strings.Contains(r.URL.Path, "/note-") {
				if r.Method == "GET" {
					noteReads.Add(1)
				}
				n := active.Add(1)
				defer active.Add(-1)
				for p := peak.Load(); n > p && !peak.CompareAndSwap(p, n); p = peak.Load() {
				}
				select {
				case <-r.Context().Done():
					return nil, r.Context().Err()
				case <-time.After(42 * time.Millisecond):
				}
			}
			return upstream.RoundTrip(r)
		})
		d.client = &c
		disk, e := deltaReadDisk(d.store, q.VaultID)
		if e != nil {
			t.Fatal(e)
		}
		dsk := disk.data
		dsk.Generation = 1
		obj, e := openDeltaObject(context.Background(), &c, q)
		if e != nil {
			t.Fatal(e)
		}
		if e = obj.ensureWritable(); e != nil {
			t.Fatal(e)
		}
		var remote deltaBackend = obj
		if !parallel {
			remote = serialDeltaBackend{obj}
		}
		f.reset()
		started := time.Now()
		report := &deltaReport{}
		if e = d.stageDelta(context.Background(), disk, dsk, deltaManifest{}, remote, report, false); e != nil {
			t.Fatal(e)
		}
		dur := time.Since(started)
		writes, _ := f.totals()
		if writes != 9 || report.Notes != 9 || report.Assets != 0 {
			t.Fatal("wrong write projection", report, writes)
		}
		if f.manifest() != nil {
			t.Fatal("manifest was published before all object readbacks")
		}
		upload = measure{dur, int(peak.Load()), writes, int(noteReads.Load())}
		if _, e = obj.publish(deltaJSON(dsk), ""); e != nil {
			t.Fatal(e)
		}
		peak.Store(0)
		noteReads.Store(0)
		report = &deltaReport{}
		started = time.Now()
		out, e := deltaMerge(context.Background(), deltaDisk{}, deltaManifest{}, dsk, remote, false, report)
		if e != nil || len(out) != 9 || report.Notes != 9 {
			t.Fatal("cannot pull expected immutable revisions", e, report)
		}
		pull = measure{time.Since(started), int(peak.Load()), 0, int(noteReads.Load())}
		for i, row := range out {
			if row.ID != fmt.Sprintf("test-note-%d", i) {
				t.Fatal("nondeterministic review sequence", row.ID)
			}
		}
		return upload, pull
	}
	seqS, seqR := measureUpload(t, false)
	parS, parR := measureUpload(t, true)
	for _, m := range []measure{parS, parR} {
		if m.peak != deltaObjectWorkers {
			t.Fatal("unexpected concurrency", m)
		}
	}
	if seqS.peak != 1 || seqR.peak != 1 || seqS.noteReads != parS.noteReads || seqR.noteReads != parR.noteReads || seqS.writes != parS.writes {
		t.Fatal("parallelism changed transfer counts")
	}
	t.Logf("9 changes, local HTTPS transport delay 42 ms/request: stage %s → %s; preview %s → %s; peak=%d, identical bytes/object counts", seqS.duration.Truncate(time.Millisecond), parS.duration.Truncate(time.Millisecond), seqR.duration.Truncate(time.Millisecond), parR.duration.Truncate(time.Millisecond), parS.peak)
	if parS.duration >= seqS.duration || parR.duration >= seqR.duration {
		t.Fatal("bounded workers did not improve synthetic throughput")
	}
}

func TestInkSync27StagingErrorPreventsPublish(t *testing.T) {
	f, d, q := newDeltaHTTPS(t, "webdav")
	deltaFixture(t, d.store, 1, "原版", false, "")
	if _, e := deltaSend(d, q); e != nil {
		t.Fatal(e)
	}
	old := f.manifest()
	f.reset()
	deltaFixture(t, d.store, 2, "等待恢复", false, "")
	client := *d.client
	original := client.Transport
	client.Transport = inkTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" && strings.Contains(r.URL.Path, "note-") {
			return mockedInkResponse(200, "wrong body"), nil
		}
		return original.RoundTrip(r)
	})
	d.client = &client
	if _, e := deltaSend(d, q); !errors.Is(e, errDeltaInvalid) {
		t.Fatal("unexpected fault classification", e)
	}
	if !bytes.Equal(old, f.manifest()) {
		t.Fatal("failed staging advanced remote manifest")
	}
	d.client.Transport = original
	if _, e := deltaSend(d, q); e != nil {
		t.Fatal("could not retry staging", e)
	}
}
