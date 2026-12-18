package main

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

// A real TLS read failing during the first, pre-PUT GET (not the later
// readback): 0.2.7 converted unexpected EOF into a permanent integrity error.
// Simulate an interrupted prior upload that already stored the right bytes.
// A retry must verify those bytes and publish without another attachment PUT.
func TestInkSync28AttachmentPreflightEOF(t *testing.T) {
	raw := []byte("same-content-asset")
	key := deltaAsset(syncSHA256(raw) + ".txt")
	q := deltaQ("webdav")
	f := &deltaTLS{t: t, q: q, objects: map[string][]byte{key: bytes.Clone(raw)}}
	var gets, puts atomic.Int64
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/"+key) {
			if r.Method == "GET" && gets.Add(1) == 1 {
				w.Header().Set("Content-Length", fmt.Sprint(len(raw)))
				w.Header().Set("ETag", `"opaque-preflight"`)
				w.WriteHeader(200)
				_, _ = w.Write(raw[:len(raw)/2])
				w.(http.Flusher).Flush()
				panic(http.ErrAbortHandler)
			}
			if r.Method == "PUT" {
				puts.Add(1)
			}
		}
		f.ServeHTTP(w, r)
	}))
	defer server.Close()
	q.Endpoint = server.URL + "/bucket/砚记 工作.json"
	d := deltaServiceFor(t, server.Client())
	deltaFixture(t, d.store, 1, "演练", false, "")
	out, err := deltaSend(d, q)
	t.Logf("TLS preflight GETs=%d, asset PUTs=%d, manifest committed=%v, err=%v", gets.Load(), puts.Load(), f.manifest() != nil, err)
	if err != nil || gets.Load() < 2 || puts.Load() != 0 || out.Delta.Assets != 0 || f.manifest() == nil {
		t.Fatalf("truncated preflight should retry the GET and reuse verified bytes: %v", err)
	}
}
