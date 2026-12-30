package synccore

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"sync"
	"time"
)

// Commit publishes one revision. Immutable objects are verified remotely before
// publishing, so an unrelated note's edit need not wait for a failed original.
// previous is the last trusted metadata snapshot; keep it across app restarts.
// Passing nil is appropriate only for first use / explicit recovery, never as a
// way to accept a rollback or a suddenly empty remote.
func (e *Engine) Commit(ctx context.Context, previous *Snapshot, r Revision, confirmDelete bool, src Source) error {
	return e.CommitExpected32(ctx, previous, r, confirmDelete, src, false)
}
func (e *Engine) CommitExpected32(ctx context.Context, previous *Snapshot, r Revision, confirmDelete bool, src Source, strict bool) error {
	return e.CommitObserved33(ctx, previous, r, confirmDelete, src, strict, nil)
}
func (e *Engine) CommitObserved33(ctx context.Context, previous *Snapshot, r Revision, confirmDelete bool, src Source, strict bool, observed **Snapshot) error {
 return e.CommitGuarded44(ctx,previous,r,confirmDelete,src,strict,observed,nil)
}
// guard fences checked removals against the scan inside this specific publication.
// Device manifests are independent: a later concurrent branch is not discarded.
func (e *Engine) CommitGuarded44(ctx context.Context, previous *Snapshot, r Revision, confirmDelete bool, src Source, strict bool, observed **Snapshot, guard func(*Snapshot)error) (retErr error) {
 phase := "check"
	defer func() {
		if retErr != nil {
			retErr = &WritePhase38{phase, retErr}
		}
	}()
	if e.readOnly {
		return ErrUnconfirmed
	}
	if err := validateRev(r); err != nil {
		return err
	}
	if r.Deleted && !confirmDelete {
		return ErrUnconfirmed
	}
	s, tag, err := e.scan(ctx, previous)
	if err != nil {
		return err
	}
	if observed != nil {
		*observed = nil
	}
	if _, ok := s.Revisions[r.ID]; ok {
		if strict && (len(s.Heads[r.Item]) != 1 || s.Heads[r.Item][0].ID != r.ID) {
			return ErrPrecondition
		}
		if observed != nil {
			*observed = s
		}
		return nil
	}
	if guard != nil { if err=guard(s);err!=nil{return err} }
	current := s.Heads[r.Item]
	if strict {
		if len(r.Parents) != len(current) {
			return ErrPrecondition
		}
		for i, h := range current {
			if r.Parents[i] != h.ID {
				return ErrPrecondition
			}
		}
	}
	if len(r.Parents) == 0 && len(current) > 0 {
		return fmt.Errorf("%w: item already exists", ErrPrecondition)
	}
	for _, p := range r.Parents {
		parent, ok := s.Revisions[p]
		if !ok || parent.Item != r.Item || parent.Kind != r.Kind {
			return fmt.Errorf("%w: invalid base revision", ErrPrecondition)
		}
	}
	if r.Deleted {
		if len(current) != 1 || len(r.Parents) != 1 || r.Parents[0] != current[0].ID || current[0].Deleted {
			return fmt.Errorf("%w: review deletion against current revision", ErrPrecondition)
		}
	}
	if !r.Deleted && changesReferences(r, s.Revisions) {
		if !confirmDelete {
			return ErrUnconfirmed
		}
		if len(current) != len(r.Parents) {
			return fmt.Errorf("%w: review reference changes against current revisions", ErrPrecondition)
		}
		for i, h := range current {
			if h.ID != r.Parents[i] {
				return fmt.Errorf("%w: review reference changes against current revisions", ErrPrecondition)
			}
		}
	}
	if len(s.Revisions) >= maxRevisions {
		return fmt.Errorf("%w: history limit", ErrUnsupported)
	}
	dev, exists := s.Devices[e.device]
	if !exists {
		dev = Manifest{Version: Protocol, VaultID: e.vault, DeviceID: e.device}
	} else if tag == "" {
		return fmt.Errorf("%w: device manifest validator unavailable", ErrUnsupported)
	}
	phase = "body"
	if r.Snapshot != nil {
		if err = e.verifiedUpload(ctx, *r.Snapshot, src); err != nil {
			return err
		}
	}
	phase = "originals"
	if e.BoundedReads32() {
		// Fresh, bound-checked reads before the manifest CAS; do not share arbitrary
		// source readers across workers, or retry writes after unknown outcomes.
		for start := 0; start < len(r.Objects); start += 3 {
			n := min(3, len(r.Objects)-start)
			var errs [3]error
			var wg sync.WaitGroup
			for j := range n {
				wg.Add(1)
				go func() { defer wg.Done(); errs[j] = e.confirmOriginal35(ctx, r.Objects[start+j]) }()
			}
			wg.Wait()
			for j := range n {
				if errors.Is(errs[j], ErrNotFound) {
					errs[j] = e.verifiedUpload(ctx, r.Objects[start+j], src)
				}
				if errs[j] != nil {
					return errs[j]
				}
			}
		}
	} else {
		for _, o := range r.Objects {
			if err = e.verifiedUpload(ctx, o, src); err != nil {
				return err
			}
		}
	}
	dev.Seq++
	dev.Revisions = append(dev.Revisions, r)
	data, err := json.Marshal(dev)
	if err != nil {
		return err
	}
	if len(data) > maxMetadata {
		return fmt.Errorf("%w: manifest exceeds safe limit", ErrUnsupported)
	}
	phase = "check"
	if err = e.requireVault(ctx); err != nil {
		return err
	} // An old-target retirement arriving during a long upload must win before publication.
	phase = "manifest"
	written36, putErr := e.backend.Put(ctx, deviceKey(e.device), bytes.NewReader(data), int64(len(data)), &tag)
	back, verifiedTag35, getErr := e.readSmall(ctx, deviceKey(e.device))
	if getErr != nil && ReadLost38(getErr) && ctx.Err() == nil && (putErr == nil || ReadLost38(putErr)) {
		// Do not retransmit CAS. At most three fresh GETs in one bounded window; require identical bytes
		// and a freshly verified non-retired vault before returning success.
		rx, done := context.WithTimeout(ctx, 4*time.Second)
		for i,delay:=range []time.Duration{0,180*time.Millisecond,480*time.Millisecond} {
   if i>0 { select {case <-rx.Done():; case <-time.After(delay):} }
   if rx.Err()!=nil {break}
   back,verifiedTag35,getErr=e.readSmall(rx,deviceKey(e.device))
   if getErr==nil || !ReadLost38(getErr) { break }
  }; done()
	}
	if getErr == nil && bytes.Equal(back, data) {
		phase = "confirm"
		// There is no multi-key transaction between the global identity record and
		// a device's own manifest. If retirement overlaps its in-flight PUT, report
		// the old location as retired instead of acknowledging the editor's edit as
		// delivered to the new primary. The old revision is kept for recovery.
		if err = e.requireVault(ctx); err != nil {
			return err
		}
		if observed != nil {
			// The new revision has only validated, already observed parents. A concurrent
			// other device remains discoverable at the next scan; this is not a claim of
			// global serialization. Never stamp a post-read enumeration token on it.
			delete(s.StrongTags35, deviceKey(e.device))
			if strong35(verifiedTag35) && (!strong35(written36.Validator) || written36.Validator==verifiedTag35) {
				s.StrongTags35[deviceKey(e.device)] = verifiedTag35
			}
			s.Devices[e.device] = dev
			s.Revisions[r.ID] = r
			parents := map[string]bool{}
			for _, p := range r.Parents {
				parents[p] = true
			}
			hh := []Revision{r}
			for _, h := range current {
				if !parents[h.ID] {
					hh = append(hh, h)
				}
			}
			sort.Slice(hh, func(i, j int) bool { return hh[i].ID < hh[j].ID })
			s.Heads[r.Item] = hh
			*observed = s
		}
		return nil
	}
	if putErr != nil {
		return errors.Join(putErr, getErr)
	}
	if getErr != nil {
		return getErr
	}
	return fmt.Errorf("%w: manifest publication not verified", ErrPrecondition)
}

// A fetched body must retain references to originals still pending locally.
// Reject deleting an existing reference without explicit, current approval.
func changesReferences(r Revision, all map[string]Revision) bool {
	have := map[ObjectRef]bool{}
	for _, obj := range r.Objects {
		have[obj] = true
	}
	for _, parentID := range r.Parents {
		p := all[parentID]
		if p.Deleted {
			return true
		}
		for _, obj := range p.Objects {
			if !have[obj] {
				return true
			}
		}
	}
	return false
}
