package synccore

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
)

func emptySnapshot(vault string) *Snapshot {
	return &Snapshot{VaultID: vault, Devices: map[string]Manifest{}, Revisions: map[string]Revision{}, Heads: map[string][]Revision{}}
}
func (e *Engine) Scan(ctx context.Context, previous *Snapshot) (*Snapshot, error) {
	s, _, err := e.scan(ctx, previous)
	return s, err
}
func (e *Engine) scan(ctx context.Context, previous *Snapshot) (*Snapshot, string, error) {
	if err := e.requireVault(ctx); err != nil {
		return nil, "", err
	}
	if previous != nil && previous.VaultID != e.vault {
		return nil, "", ErrVaultMismatch
	}
	// A scan may pin immutable generation names from its own enumeration.
	// No proof escapes this read pass into publication, receipts or another scan.
	if p,ok:=e.backend.(interface{ ScanContext46(context.Context) context.Context });ok { ctx=p.ScanContext46(ctx) }
	var keys []string
	var listed map[string]string
	var err error
	if v, ok := e.backend.(interface {
		DeviceList35(context.Context) ([]string, map[string]string, error)
	}); ok {
		keys, listed, err = v.DeviceList35(ctx)
	} else {
		keys, err = e.backend.List(ctx, "devices/")
	}
	if err != nil {
		return nil, "", err
	}
	if len(keys) > 1000 {
		return nil, "", fmt.Errorf("%w: too many device manifests", ErrIntegrity)
	}
	out := emptySnapshot(e.vault)
	ownToken := ""
	out.StrongTags35 = map[string]string{}
	type fetched struct {
		same bool
		data []byte
		tag  string
		err  error
	}
	var batch [4]fetched
	width := 1
	if p, ok := e.backend.(interface{ ParallelReads32() bool }); ok && p.ParallelReads32() {
		width = 4
	}
	for i, key := range keys {
		id, ok := strings.CutPrefix(key, "devices/")
		if !ok {
			return nil, "", fmt.Errorf("%w: invalid device path", ErrIntegrity)
		}
		id, ok = strings.CutSuffix(id, ".json")
		if !ok || !validUUID(id) {
			return nil, "", fmt.Errorf("%w: invalid device path", ErrIntegrity)
		}
		if _, exists := out.Devices[id]; exists {
			return nil, "", fmt.Errorf("%w: duplicate device", ErrIntegrity)
		}
		if i%width == 0 {
			var wg sync.WaitGroup
			for j := i; j < min(len(keys), i+width); j++ {
				k := keys[j]
				id, ok := strings.CutPrefix(k, "devices/")
				id, ok2 := strings.CutSuffix(id, ".json")
				if !ok || !ok2 || !validUUID(id) {
					batch[j-i] = fetched{err: ErrIntegrity}
					continue
				}
				wg.Add(1)
				go func(slot int) {
					defer wg.Done()
					if previous != nil && listed != nil {
						old, ok := previous.Devices[id]
						tag := previous.StrongTags35[k]
						if ok && old.DeviceID == id && strong35(tag) {
							same := listed[k] == tag
							if listed[k] == "" {
								if v, ok := e.backend.(interface {
									Unchanged35(context.Context, string, string) (bool, error)
								}); ok {
									var er error
									same, er = v.Unchanged35(ctx, k, tag)
									if er != nil {
										batch[slot] = fetched{err: er}
										return
									}
								}
							}
							if same {
								batch[slot] = fetched{same: true, tag: tag}
								return
							}
						}
					}
					raw, tag, err := e.readSmall(ctx, k)
					batch[slot] = fetched{data: raw, tag: tag, err: err}
				}(j - i)
			}
			wg.Wait()
		}
		reuse := batch[i%width].same
		raw, tag, err := batch[i%width].data, batch[i%width].tag, batch[i%width].err
		batch[i%width] = fetched{}
		if errors.Is(err, ErrNotFound) {
			return nil, "", ErrRemoteIncomplete
		}
		if err != nil {
			return nil, "", err
		}
		var dev Manifest
		if reuse {
			dev = previous.Devices[id]
			if v, ok := e.backend.(interface{ Reused35(string, string) }); ok {
				v.Reused35(key, tag)
			}
		} else if err = parseCanonical(raw, &dev); err != nil {
			return nil, "", err
		}
		if dev.Version != Protocol || dev.VaultID != e.vault || dev.DeviceID != id || dev.Seq == 0 || len(dev.Revisions) == 0 || dev.Seq != uint64(len(dev.Revisions)) {
			return nil, "", fmt.Errorf("%w: invalid device manifest", ErrIntegrity)
		}
		if id == e.device {
			ownToken = tag
		}
		if strong35(tag) {
			out.StrongTags35[key] = tag
		}
		out.Devices[id] = dev
		seen := map[string]bool{}
		for _, r := range dev.Revisions {
			if err = validateRev(r); err != nil {
				return nil, "", err
			}
			if seen[r.ID] {
				return nil, "", fmt.Errorf("%w: duplicate local revision", ErrIntegrity)
			}
			seen[r.ID] = true
			out.Revisions[r.ID] = r
			if len(out.Revisions) > maxRevisions {
				return nil, "", fmt.Errorf("%w: history exceeds current implementation limit", ErrUnsupported)
			}
		}
	}
	if previous != nil {
		for id, old := range previous.Devices {
			curr, ok := out.Devices[id]
			if !ok || curr.Seq < old.Seq || len(curr.Revisions) < len(old.Revisions) {
				return nil, "", ErrRemoteReset
			}
			for i, r := range old.Revisions {
				if curr.Revisions[i].ID != r.ID {
					return nil, "", ErrRemoteReset
				}
			}
		}
	}
	if err = graph(out); err != nil {
		return nil, "", err
	}
	return out, ownToken, nil
}
func graph(s *Snapshot) error {
	type info struct {
		kind string
	}
	items := map[string]info{}
	degree := make(map[string]int, len(s.Revisions))
	children := map[string][]string{}
	zero := make([]string, 0, len(s.Revisions))
	for _, r := range s.Revisions {
		t := items[r.Item]
		if t.kind != "" && t.kind != r.Kind {
			return fmt.Errorf("%w: item type changed", ErrIntegrity)
		}
		t.kind = r.Kind
		if len(r.Parents) == 0 {
			zero = append(zero, r.ID)
		}
		items[r.Item] = t
		degree[r.ID] = len(r.Parents)
		for _, p := range r.Parents {
			parent, ok := s.Revisions[p]
			if !ok {
				return fmt.Errorf("%w: revision parent not fetched", ErrRemoteIncomplete)
			}
			if parent.Item != r.Item || parent.Kind != r.Kind {
				return fmt.Errorf("%w: revision parent missing or unrelated", ErrIntegrity)
			}
			children[p] = append(children[p], r.ID)
		}
	}
	seen := 0
	for len(zero) > 0 {
		k := zero[len(zero)-1]
		zero = zero[:len(zero)-1]
		seen++
		for _, x := range children[k] {
			degree[x]--
			if degree[x] == 0 {
				zero = append(zero, x)
			}
		}
	}
	if seen != len(s.Revisions) {
		return fmt.Errorf("%w: cyclic revision history", ErrIntegrity)
	}
	for id, r := range s.Revisions {
		if len(children[id]) == 0 {
			s.Heads[r.Item] = append(s.Heads[r.Item], r)
		}
	}
	for k, h := range s.Heads {
		slices.SortFunc(h, func(a, b Revision) int { return strings.Compare(a.ID, b.ID) })
		s.Heads[k] = h
	}
	return nil
}
func Plan(s *Snapshot, local map[string]LocalItem) []Decision {
	if s == nil {
		return nil
	}
	items := make([]string, 0, len(s.Heads))
	for item := range s.Heads {
		items = append(items, item)
	}
	slices.Sort(items)
	out := make([]Decision, 0, len(items))
	for _, item := range items {
		heads := s.Heads[item]
		if len(heads) == 0 {
			continue
		}
		l := local[item]
		d := Decision{Item: item}
		for _, r := range heads {
			d.HeadIDs = append(d.HeadIDs, r.ID)
		}
		switch {
		case l.PendingDelete:
			d.Action = "pending_delete"
		case len(heads) > 1:
			d.Action = "conflict"
		case l.Base == heads[0].ID:
			d.Action = "unchanged"
		case l.Dirty && l.Base != heads[0].ID:
			d.Action = "local_dirty"
		case heads[0].Deleted:
			d.Action = "trash"
		default:
			d.Action = "apply"
		}
		out = append(out, d)
	}
	return out
}

// From validated per-device checkpoints only, and only after an unchanged remote
// position proof. Never used for Commit's publication-time validation.
func RestoreObserved32(vault string, devs map[string]Manifest) (*Snapshot, error) {
	s := emptySnapshot(vault)
	for id, m := range devs {
		if !validUUID(id) || m.DeviceID != id || m.VaultID != vault || m.Version != Protocol || m.Seq == 0 || m.Seq != uint64(len(m.Revisions)) {
			return nil, ErrIntegrity
		}
		s.Devices[id] = m
		for _, r := range m.Revisions {
			if err := validateRev(r); err != nil {
				return nil, err
			}
			s.Revisions[r.ID] = r
			if len(s.Revisions) > maxRevisions {
				return nil, ErrIntegrity
			}
		}
	}
	return s, graph(s)
}

func strong35(t string) bool {
	if len(t) < 2 || t[0] != '"' || t[len(t)-1] != '"' {
		return false
	}
	for i := 1; i < len(t)-1; i++ {
		if t[i] <= 32 || t[i] == 34 || t[i] == 127 {
			return false
		}
	}
	return true
}
