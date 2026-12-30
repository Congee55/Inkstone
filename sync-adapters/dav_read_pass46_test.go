package syncadapters

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

// A listing pins the exact immutable generation only for its own backend and
// current scan. A receipt read after that scan must see the *new* generation.
func TestImmutableDAVReadPass46(t *testing.T) {
	key := "devices/886c1c0f-56d7-452b-b9bb-31f46bfb1ad2.json"
	dir := "/lab/" + davKey(key) + "/"
	var latest, props atomic.Int32
	latest.Store(1)
	var pending atomic.Bool
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" && strings.HasPrefix(r.URL.Path, dir+"g-") {
			fmt.Fprint(w, strings.TrimPrefix(r.URL.Path, dir))
			return
		}
		if r.Method != "PROPFIND" {
			http.NotFound(w, r)
			return
		}
		parent := r.URL.Path
		w.WriteHeader(207)
		fmt.Fprint(w, "<D:multistatus xmlns:D=\"DAV:\">")
		row := func(k string, d bool) {
			typ := ""
			if d {
				typ = "<D:collection/>"
			}
			fmt.Fprintf(w, "<D:response><D:href>%s</D:href><D:propstat><D:prop><D:resourcetype>%s</D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>", k, typ)
		}
		row(parent, true)
		if parent == dir {
			props.Add(1)
			for n := 1; n <= int(latest.Load()); n++ {
				row(dir+genName(uint64(n)), false)
				row(dir+"r-"+genName(uint64(n))[2:]+"/", true)
			}
			if pending.Load() {
				row(dir+"r-"+genName(uint64(latest.Load() + 1))[2:]+"/", true)
			}
		} else {
			row(dir, true)
		}
		fmt.Fprint(w, "</D:multistatus>")
	}))
	defer server.Close()
	w, e := NewWebDAV(server.URL+"/lab/", "qa", "test-only")
	if e != nil {
		t.Fatal(e)
	}
	w.client = server.Client()
	s := &davSlots{w: w}
	ctx := context.Background()
	read := func(sc context.Context, store *davSlots, want string) {
		r, _, e := store.Get(sc, key)
		if e != nil {
			t.Fatal(e)
		}
		defer r.Close()
		v, e := io.ReadAll(r)
		if e != nil || string(v) != want {
			t.Fatalf("read: %q, %v", v, e)
		}
	}
	pass := ScanContext46(ctx, s)
	keys, e := s.List(pass, "devices/")
	if e != nil || len(keys) != 1 || keys[0] != key {
		t.Fatal(keys, e)
	}
	latest.Store(2)
	read(pass, s, genName(1))
	if props.Load() != 1 {
		t.Fatal("redundant listing")
	}
	read(ctx, s, genName(2))
	read(pass, &davSlots{w: w}, genName(2))
	if props.Load() != 3 {
		t.Fatal("cross-scope cache")
	}
	pending.Store(true)
	pass = ScanContext46(ctx, s)
	_, e = s.List(pass, "devices/")
	if e != nil {
		t.Fatal(e)
	}
	read(pass, s, genName(2))
	if props.Load() != 5 {
		t.Fatal("reservation bypass")
	}
}
