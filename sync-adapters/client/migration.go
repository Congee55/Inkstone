// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"context"
	"encoding/json"
	"errors"
	c "inkstone/synccore"
	"io"
	"net/url"
	"path"
	"path/filepath"
	"strings"
)

var errBackupRequired = errors.New("separate backup at same source revision required")
var errTargetPopulated = errors.New("migration target is not empty or independent")

type MigrationReview struct {
	ID, Backup, Stage      string
	Items, Versions, Parts int
	OriginalBytes          int64
}

func migrationBase(s *c.Snapshot) string {
	b, _ := json.Marshal(struct {
		V string
		D map[string]c.Manifest
	}{s.VaultID, s.Devices})
	return sum(b)
}
func migrationID(scope, base string, d Request) string {
	b, _ := json.Marshal([]string{"inkstone/migration/v1", scope, base, d.Provider, d.Endpoint, d.Region, d.Prefix, strings.ToLower(d.Key)})
	return sum(b)
}
func independentTarget(q, d Request) bool {
	if q.Provider == "folder" && d.Provider == "folder" {
		a, e := filepath.EvalSymlinks(q.Endpoint)
		if e != nil {
			return false
		}
		b, e := filepath.EvalSymlinks(d.Endpoint)
		if e != nil {
			return false
		}
		below := func(p, x string) bool {
			r, e := filepath.Rel(p, x)
			return e == nil && r != ".." && !strings.HasPrefix(r, ".."+string(filepath.Separator))
		}
		return !below(a, b) && !below(b, a)
	}
	aq, ea := url.Parse(q.Endpoint)
	bd, eb := url.Parse(d.Endpoint)
	if ea == nil && eb == nil && aq.Host != "" && strings.EqualFold(aq.Host, bd.Host) && strings.EqualFold(aq.Scheme, bd.Scheme) {
		p1, p2 := aq.Path, bd.Path
		if q.Provider == "s3" {
			p1 = path.Join(p1, q.Prefix)
		}
		if d.Provider == "s3" {
			p2 = path.Join(p2, d.Prefix)
		}
		p1 = strings.TrimRight(path.Clean("/"+p1), "/") + "/"
		p2 = strings.TrimRight(path.Clean("/"+p2), "/") + "/"
		return !strings.HasPrefix(p1, p2) && !strings.HasPrefix(p2, p1)
	}
	return q.Provider != d.Provider || q.Endpoint != d.Endpoint || q.Provider == "googledrive" && q.Prefix != d.Prefix
}
func verifyEveryObject(ctx context.Context, en *c.Engine, snap *c.Snapshot) error {
	seen := map[c.ObjectRef]bool{}
	verify := func(r c.ObjectRef) error {
		if seen[r] {
			return nil
		}
		if err := en.WriteVerified(ctx, io.Discard, r); err != nil {
			return err
		}
		seen[r] = true
		return nil
	}
	for _, v := range snap.Revisions {
		if v.Snapshot != nil {
			if err := verify(*v.Snapshot); err != nil {
				return err
			}
		}
		for _, r := range v.Objects {
			if err := verify(r); err != nil {
				return err
			}
		}
	}
	return nil
}
func verifyRollbackForSwitch(ctx context.Context, root string, q Request, st checkpoint, base string) error {
	if q.Rollback == nil || q.Rollback.Target != nil || q.Rollback.Rollback != nil {
		return errBackupRequired
	}
	rb, e := resolveArchive(*q.Rollback, st.RollbackID)
	if e != nil {
		return errBackupRequired
	}
	rb.ReadOnly = true
	if st.RollbackTag == "" || migrationID("standby", base, rb) != st.RollbackTag {
		return errBackupRequired
	}
	b, close, e := open(ctx, root, rb)
	if e != nil {
		return e
	}
	defer close()
	if rb.Key != "" {
		b, e = sealed(b, q.Vault, rb.Key)
		if e != nil {
			return e
		}
	}
	if e = verifyReadOnlyArchive(ctx, b); e != nil {
		return e
	}
	en, e := c.New(b, q.Vault, uuid())
	if e != nil {
		return e
	}
	snap, e := en.ReadOnlyView().Scan(ctx, nil)
	if e != nil {
		return e
	}
	if migrationBase(snap) != base {
		return c.ErrPrecondition
	}
	return verifyEveryObject(ctx, en, snap)
}
func migrationStep(ctx context.Context, root, checkpointPath, scope string, q Request, st checkpoint, engine *c.Engine, s *c.Snapshot) (r Reply, err error) {
	if !st.Writable || q.ReadOnly || !q.Confirm || q.Target == nil || q.Target.Target != nil || q.Target.ReadOnly || q.ResumeHandle != "" || q.Key != "" && q.Target.Key == "" {
		return r, c.ErrUnconfirmed
	}
	dest := *q.Target
	if !independentTarget(q, dest) {
		return r, errTargetPopulated
	}
	abase := migrationBase(s)
	if !snapshotName.MatchString(st.RollbackID) || st.BackupBase != abase {
		return r, errBackupRequired
	}
	review := &MigrationReview{ID: migrationID(scope, abase, dest), Backup: st.RollbackID, Items: len(s.Heads), Versions: len(s.Revisions), Stage: "reviewed"}
	parts := map[c.ObjectRef]bool{}
	for _, rev := range s.Revisions {
		for _, part := range rev.Objects {
			if !parts[part] {
				parts[part] = true
				review.OriginalBytes += part.Size
			}
		}
	}
	review.Parts = len(parts)
	if q.Op != "migration-review" && q.ReviewID != review.ID {
		return r, c.ErrPrecondition
	}
	q.ReviewID = review.ID
	if st.StartedMigration == review.ID {
		q.migrationNonce = st.MigrationNonce
	}
	partial := false
	probe := dest
	probe.ReadOnly = true
	verify := func(full bool) error {
		b, close, e := open(ctx, root, probe)
		if e != nil {
			return e
		}
		defer close()
		if !full {
			var checkErr error
			partial, checkErr = verifyPartial(ctx, b, q, s)
			return checkErr
		}
		if dest.Key != "" {
			b, e = sealed(b, q.Vault, dest.Key)
			if e != nil {
				return e
			}
		}
		rc, _, e := b.Get(ctx, "meta/backup.json")
		if e == nil {
			rc.Close()
			return c.ErrUnsupported
		}
		if !errors.Is(e, c.ErrNotFound) {
			return e
		}
		en, e := c.New(b, q.Vault, uuid())
		if e != nil {
			return e
		}
		snap, e := en.Scan(ctx, s)
		if e != nil {
			return e
		}
		if migrationBase(snap) != abase {
			return c.ErrPrecondition
		}
		return verifyEveryObject(ctx, en, snap)
	}
	switch q.Op {
	case "migration-review":
		if st.PreparedMigration == review.ID {
			if err = verify(true); err == nil {
				review.Stage = "copied"
			}
		} else {
			err = verify(false)
			if err == nil && partial {
				review.Stage = "resumable"
			}
		}
	case "migration-copy":
		if st.PreparedMigration == review.ID {
			err = verify(true)
		} else {
			if err = verify(false); err != nil {
				return r, err
			}
			if q.migrationNonce == "" {
				q.migrationNonce = uuid()
				st.StartedMigration = review.ID
				st.MigrationNonce = q.migrationNonce
				if err = write(checkpointPath, st); err != nil {
					return r, err
				}
			}
			if err = copyGeneration(ctx, root, q, engine, s); err != nil {
				return r, err
			}
			again, e := engine.Scan(ctx, s)
			if e != nil {
				return r, e
			}
			if migrationBase(again) != abase {
				review.Stage = "stale-copy"
				r.Migration = review
				return r, nil
			}
			st.PreparedMigration = review.ID
			st.Devices = s.Devices
			err = write(checkpointPath, st)
		}
		review.Stage = "copied"
	case "migration-switch":
		if err = verifyRollbackForSwitch(ctx, root, q, st, abase); err != nil {
			return r, err
		}
		if st.PreparedMigration != review.ID {
			return r, c.ErrUnconfirmed
		}
		if err = verify(true); err != nil {
			return r, err
		}
		again, e := engine.ReadOnlyView().Scan(ctx, s)
		if e != nil {
			return r, e
		}
		if migrationBase(again) != abase {
			return r, c.ErrPrecondition
		}
		if err = engine.Retire(ctx, review.ID); err != nil {
			return r, err
		}
		last, e := engine.ReadOnlyView().Scan(ctx, s)
		if e != nil || migrationBase(last) != abase {
			review.Stage = "late-source"
			r.Migration = review
			return r, nil
		}
		review.Stage = "switched"
	default:
		return r, c.ErrUnsupported
	}
	if err != nil {
		return r, err
	}
	r.Migration = review
	return r, nil
}
