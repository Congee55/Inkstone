package synccore

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"testing"
)

type receiptStore38 struct {
	data                 map[string][]byte
	device               string
	put, gets, loss      int
	bad, denied, changed bool
}

func (s *receiptStore38) Get(_ context.Context, k string) (io.ReadCloser, ObjectInfo, error) {
	b, ok := s.data[k]
	if !ok {
		return nil, ObjectInfo{}, ErrNotFound
	}
	if k == s.device && s.put > 0 {
		s.gets++
		if s.denied {
			return nil, ObjectInfo{}, ErrUnsupported
		}
		if s.gets <= s.loss {
			return nil, ObjectInfo{}, io.ErrUnexpectedEOF
		}
		if s.bad {
			b = []byte("wrong bytes")
		}
	}
	return io.NopCloser(bytes.NewReader(b)), ObjectInfo{Size: int64(len(b)), Validator: "\"" + digest(b) + "\""}, nil
}
func (s *receiptStore38) List(_ context.Context, p string) (keys []string, _ error) {
	for k := range s.data {
		if strings.HasPrefix(k, p) {
			keys = append(keys, k)
		}
	}
	return
}
func (s *receiptStore38) Put(_ context.Context, k string, r io.Reader, n int64, t *string) (ObjectInfo, error) {
	b, e := io.ReadAll(r)
	if e != nil || int64(len(b)) != n {
		panic("fixture")
	}
	if k == s.device {
		s.put++
		if s.changed {
			return ObjectInfo{}, ErrPrecondition
		}
	}
	if old, ok := s.data[k]; ok && (t == nil || *t != "\""+digest(old)+"\"") {
		return ObjectInfo{}, ErrPrecondition
	}
	s.data[k] = b
	return ObjectInfo{Size: n, Validator: "\"" + digest(b) + "\""}, nil
}
func TestWriteReceipt38(t *testing.T) {
	const vault = "ddef814b-a8a2-488e-acc7-812b12104091"
	const dev = "be88c860-c77b-4eba-84b7-c8fd1ee79c85"
	const item = "fd045040-64f9-4905-a94c-76000e32f001"
	ctx := context.Background()
	plain := []byte("fixture")
	for _, c := range []struct {
		name                 string
		loss                 int
		bad, denied, cas, ok bool
		gets                 int
	}{{"plain", 0, false, false, false, true, 1}, {"lost_once", 1, false, false, false, true, 2}, {"lost_twice", 2, false, false, false, true, 3}, {"lost_thrice", 3, false, false, false, true, 4}, {"returned_after_old_cutoff", 4, false, false, false, true, 5}, {"lost_all_receipts", 8, false, false, false, false, 7}, {"corrupt", 0, true, false, false, false, 1}, {"unsupported", 0, false, true, false, false, 1}, {"stale_cas", 0, false, false, true, false, 0}} {
		t.Run(c.name, func(t *testing.T) {
			b := &receiptStore38{data: map[string][]byte{}, device: deviceKey(dev), loss: c.loss, bad: c.bad, denied: c.denied, changed: c.cas}
			en, err := New(b, vault, dev)
			if err != nil {
				t.Fatal(err)
			}
			if err = en.Initialize(ctx); err != nil {
				t.Fatal(err)
			}
			rr, err := MakeRevision(item, "note", nil, &ObjectRef{digest(plain), int64(len(plain))}, nil, false)
			if err != nil {
				t.Fatal(err)
			}
			src := func(context.Context, ObjectRef) (io.ReadCloser, error) {
				return io.NopCloser(bytes.NewReader(plain)), nil
			}
			var obs *Snapshot
			err = en.CommitObserved33(ctx, nil, rr, false, src, true, &obs)
			if c.ok != (err == nil) || b.put != 1 || c.gets != b.gets {
				t.Fatalf("result %v puts=%d reads=%d", err, b.put, b.gets)
			}
			if c.ok {
				if obs == nil || len(obs.Heads[item]) != 1 {
					t.Fatal("missing verified receipt")
				}
			} else {
				var phase *WritePhase38
				if obs != nil || !errors.As(err, &phase) || phase.Phase != "manifest" {
					t.Fatalf("false receipt or wrong stage: %v", err)
				}
			}
		})
	}
}
