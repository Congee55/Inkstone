// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	c "inkstone/synccore"
	"sort"
	"time"
)

// A small rev-only journal in the same atomic local checkpoint as its commit.
// No titles, body text or credentials in this journal; a crash before the
// optional CAS leaves it eligible for a later authorized maintenance pass.
func stageIndex35(st *checkpoint, q Request, rev string) {
	if q.Body != nil && q.Body.isFolder() || q.Kind == "folder" {
		return
	}
	if st.PendingIndex35 == nil {
		st.PendingIndex35 = map[string]string{}
	}
	if len(st.PendingIndex35) >= 10000 {
		if _, ok := st.PendingIndex35[q.Item]; !ok {
			return
		}
	} // optional preview can fall back to the DAG
	st.PendingIndex35[q.Item] = rev
}
func flushIndex35(ctx context.Context, b c.Backend, eng *c.Engine, s *c.Snapshot, st *checkpoint) error {
	if len(st.PendingIndex35) == 0 {
		return nil
	}
	ctx, stop := context.WithTimeout(ctx, 1400*time.Millisecond)
	defer stop()
	p, tag, e := fetchIndex32(ctx, b, s.VaultID, st.Device)
	if errors.Is(e, c.ErrNotFound) {
		p = indexPage32{1, s.VaultID, st.Device, map[string]IndexRow32{}}
	} else if e != nil {
		return e
	} else if tag == "" {
		return c.ErrUnsupported
	}
	keys := make([]string, 0, len(st.PendingIndex35))
	for k := range st.PendingIndex35 {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var used []string
	changed := false
	for _, key := range keys[:min(8, len(keys))] {
		rev := st.PendingIndex35[key]
		hh := s.Heads[key]
		// No delayed row may announce a new head or a fork as settled.
		if len(hh) != 1 || hh[0].ID != rev || hh[0].Kind != "note" {
			used = append(used, key)
			continue
		}
		r := hh[0]
		if r.Deleted {
			if _, ok := p.Rows[key]; ok {
				delete(p.Rows, key)
				changed = true
			}
		} else if old := p.Rows[key]; old.Rev != rev {
			if r.Snapshot == nil || r.Snapshot.Size > 8<<20 {
				return c.ErrIntegrity
			}
			var buf bytes.Buffer
			if e = eng.WriteVerified(ctx, &buf, *r.Snapshot); e != nil {
				return e
			}
			var v Body
			var n struct{ ID, Title, Folder string }
			if json.Unmarshal(buf.Bytes(), &v) != nil || json.Unmarshal(v.Note, &n) != nil {
				return c.ErrIntegrity
			}
			x := IndexRow32{key, rev, n.ID, n.Title, n.Folder}
			if safeIndex32(x) {
				p.Rows[key] = x
				changed = true
			}
		}
		used = append(used, key)
	}
	if changed {
		data, e := json.Marshal(p)
		if e != nil || len(data) > indexCap32 {
			return c.ErrUnsupported
		}
		if _, e = b.Put(ctx, indexKey32(st.Device), bytes.NewReader(data), int64(len(data)), &tag); e != nil {
			return e
		}
	}
	for _, k := range used {
		delete(st.PendingIndex35, k)
	}
	return nil
}
