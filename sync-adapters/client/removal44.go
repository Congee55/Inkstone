// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"context"
	"errors"
	c "inkstone/synccore"
	"io"
)

var errReview44 = errors.New("removal requires a fresh item review")

// No purge. Even an explicit empty-folder confirmation is bound to the entire
// reviewed head set: the parent of the folder alone cannot fence arriving notes.
// Auto-removal additionally proves the recovery body and any dropped originals.
func removalGuard44(ctx context.Context, e *c.Engine, q Request, r c.Revision) (func(*c.Snapshot) error, error) {
	mode := q.ReviewMode44
	if mode == "" {
		if q.ReviewHeads44 != "" {
			return nil, errReview44
		}
		return nil, nil
	}
	if !q.Confirm || q.ReadOnly || q.Vault == "" || q.BackupID != "" || q.ReviewID != "" || q.Target != nil || q.Rollback != nil || len(r.Parents) != 1 {
		return nil, errReview44
	}
	if mode != "folder" && mode != "refs" && mode != "trash" {
		return nil, errReview44
	}
	if (mode == "folder") != (r.Kind == "folder") || (mode != "refs") != r.Deleted || mode == "folder" && !hash30.MatchString(q.ReviewHeads44) {
		return nil, errReview44
	}
	return func(s *c.Snapshot) error {
		hs := s.Heads[r.Item]
		if len(hs) != 1 || hs[0].ID != r.Parents[0] || hs[0].Deleted || hs[0].Kind != r.Kind || hs[0].Snapshot == nil {
			return errReview44
		}
		if mode == "folder" && headHash30(s) != q.ReviewHeads44 {
			return errReview44
		}
		kept := map[c.ObjectRef]bool{}
		for _, o := range r.Objects {
			kept[o] = true
		}
		checks := []c.ObjectRef{*hs[0].Snapshot}
		size := int64(0)
		for _, o := range hs[0].Objects {
			if !kept[o] {
				size += o.Size
				checks = append(checks, o)
			}
		}
		// Large or incomplete recovery material still needs an explicit decision.
		if size > 8<<20 || len(checks) > 9 || checks[0].Size > 8<<20 {
			return errReview44
		}
		for _, ref := range checks {
			if err := e.WriteVerified(ctx, io.Discard, ref); err != nil {
				if errors.Is(err, c.ErrNotFound) || errors.Is(err, c.ErrIntegrity) {
					return errReview44
				}
				return err
			}
		}
		return nil
	}, nil
}
