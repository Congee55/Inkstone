// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	c "inkstone/synccore"
	"io"
	"strings"
)

const planObject = "meta/migration-resume.json"

type migrationReservation struct {
	Version     int
	Plan, Nonce string
}

func reservation(q Request) ([]byte, error) {
	if len(q.ReviewID) != 64 || len(q.migrationNonce) != 36 || !idRE.MatchString(q.migrationNonce) {
		return nil, c.ErrUnconfirmed
	}
	return json.Marshal(migrationReservation{1, q.ReviewID, q.migrationNonce})
}
func planCheck(q Request) string { return "checks/" + q.migrationNonce + "/" }
func sameBytes(ctx context.Context, b c.Backend, k string, want []byte) (bool, error) {
	rd, _, e := b.Get(ctx, k)
	if e != nil {
		return false, e
	}
	defer rd.Close()
	v, e := io.ReadAll(io.LimitReader(rd, int64(len(want))+1))
	if e != nil {
		return false, e
	}
	return bytes.Equal(v, want), nil
}

// No object or manifest already present is overwritten, including when an upload reply was lost.
func sameOrFresh(ctx context.Context, b c.Backend, k string, data []byte) error {
	same, e := sameBytes(ctx, b, k, data)
	if e == nil {
		if same {
			return nil
		}
		return c.ErrIntegrity
	}
	if !errors.Is(e, c.ErrNotFound) {
		return e
	}
	if e = putFresh(ctx, b, k, data); e != nil {
		same, x := sameBytes(ctx, b, k, data)
		if x == nil && same {
			return nil
		}
		return e
	}
	return nil
}

// An exact local checkpoint grants resumption ONLY for the authenticated marker
// of that earlier plan, or its exact scratch prefix before marker allocation.
// Unexpected target contents remain untouched; the owner can choose another empty root.
func verifyPartial(ctx context.Context, raw c.Backend, q Request, s *c.Snapshot) (bool, error) {
	keys, e := raw.List(ctx, "")
	if e != nil {
		return false, e
	}
	if len(keys) == 0 {
		return false, nil
	}
	if q.migrationNonce == "" {
		return false, errTargetPopulated
	}
	mark, e := reservation(q)
	if e != nil {
		return false, e
	}
	b := raw
	if d := q.Target; d != nil && d.Key != "" {
		b, e = sealed(raw, q.Vault, d.Key)
		if e != nil {
			return false, e
		}
	}
	found := false
	onlyProbes := true
	allow := map[string]bool{planObject: true, "meta/vault.json": true}
	for id := range s.Devices {
		allow["devices/"+id+".json"] = true
	}
	for _, v := range s.Revisions {
		if v.Snapshot != nil {
			allow["objects/"+v.Snapshot.SHA256] = true
		}
		for _, r := range v.Objects {
			allow["objects/"+r.SHA256] = true
		}
	}
	// Optional preview objects are legitimate only if named by a destination
	// body matching a hash in THIS verified source plan. Never accept stray objects.
	var derived map[string]bool
	mayPreview := func(k string) bool {
		if !strings.HasPrefix(k, "objects/") || len(k) != 72 {
			return false
		}
		if derived != nil {
			return derived[k]
		}
		derived = map[string]bool{}
		engine, e := c.New(b, q.Vault, uuid())
		if e != nil {
			return false
		}
		for _, r := range s.Revisions {
			if r.Snapshot == nil || r.Snapshot.Size > 8<<20 {
				continue
			}
			var buf bytes.Buffer
			if engine.WriteVerified(ctx, &buf, *r.Snapshot) != nil {
				continue
			}
			var body Body
			if json.Unmarshal(buf.Bytes(), &body) != nil || !body.matches(r.Kind, q.Vault, r.Item) {
				continue
			}
			if _, e = body.check(ctx, nil); e != nil {
				continue
			}
			for _, f := range body.Files {
				if f.Preview != nil {
					derived["objects/"+f.Preview.SHA256] = true
				}
			}
		}
		return derived[k]
	}
	for _, k := range keys {
		if strings.HasPrefix(k, planCheck(q)+"probes/") {
			continue
		}
		onlyProbes = false
		if !allow[k] && !mayPreview(k) {
			return false, errTargetPopulated
		}
		if k == planObject {
			found = true
		}
	}
	if onlyProbes {
		return true, nil
	}
	if !found {
		return false, errTargetPopulated
	}
	ok, e := sameBytes(ctx, b, planObject, mark)
	if e != nil || !ok {
		return false, errTargetPopulated
	}
	return true, nil
}
