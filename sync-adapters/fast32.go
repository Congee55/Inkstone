// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"

	c "inkstone/synccore"
	"io"
	"net/url"
	"strconv"
	"strings"
	"sync"
)

// Read-only proof of exact, previously authenticated contents; never a CAS token.
type bucketStatus32 struct {
	status int
	method string
}

func (e bucketStatus32) Error() string { return fmt.Sprintf("S3 %s failed (%d)", e.method, e.status) }

type Fast32 interface {
	Match32(context.Context, map[string]string) (bool, error)
}

func FastLayout32(b c.Backend) string {
	switch b.(type) {
	case *davSlots:
		return "davslots"
	case *WebDAV:
		return "davflat"
	case *S3:
		return "s3"
	}
	return ""
}
func PriorDAV32(w *WebDAV, layout string) (c.Backend, error) {
	if err := davEndpointCheck(w); err != nil {
		return nil, err
	}
	if layout == "davslots" {
		return &davSlots{w: w}, nil
	}
	if layout == "davflat" {
		return w, nil
	}
	return nil, ErrDAVLayout
}
func SeenTag32(b c.Backend, k, tag string) string {
	if s, ok := b.(*davSlots); ok {
		s.pendingMu.Lock()
		defer s.pendingMu.Unlock()
		return s.observed32[k]
	}
	return strongETag(tag)
}
func (s *davSlots) remember32(k string, n uint64, tag string) {
	if k != "meta/vault.json" && !strings.HasPrefix(k, "devices/") {
		return
	}
	s.pendingMu.Lock()
	defer s.pendingMu.Unlock()
	if s.observed32 == nil {
		s.observed32 = map[string]string{}
	}
	if strongETag(tag) == "" {
		delete(s.observed32, k)
		return
	}
	s.observed32[k] = genName(n) + ":" + tag
}
func equalKeys32(known, seen map[string]string) bool {
	if len(known) != len(seen) || known["meta/vault.json"] == "" {
		return false
	}
	for k, v := range known {
		if v == "" || seen[k] != v {
			return false
		}
	}
	return true
}

// Sorted bucket lists can prove both the entire devices/ interval and vault
// identity in one response. Ignore everything after the marker. Bounded guard
// window; if vendor ordering, tags or pagination cannot prove coverage, full scan.
func (b *S3) Match32(ctx context.Context, known map[string]string) (bool, error) {
	if len(known) > 950 || known["meta/vault.json"] == "" {
		return false, nil
	}
	start := b.prefix + "devices/"
	q := url.Values{"list-type": {"2"}, "prefix": {b.prefix}, "start-after": {start}, "max-keys": {strconv.Itoa(len(known) + 8)}}
	r, err := b.request(ctx, "GET", "", q, nil, nil)
	if err != nil {
		var h bucketStatus32
		if errors.As(err, &h) && (h.status == 400 || h.status == 405 || h.status == 501) {
			return false, nil
		}
		return false, err
	}
	defer r.Body.Close()
	var p struct {
		XMLName xml.Name `xml:"ListBucketResult"`
		Prefix  string   `xml:"Prefix"`
		Start   string   `xml:"StartAfter"`
		More    *bool    `xml:"IsTruncated"`
		Rows    []struct {
			Key  string `xml:"Key"`
			ETag string `xml:"ETag"`
		} `xml:"Contents"`
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
	if err != nil {
		return false, err
	}
	if len(raw) >= 2<<20 || xml.Unmarshal(raw, &p) != nil || p.Prefix != b.prefix || p.Start != start || p.More == nil {
		return false, nil
	}
	seen := map[string]string{}
	prev := start
	for _, x := range p.Rows {
		if x.Key <= prev || !strings.HasPrefix(x.Key, b.prefix) {
			return false, nil
		}
		prev = x.Key
		k := strings.TrimPrefix(x.Key, b.prefix)
		if strings.HasPrefix(k, "devices/") || k == "meta/vault.json" {
			if !validKey(k) || strongETag(x.ETag) == "" {
				return false, nil
			}
			seen[k] = x.ETag
		}
		if k == "meta/vault.json" {
			return equalKeys32(known, seen), nil
		}
		if k > "meta/vault.json" {
			return false, nil
		}
	}
	return false, nil
}

// C29 generation directories have no subtree-ETag semantics. Read the actual
// committed immutable generation's ETag, inspect reservations and enumerate
// actual device IDs. Bounded parallel reads; never infer stability from mtime.
func davProof32(ctx context.Context, w *WebDAV, s *davSlots, known map[string]string) (bool, error) {
	if known["meta/vault.json"] == "" || len(known) > 128 {
		return false, nil
	}
	var mu sync.Mutex
	match := true
	var first error
	tasks := []func() (bool, error){}
	tasks = append(tasks, func() (bool, error) {
		l, e := w.children(ctx, "")
		if e != nil {
			return false, e
		}
		slot := len(l) == 1 && l[0].dir && l[0].key == davSlotRoot
		if s != nil && !slot {
			return false, ErrDAVLayout
		}
		if s == nil {
			for _, v := range l {
				if v.key == davSlotRoot {
					return false, ErrDAVLayout
				}
			}
		}
		return true, nil
	})
	if s != nil {
		tasks = append(tasks, func() (bool, error) {
			d := davKey("devices")
			l, e := w.children(ctx, d)
			if errors.Is(e, c.ErrNotFound) {
				return len(known) == 1, nil
			}
			if e != nil {
				return false, e
			}
			if len(l) != len(known)-1 {
				return false, nil
			}
			for _, x := range l {
				n, ok := strings.CutPrefix(x.key, d+"/k-")
				if !ok || !x.dir || known["devices/"+n] == "" {
					return false, nil
				}
			}
			return true, nil
		})
		for k, expected := range known {
			tasks = append(tasks, func() (bool, error) {
				key := davKey(k)
				tags := map[string]string{}
				l, e := w.children32(ctx, key, tags)
				if errors.Is(e, c.ErrNotFound) {
					return false, nil
				}
				if e != nil {
					return false, e
				}
				n, e := davGenerationRows(l, false)
				if e != nil {
					return false, e
				}
				if n == 0 || s.observe(k, l, n) {
					return false, nil
				}
				g := genName(n)
				tag := propValue32(tags[key+"/"+g])
				return tag != "" && g+":"+tag == expected, nil
			})
		}
	} else {
		for _, dir := range []string{"devices", "meta"} {
			tasks = append(tasks, func() (bool, error) {
				tags := map[string]string{}
				l, e := w.children32(ctx, dir, tags)
				if errors.Is(e, c.ErrNotFound) {
					return dir == "devices" && len(known) == 1, nil
				}
				if e != nil {
					return false, e
				}
				if dir == "meta" {
					return propValue32(tags["meta/vault.json"]) == known["meta/vault.json"] && tags["meta/backup.json"] == "", nil
				}
				if len(l) != len(known)-1 {
					return false, nil
				}
				for _, v := range l {
					expected := known[v.key]
					if v.dir || expected == "" || propValue32(tags[v.key]) != expected {
						return false, nil
					}
				}
				return true, nil
			})
		}
	}
	work := make(chan func() (bool, error), len(tasks))
	for _, t := range tasks {
		work <- t
	}
	close(work)
	var wg sync.WaitGroup
	for range min(4, len(tasks)) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for t := range work {
				v, e := t()
				mu.Lock()
				match = match && v
				if first == nil && e != nil {
					first = e
				}
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	return match && first == nil, first
}
func (w *WebDAV) Match32(ctx context.Context, known map[string]string) (bool, error) {
	return davProof32(ctx, w, nil, known)
}
func (s *davSlots) Match32(ctx context.Context, known map[string]string) (bool, error) {
	return davProof32(ctx, s.w, s, known)
}

// Some servers expose getetag without HTTP's surrounding quotes in XML.
// This read-only hint is compared only to a prior strong HTTP GET response.
// Weak, whitespace, lists, control bytes, wildcard and quoted fragments never qualify.
func propValue32(v string) string {
	if t := strongETag(v); t != "" {
		return t
	}
	if v == "" || v == "*" || strings.HasPrefix(v, "W/") || strings.ContainsAny(v, "/,\x22") {
		return ""
	}
	return strongETag("\x22" + v + "\x22")
}
