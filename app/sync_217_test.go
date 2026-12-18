package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"testing"
)

func TestDelta217CodeHeightIsNarrowAndCopyOnly(t *testing.T) {
	for _, row := range []struct {
		kind   string
		value  any
		accept bool
	}{
		{"codeBlock", float64(0), true}, {"codeBlock", float64(1), true}, {"codeBlock", float64(19), true}, {"codeBlock", float64(35), true},
		{"codeBlock", float64(-1), false}, {"codeBlock", float64(36), false}, {"codeBlock", 2.5, false},
		{"codeBlock", "19", false}, {"codeBlock", true, false}, {"codeBlock", nil, false}, {"paragraph", float64(0), false},
	} {
		n := deltaBody{ID: "alpha", Schema: 2, Doc: map[string]any{"type": "doc", "content": []any{map[string]any{
			"type": row.kind, "attrs": map[string]any{"maxRows": row.value, "blockId": "b-code"}}}}}
		before := deltaJSON(n)
		got, _, err := deltaContent(n)
		if (err == nil) != row.accept {
			t.Fatalf("%s %v: %v", row.kind, row.value, err)
		}
		if !bytes.Equal(before, deltaJSON(n)) {
			t.Fatal("changed local document")
		}
		if row.accept {
			exact, _, err := deltaDocument(n, nil, false)
			if err != nil || !bytes.Equal(exact, before) {
				t.Fatal("wire validation changed supplied bytes")
			}
			omitted := !bytes.Contains(got, []byte(`"maxRows"`))
			if omitted != (row.value == float64(0)) {
				t.Fatal("lost explicit height or leaked default")
			}
		}
	}
	n := deltaBody{ID: "alpha", Schema: 2, Doc: map[string]any{"type": "doc", "content": []any{map[string]any{"type": "codeBlock", "attrs": map[string]any{"maxRows": float64(9), "privateFS": "fixture-only"}}}}}
	if _, _, e := deltaContent(n); e == nil {
		t.Fatal("unrelated unknown key allowed")
	}
}

func notebook217(v string, serial int) json.RawMessage {
	return deltaJSON(map[string]any{"vaultId": v, "serial": serial, "folders": []string{"测试"}, "current": "local"})
}

func savedCode217(id string, size int) json.RawMessage {
	n := deltaNote{deltaBody: deltaBody{ID: id, Title: "示例 · 代码", Folder: "测试", Schema: 2, Tags: []string{}, Doc: map[string]any{"type": "doc", "content": []any{map[string]any{
		"type": "codeBlock", "attrs": map[string]any{"blockId": "b-" + id, "maxRows": size, "wrap": true},
		"content": []any{map[string]any{"type": "text", "text": "第一行\n保留高度与编辑\n最后一行"}}}}},
	}, Created: 1, Updated: 1, Revision: 1}
	return deltaJSON(n)
}

func TestDelta217RoundTripOverLoopback(t *testing.T) {
	for _, provider := range []string{"s3", "r2", "webdav"} {
		t.Run(provider, func(t *testing.T) {
			f, a, q := newDeltaHTTPS(t, provider)
			ctx := context.Background()
			if e := a.store.writeVault(vaultPatch{Meta: notebook217(q.VaultID, 1), Notes: []json.RawMessage{savedCode217("local", 0), savedCode217("height-19", 19)}}); e != nil {
				t.Fatal(e)
			}
			if _, e := deltaSend(a, q); e != nil {
				t.Fatal(e)
			}
			defaultOnDisk, e := a.store.readNote("local")
			if e != nil || !bytes.Contains(defaultOnDisk, []byte(`"maxRows":0`)) {
				t.Fatal("projection rewrote stored default", e)
			}
			m, e := decodeDelta(f.manifest())
			if e != nil {
				t.Fatal(e)
			}
			f.mu.Lock()
			def := bytes.Clone(f.objects[deltaFile(m.Notes["local"].Hash)])
			explicit := bytes.Clone(f.objects[deltaFile(m.Notes["height-19"].Hash)])
			f.mu.Unlock()
			if bytes.Contains(def, []byte("maxRows")) || !bytes.Contains(explicit, []byte(`"maxRows":19`)) {
				t.Fatal("incorrect wire format")
			}
			b := deltaServiceFor(t, a.client)
			if e = b.store.writeVault(vaultPatch{Meta: notebook217("vault-02", 1), Notes: []json.RawMessage{savedCode217("separate", 0)}}); e != nil {
				t.Fatal(e)
			}
			q.VaultID = "vault-02"
			q.Action = "delta-pull"
			preview, e := b.run(ctx, q)
			if e != nil || len(preview.Delta.Rows) != 2 {
				t.Fatal("preview", e)
			}
			if e != nil {
				t.Fatal(e)
			}
			q.DeltaTicket = preview.Delta.Ticket
			q.Action = "delta-ready"
			if _, e = b.run(ctx, q); e != nil {
				t.Fatal("ready", e)
			}
			applied := []json.RawMessage{}
			for _, row := range preview.Delta.Rows {
				applied = append(applied, deltaJSON(row.Note))
			}
			if e = b.store.writeVault(vaultPatch{Meta: notebook217(q.VaultID, 2), Notes: applied}); e != nil {
				t.Fatal(e)
			}
			q.Action = "delta-ack"
			if _, e = b.run(ctx, q); e != nil {
				t.Fatal("ack", e)
			}
			got, e := b.store.readNote("height-19")
			if e != nil || !bytes.Contains(got, []byte(`"maxRows":19`)) {
				t.Fatal("height lost on receiving disk", e)
			}
			q.Action = "delta-pull"
			q.DeltaTicket = ""
			again, e := b.run(ctx, q)
			if e != nil || len(again.Delta.Rows) != 0 {
				t.Fatal("not idempotent", e)
			}
			// Replace remote body with good-integrity bytes containing a corrupted
			// bounded field; preview must not apply or silently discard it.
			bad := bytes.ReplaceAll(explicit, []byte(`"maxRows":19`), []byte(`"maxRows":999`))
			entry := m.Notes["height-19"]
			entry.Hash = syncSHA256(bad)
			m.Notes["height-19"] = entry
			f.mu.Lock()
			f.objects[deltaName], f.objects[deltaFile(entry.Hash)] = deltaJSON(m), bad
			f.mu.Unlock()
			// A third, previously unaffiliated member has no stale receipt;
			// the negative case must reach content validation, not just CAS.
			c := deltaServiceFor(t, a.client)
			q.VaultID = "vault-03"
			if e = c.store.writeVault(vaultPatch{Meta: notebook217(q.VaultID, 1), Notes: []json.RawMessage{savedCode217("third", 0)}}); e != nil {
				t.Fatal(e)
			}
			_, e = c.run(ctx, q)
			if !errors.Is(e, errDeltaInvalid) {
				t.Fatal("invalid archived height was not blocked", e)
			}
			still, e := b.store.readNote("height-19")
			if e != nil || !bytes.Equal(got, still) {
				t.Fatal("failed pull changed disk", e)
			}
		})
	}
}
