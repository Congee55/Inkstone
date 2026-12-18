package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

type inkReadMeter struct {
	io.ReadCloser
	n      int
	closed bool
}

func (m *inkReadMeter) Read(p []byte) (int, error) {
	n, err := m.ReadCloser.Read(p)
	m.n += n
	return n, err
}
func (m *inkReadMeter) Close() error { m.closed = true; return m.ReadCloser.Close() }

func TestInkSyncCheckOneByte(t *testing.T) {
	snapshot := inkSnapshotA + strings.Repeat(" ", 1<<20)
	for _, tc := range []struct {
		provider string
		status   int
	}{
		{"webdav", 206}, {"webdav", 200}, {"webdav", 400}, {"webdav", 416}, {"s3", 206}, {"s3", 200},
	} {
		t.Run(tc.provider+"-"+strconv.Itoa(tc.status), func(t *testing.T) {
			q := inkSyncRequest{Action: "check", Provider: tc.provider, Endpoint: "https://fixture.test/box/snap.json", Region: "test-1", AccessKey: "fixture", SecretKey: "test"}
			var meter *inkReadMeter
			attempts := 0
			client := &http.Client{Transport: inkTransport(func(req *http.Request) (*http.Response, error) {
				attempts++
				if req.Method != "GET" || req.Header.Get("If-None-Match") != "" {
					t.Fatal("probe attempted write or conditional read")
				}
				if deadline, ok := req.Context().Deadline(); !ok || time.Until(deadline) > 15*time.Second {
					t.Fatal("missing bounded connection timeout")
				}
				if attempts == 1 && req.Header.Get("Range") != "bytes=0-0" || attempts == 2 && req.Header.Get("Range") != "" || attempts > 2 {
					t.Fatal("bad fallback or unbounded retry")
				}
				if tc.provider == "s3" && !strings.Contains(req.Header.Get("Authorization"), "range") {
					t.Fatal("unsigned S3 range")
				}
				if attempts == 1 && tc.status >= 400 {
					return mockedInkResponse(tc.status, ""), nil
				}
				resp := mockedInkResponse(200, snapshot)
				if tc.status == 206 {
					resp = mockedInkResponse(206, snapshot[:1])
					resp.Header.Set("Content-Range", "bytes 0-0/"+strconv.Itoa(len(snapshot)))
				}
				meter = &inkReadMeter{ReadCloser: resp.Body}
				resp.Body = meter
				return resp, nil
			})}
			got, err := runInkRemote(client, q)
			if err != nil || meter == nil || meter.n != 1 || !meter.closed || got.ReadBytes != 1 || got.Snapshot != "" || got.Revision != "" || got.ElapsedMS < 1 {
				t.Fatal("probe read too much or implied full validation", err)
			}
			t.Logf("object %d bytes; client read %d byte; requests %d", len(snapshot), meter.n, attempts)
		})
	}
}

func TestInkSyncProbeRejectsInvalidResponses(t *testing.T) {
	for _, sample := range []struct {
		status             int
		body, contentRange string
	}{
		{200, "", ""}, {200, "<html>", ""}, {206, "{", "bytes 1-1/100"}, {206, "{", "bytes 0-0/99999999"}, {206, "{", "bytes 0-0/0"},
	} {
		resp := mockedInkResponse(sample.status, sample.body)
		resp.Header.Set("Content-Range", sample.contentRange)
		if _, err := checkInkProbe(resp); err == nil {
			t.Fatal("false success", sample.status, sample.contentRange)
		}
	}
}
func TestInkSyncRevalidateStrongETag(t *testing.T) {
	for _, provider := range []string{"webdav", "s3"} {
		t.Run(provider, func(t *testing.T) {
			q := inkSyncRequest{Action: "pull", Provider: provider, Endpoint: "https://fixture.test/bucket/notes.json", Region: "test-1", AccessKey: "test-id", SecretKey: "test-secret", Username: "fixture", Password: "fixture-password"}
			cache := &inkPullCache{}
			defer cache.clear()
			snapshot := inkSnapshotA + strings.Repeat(" ", 1<<20)
			tag := `"strong"`
			reads := 0
			hits := 0
			client := &http.Client{Transport: inkTransport(func(req *http.Request) (*http.Response, error) {
				reads++
				if req.Method != "GET" || req.Header.Get("Range") != "" {
					t.Fatal("pull must read the entire object or revalidate")
				}
				if candidate := req.Header.Get("If-None-Match"); candidate != "" {
					if candidate != tag || reads != 2 {
						t.Fatal("reused an ETag for the wrong scope")
					}
					if provider == "s3" && !strings.Contains(req.Header.Get("Authorization"), "if-none-match") {
						t.Fatal("unsigned S3 condition")
					}
					hits++
					r := mockedInkResponse(304, "")
					r.Header.Set("ETag", tag)
					return r, nil
				}
				r := mockedInkResponse(200, snapshot)
				r.Header.Set("ETag", tag)
				return r, nil
			})}
			first, err := runInkRemoteCached(client, q, cache)
			if err != nil || first.Snapshot != snapshot || first.Cached || first.ReadBytes != len(snapshot) || first.CacheTicket == "" {
				t.Fatal("first read failed", err)
			}
			q.CacheTicket = first.CacheTicket
			second, err := runInkRemoteCached(client, q, cache)
			if err != nil || second.Snapshot != "" || !second.Cached || second.ReadBytes != 0 || hits != 1 || second.CacheTicket != q.CacheTicket {
				t.Fatal("revalidation failed", err)
			}
			t.Logf("first pull %d bytes; 304 pull %d bytes; no duplicate snapshot in host IPC", first.ReadBytes, second.ReadBytes)
			if provider == "webdav" {
				q.Password = "another-password"
			} else {
				q.SessionToken = "another-session"
			}
			fresh, err := runInkRemoteCached(client, q, cache)
			if err != nil || fresh.CacheTicket == "" || fresh.CacheTicket == q.CacheTicket {
				t.Fatal(err)
			}
			q.CacheTicket = fresh.CacheTicket
			q.Endpoint += "alt"
			if _, err = runInkRemoteCached(client, q, cache); err != nil {
				t.Fatal(err)
			}
			cache.clear()
			if _, err = runInkRemoteCached(client, q, cache); err != nil {
				t.Fatal(err)
			}
			if reads != 5 || hits != 1 {
				t.Fatal("unexpected requests or reuse")
			}
		})
	}
}
func TestInkSyncNoInvalidCacheReuse(t *testing.T) {
	for _, tc := range []struct{ tag, control string }{
		{`W/"weak"`, ""}, {`"private"`, "private, no-store"}, {"", ""},
	} {
		cache := &inkPullCache{}
		q := inkSyncRequest{Action: "pull", Provider: "webdav", Endpoint: "https://fixture.test/dav/"}
		reads := 0
		client := &http.Client{Transport: inkTransport(func(req *http.Request) (*http.Response, error) {
			reads++
			if req.Header.Get("If-None-Match") != "" {
				t.Fatal("attempted revalidation without a reusable tag")
			}
			if reads == 2 {
				return mockedInkResponse(304, ""), nil
			}
			resp := mockedInkResponse(200, inkSnapshotA)
			resp.Header.Set("ETag", tc.tag)
			resp.Header.Set("Cache-Control", tc.control)
			return resp, nil
		})}
		if got, err := runInkRemoteCached(client, q, cache); err != nil || got.CacheTicket != "" {
			t.Fatal(err)
		}
		if got, err := runInkRemoteCached(client, q, cache); err == nil || got.Snapshot != "" {
			t.Fatal("accepted unsolicited 304")
		}
		cache.clear()
	}
}

// Test real TLS requests and HTTP conditional/range handling on loopback only.
// Count the actual application response payloads (not TLS/header overhead).
type syncBodyCounter struct {
	http.ResponseWriter
	bytes int
}

func (w *syncBodyCounter) Write(b []byte) (int, error) {
	n, err := w.ResponseWriter.Write(b)
	w.bytes += n
	return n, err
}
func TestInkSyncHTTPSReadCosts(t *testing.T) {
	first := inkSnapshotA + strings.Repeat(" ", 1<<20)
	changed := inkSnapshotB + strings.Repeat(" ", 1<<20)
	costs := make(chan int, 4)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/dav/inkstone.json" {
			t.Errorf("unexpected operation: %s", r.Method)
			w.WriteHeader(405)
			return
		}
		count := &syncBodyCounter{ResponseWriter: w}
		count.Header().Set("Content-Type", "application/json")
		count.Header().Set("ETag", `"first"`)
		body := first
		if r.Header.Get("If-None-Match") != "" && len(costs) == 3 {
			count.Header().Set("ETag", `"second"`)
			body = changed
		}
		http.ServeContent(count, r, "inkstone.json", time.Time{}, strings.NewReader(body))
		costs <- count.bytes
	}))
	defer server.Close()
	client := server.Client()
	cache := &inkPullCache{}
	defer cache.clear()
	q := inkSyncRequest{Provider: "webdav", Action: "check", Endpoint: server.URL + "/dav/"}
	if got, err := runInkRemoteCached(client, q, cache); err != nil || got.ReadBytes != 1 {
		t.Fatal("failed byte probe", err)
	}
	q.Action = "pull"
	a, err := runInkRemoteCached(client, q, cache)
	if err != nil || a.Snapshot != first || a.CacheTicket == "" {
		t.Fatal("first read", err)
	}
	q.CacheTicket = a.CacheTicket
	b, err := runInkRemoteCached(client, q, cache)
	if err != nil || !b.Cached || b.CacheTicket != a.CacheTicket || b.Snapshot != "" {
		t.Fatal("conditional read", err)
	}
	c, err := runInkRemoteCached(client, q, cache)
	if err != nil || c.Cached || c.Snapshot != changed || c.CacheTicket == a.CacheTicket {
		t.Fatal("did not re-read changed object", err)
	}
	for i, want := range []int{1, len(first), 0, len(changed)} {
		select {
		case got := <-costs:
			if got != want {
				t.Fatalf("request %d: expected %d body bytes, got %d", i, want, got)
			}
			t.Logf("TLS request %d: %d body bytes", i+1, got)
		case <-time.After(time.Second):
			t.Fatal("missing HTTP response")
		}
	}
}
