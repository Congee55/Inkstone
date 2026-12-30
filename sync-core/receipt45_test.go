package synccore

import (
	"bytes"
	"context"
	"errors"
	"io"
	"testing"
)

type lost45 struct {
	*receiptStore38
	markerLoss, markerReads int
	markerWrong, tagWrong   bool
}

func (b *lost45) Put(ctx context.Context, k string, r io.Reader, n int64, t *string) (ObjectInfo, error) {
	meta, err := b.receiptStore38.Put(ctx, k, r, n, t)
	if err == nil && k == b.device && !b.tagWrong {
		return ObjectInfo{}, io.ErrUnexpectedEOF
	}
	return meta, err
}
func (b *lost45) Get(ctx context.Context, k string) (io.ReadCloser, ObjectInfo, error) {
	if k == vaultKey && b.put > 0 {
		b.markerReads++
		if b.markerReads <= b.markerLoss {
			return nil, ObjectInfo{}, io.ErrUnexpectedEOF
		}
		if b.markerWrong {
			return nil, ObjectInfo{}, ErrVaultMismatch
		}
	}
	r, m, e := b.receiptStore38.Get(ctx, k)
	if b.tagWrong && k == b.device && b.put > 0 {
		m.Validator = "\"different\""
	}
	return r, m, e
}
func TestLostReply45(t *testing.T) {
	const vault = "ddef814b-a8a2-488e-acc7-812b12104091"
	const dev = "be88c860-c77b-4eba-84b7-c8fd1ee79c85"
	const item = "fd045040-64f9-4905-a94c-76000e32f001"
	for _, tc := range []struct {
		n        string
		late     int
		bad, tag bool
		ok       bool
	}{{"lost-response-and-delayed-manifest", 4, false, false, true}, {"marker-returns-after-disconnect", 0, false, false, true}, {"different-marker-never-ack", 0, true, false, false}, {"different-etag-never-ack", 0, false, true, false}} {
		t.Run(tc.n, func(t *testing.T) {
			ctx := context.Background()
			b := &lost45{receiptStore38: &receiptStore38{data: map[string][]byte{}, device: deviceKey(dev), loss: tc.late}, markerLoss: 1, markerWrong: tc.bad, tagWrong: tc.tag}
			en, err := New(b, vault, dev)
			if err != nil {
				t.Fatal(err)
			}
			if err = en.Initialize(ctx); err != nil {
				t.Fatal(err)
			}
			p := []byte("fixture")
			rr, _ := MakeRevision(item, "note", nil, &ObjectRef{digest(p), int64(len(p))}, nil, false)
			var snap *Snapshot
			err = en.CommitObserved33(ctx, nil, rr, false, func(context.Context, ObjectRef) (io.ReadCloser, error) { return io.NopCloser(bytes.NewReader(p)), nil }, true, &snap)
			if (err == nil) != tc.ok || (snap != nil) != tc.ok || b.put != 1 {
				t.Fatalf("ok=%v receipt=%v writes=%d err=%v", tc.ok, snap != nil, b.put, err)
			}
			if b.bad && tc.ok {
				t.Fatal("unexpected proof")
			}
			if tc.ok && (len(snap.Heads[item]) != 1 || len(snap.Devices[dev].Revisions) != 1 || snap.Revisions[rr.ID].ID != rr.ID || b.markerReads != 2) {
				t.Fatal("incorrect revision/marker")
			}
		})
	}
}
func TestCanceledReceipt45(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	n := 0
	err := reconcileRead45(ctx, io.ErrUnexpectedEOF, func(context.Context) error { n++; return nil })
	if !errors.Is(err, context.Canceled) || n != 0 {
		t.Fatal(n, err)
	}
}
