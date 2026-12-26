package synccore

import (
	"context"
	"io"
	"sync"
)

type objectMemo35 struct {
	sync.Mutex
	tags map[ObjectRef]string
 staged map[ObjectRef]bool
}

// This narrow proof is deliberately scoped to the lifetime of one Engine
// invocation (= exact authenticated/bound namespace). No persistent plaintext
// or reusable proof from a previous account, generation, bucket, or process.
func (e *Engine) noteVerified35(ref ObjectRef, tag string) {
	m := e.verified35
	if m == nil {
		return
	}
	m.Lock()
	defer m.Unlock()
	delete(m.tags, ref)
	if strong35(tag) && len(m.tags) < 2048 {
		m.tags[ref] = tag
	}
}
func (e *Engine) confirmOriginal35(ctx context.Context, ref ObjectRef) error {
	if m := e.verified35; m != nil {
		m.Lock()
		t := m.tags[ref]
		m.Unlock()
		if t != "" {
			if v, ok := e.backend.(interface {
				Unchanged35(context.Context, string, string) (bool, error)
			}); ok {
				same, err := v.Unchanged35(ctx, objKey(ref), t)
				if err != nil {
					e.noteVerified35(ref, "")
					return err
				}
				if same {
					return nil
				}
				e.noteVerified35(ref, "")
			}
		}
	}
	return e.WriteVerified(ctx, io.Discard, ref)
}
