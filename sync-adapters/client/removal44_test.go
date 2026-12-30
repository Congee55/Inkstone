package client

import (
	"bytes"
	"context"
	"errors"
	c "inkstone/synccore"
	"io"
	"testing"
)

type recovery44 struct {
	b    []byte
	err  error
	gets int
}

func (x *recovery44) Get(context.Context, string) (io.ReadCloser, c.ObjectInfo, error) {
	x.gets++
	if x.err != nil {
		return nil, c.ObjectInfo{}, x.err
	}
	return io.NopCloser(bytes.NewReader(x.b)), c.ObjectInfo{Size: int64(len(x.b))}, nil
}
func (x *recovery44) List(context.Context, string) ([]string, error) {
	panic("review must not perform a blind list")
}
func (x *recovery44) Put(context.Context, string, io.Reader, int64, *string) (c.ObjectInfo, error) {
	panic("review must not publish or purge")
}

func TestRemoval44Recovery(t *testing.T) {
	ctx := context.Background()
	blob := []byte("one historical object")
	store := &recovery44{b: blob}
	v, dev, k := uuid(), uuid(), uuid()
	en, err := c.New(store, v, dev)
	if err != nil {
		t.Fatal(err)
	}
	ref := c.ObjectRef{SHA256: sum(blob), Size: int64(len(blob))}
	base := c.Revision{ID: sum([]byte("parent")), Item: k, Kind: "folder", Snapshot: &ref}
	s := &c.Snapshot{VaultID: v, Heads: map[string][]c.Revision{k: {base}}}
	del := c.Revision{Item: k, Kind: "folder", Deleted: true, Parents: []string{base.ID}}
	q := Request{Vault: v, Confirm: true, ReviewMode44: "folder", ReviewHeads44: headHash30(s)}
	f, err := removalGuard44(ctx, en, q, del)
	if err != nil {
		t.Fatal(err)
	}
	if err = f(s); err != nil || store.gets != 1 {
		t.Fatal("correct receipt rejected", err)
	}
	store.b = []byte("damaged original")
	if !errors.Is(f(s), errReview44) {
		t.Fatal("accepted corrupt recovery body")
	}
	store.b = blob
	store.err = c.ErrNotFound
	if !errors.Is(f(s), errReview44) {
		t.Fatal("accepted missing recovery body")
	}
	store.err = nil
	s.Heads[uuid()] = []c.Revision{{ID: sum([]byte("child"))}}
	n := store.gets
	if !errors.Is(f(s), errReview44) || store.gets != n {
		t.Fatal("accepted changed folder basis")
	}
	for _, bad := range []Request{{Confirm: true, ReviewMode44: "refs", Vault: v}, {Confirm: true, ReviewMode44: "folder", Vault: v, ReviewHeads44: "broken"}, {Confirm: false, ReviewMode44: "folder", Vault: v}, {Confirm: true, ReviewMode44: "folder", Vault: v, ReviewHeads44: q.ReviewHeads44, ReadOnly: true}, {Confirm: true, ReviewMode44: "folder", Vault: v, ReviewHeads44: q.ReviewHeads44, BackupID: "immutable"}} {
		if _, e := removalGuard44(ctx, en, bad, del); !errors.Is(e, errReview44) {
			t.Fatal("ineligible review scope")
		}
	}
	note := base
	note.Kind = "note"
	note.Objects = []c.ObjectRef{{SHA256: ref.SHA256, Size: 9 << 20}}
	s.Heads[k] = []c.Revision{note}
	q.ReviewMode44 = "refs"
	q.ReviewHeads44 = ""
	del.Deleted = false
	del.Kind = "note"
	f, err = removalGuard44(ctx, en, q, del)
	if err != nil || !errors.Is(f(s), errReview44) {
		t.Fatal("large removal must go to manual review", err)
	}
}
