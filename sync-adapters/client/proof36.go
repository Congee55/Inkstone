// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"context"
	c "inkstone/synccore"
)

// Parent DAG membership authorizes only an exact immutable reference, not an
// arbitrary grouping of those parts into a different file. For one-part files,
// the whole-file SHA is independently known. Multipart still verifies its full
// concatenation, in order. The engine additionally verifies all originals
// before the actual manifest CAS (including originals admitted here).
type proofs36 struct{ parents map[c.ObjectRef]bool }

func parentProofs36(q Request, s *c.Snapshot) proofs36 {
	proof := proofs36{parents: map[c.ObjectRef]bool{}}
	if s == nil || s.VaultID != q.Vault {
		return proof
	}
	for _, p := range q.Parents {
		v, ok := s.Revisions[p]
		if !ok || v.Item != q.Item || v.Kind != q.Kind || v.Deleted {
			continue
		}
		for _, r := range v.Objects {
			proof.parents[r] = true
		}
	}
	return proof
}
func (p proofs36) whole(ctx context.Context, e *c.Engine, id string, parts []c.ObjectRef) bool {
	if len(parts) != 1 || len(id) < 64 || parts[0].SHA256 != id[:64] || e == nil {
		return false
	}
	return p.parents[parts[0]] || e.StagedHere36(parts[0])
}
