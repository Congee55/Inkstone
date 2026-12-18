package main

// WebDAV and S3 share the v2 projection; this is not a second sync format.
// The manifest remains the only mutable publication point. A local receipt
// makes a lost response recoverable without guessing whether the PUT ran.
import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
)

// Make a fresh map: reconciling tombstones or timestamps must not mutate the
// approved local snapshot. Recreating exactly the bytes of a previous attempt
// is required before it can be recognized after an interrupted confirmation.
func projectDelta(disk deltaDisk, prior deltaManifest) (deltaManifest, bool, error) {
	next := disk.data
	next.Notes = maps.Clone(disk.data.Notes)
	if prior.Vault != "" {
		next.Vault = prior.Vault
		for id, prev := range prior.Notes {
			now, ok := next.Notes[id]
			switch {
			case !ok && !prev.Deleted:
				return deltaManifest{}, false, errors.New("本机缺少已同步笔记，且未找到明确删除标记。已阻止传播误删，请恢复后再同步。")
			case !ok || now.same(prev):
				next.Notes[id] = prev
			}
		}
		next.Generation = prior.Generation
		if bytes.Equal(deltaJSON(next), deltaJSON(prior)) {
			return next, false, nil
		}
	}
	next.Generation = prior.Generation + 1
	return next, true, nil
}

// A receipt is not an authorization. It cannot be used to send data, skip
// confirmation, accept a different manifest, or supply account credentials.
// The private profile stores only one opaque digest per local vault/target.
func (d *deltaService) intentPath(scope string) string {
	return filepath.Join(d.dir, "sync-publish-v2-"+scope+".sha256")
}
func deltaIntent(scope string, disk deltaDisk, base deltaManifest, encoded []byte) []byte {
	return []byte(deltaDigest([]string{"inkstone-publish-v2", scope, disk.workspace, disk.stamp, deltaDigest(base), syncSHA256(encoded)}))
}
func (d *deltaService) recordIntent(scope string, disk deltaDisk, base deltaManifest, encoded []byte) error {
	path := d.intentPath(scope)
	value := deltaIntent(scope, disk, base, encoded)
	if saveAtomic(path, value) == nil {
		if got, e := readChecked(path, 64); e == nil && bytes.Equal(got, value) {
			return nil
		}
	}
	return errors.New("无法在本机保存同步回执。未提交清单，请检查磁盘空间和权限后继续同步。")
}
func (d *deltaService) matchesIntent(scope string, disk deltaDisk, base deltaManifest, raw []byte) bool {
	saved, e := readChecked(d.intentPath(scope), 64)
	if e != nil || !bytes.Equal(saved, deltaIntent(scope, disk, base, raw)) {
		return false
	}
	// Even a matching receipt cannot authorize adopting arbitrary input:
	// recompute the exact intended publication from the approved disk state.
	next, changed, e := projectDelta(disk, base)
	return e == nil && changed && bytes.Equal(raw, deltaJSON(next))
}
func (d *deltaService) clearIntent(scope string) {
	p := d.intentPath(scope)
	// Once the base advances, an old digest can never match the new base.
	if guardFile(p, false) == nil {
		_ = os.Remove(p)
	}
}

// Called with s.mu held. A live cache ID can survive an explicit move.
func (disk deltaDisk) activeIn(s *vaultStore) bool {
	return disk.route == disk.data.Vault+"|"+s.cacheID() && disk.workspace == syncSHA256([]byte(disk.route+"|"+s.root))
}

// Resolve a content name under the verified, active vault. Do not hold the
// store mutex for network I/O or accept a renderer-supplied filename.
func (d *deltaService) deltaAssetPath(disk deltaDisk, id string) (string, error) {
	s := d.store
	s.mu.Lock()
	defer s.mu.Unlock()
	if !validAsset.MatchString(id) || !disk.activeIn(s) || s.checkSyncReady() != nil {
		return "", errDeltaBlocked
	}
	path := filepath.Join(s.root, attachmentDir, id)
	if guardFile(path, true) != nil {
		return "", errDeltaBlocked
	}
	return path, nil
}

func (d *deltaService) verifyLocalDeltaAsset(ctx context.Context, disk deltaDisk, id string, size int64) error {
	path, e := d.deltaAssetPath(disk, id)
	if e != nil {
		return e
	}
	if e = verifyDeltaFile(ctx, path, size, id[:64]); e != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("本机附件缺失、长度或 SHA-256 不符：%w", errDeltaBlocked)
	}
	return nil
}

// Authorize *only* staged attachment names which are absent from the exact
// initially read manifest. The transport independently proves a stable short
// prefix, checks the live manifest, and enforces If-Match on that orphan.
// Never repair existing references or do so as a background operation.
func allowDeltaRepair(disk deltaDisk, prior deltaManifest) func(string) bool {
	allowed := make(map[string]bool, len(disk.sizes))
	for id := range disk.sizes {
		allowed[deltaAsset(id)] = true
	}
	for _, entry := range prior.Notes {
		for _, id := range entry.Assets {
			delete(allowed, deltaAsset(id))
		}
	}
	return func(name string) bool { return allowed[name] }
}

// This extra read does not replace If-Match / If-None-Match on the PUT.
// Catch a changed, disappearing or non-strong head before attempting CAS;
// also fence a read-only receipt recovery when no PUT should be issued.
func recheckDeltaHead(obj *deltaObject, raw []byte, version string, missing bool) error {
	syncProgressStage(obj.ctx, "复核远端清单", deltaName)
	b, tag, absent, e := obj.get(deltaName, deltaLimit)
	if e != nil {
		return e
	}
	if absent != missing || !absent && (tag == "" || tag != version || !bytes.Equal(b, raw)) {
		return errDeltaConflict
	}
	return nil
}
