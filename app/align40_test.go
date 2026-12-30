package main

import (
	"bytes"
	"testing"
)

func TestNarrowAlignment40(t *testing.T) {
	for _, c := range []struct {
		kind, key string
		value     any
		good      bool
	}{
		{"paragraph", "proseAlign", "justify", true}, {"heading", "proseAlign", "left", true},
		{"tableCell", "cellVAlign", "middle", true}, {"tableHeader", "cellVAlign", "bottom", true},
		{"paragraph", "proseAlign", nil, true}, {"tableCell", "cellVAlign", "center", false},
		{"image", "proseAlign", "right", false}, {"paragraph", "cellVAlign", "top", false},
		{"tableCell", "cellVAlign", map[string]any{"payload": "x"}, false}, {"heading", "proseAlign", "url(test)", false},
	} {
		node := map[string]any{"type": c.kind, "attrs": map[string]any{c.key: c.value}}
		n := deltaBody{ID: "e84949d8-2655-4cad-9a64-02417182f242", Schema: 2, Title: "fixture", Tags: []string{}, Doc: map[string]any{"type": "doc", "content": []any{node}}}
		b, _, err := deltaContent(n)
		if (err == nil) != c.good {
			t.Fatalf("%s/%s accepted=%v: %v", c.kind, c.key, err == nil, err)
		}
		if c.good && !bytes.Contains(b, []byte(c.key)) {
			t.Fatalf("lost %s", c.key)
		}
		if (archiveCheckTree(n.Doc, 0, map[string]int64{}) == nil) != c.good {
			t.Fatalf("archive %s/%s", c.kind, c.key)
		}
	}
}
