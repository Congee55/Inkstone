package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"slices"
	"strings"
)

var errAutoHeadMissing = errors.New("自动同步缺少已确认的远端版本凭证。请先手动拉取并确认，或预览并完成一次手动上传，再启用自动同步。")

type autoHeadReceipt struct{ Manifest, Version string }

func (d *deltaService) headPath(key string) string {
	return filepath.Join(d.dir, "sync-confirmed-head-v1-"+key+".json")
}
func (d *deltaService) headProof(key string, m deltaManifest) (autoHeadReceipt, bool) {
	b, e := readChecked(d.headPath(key), 512)
	var h autoHeadReceipt
	ok := e == nil && json.Unmarshal(b, &h) == nil && h.Manifest == syncSHA256(deltaJSON(m)) && deltaHash(h.Version)
	return h, ok
}
func (d *deltaService) hasAcceptedHead(key string, m deltaManifest) bool {
	_, ok := d.headProof(key, m)
	return ok
}
func (d *deltaService) checkAcceptedHead(key string, m deltaManifest, version string) error {
	h, ok := d.headProof(key, m)
	if !ok {
		return errAutoHeadMissing
	}
	if version == "" || h.Version != syncSHA256([]byte(version)) {
		return errDeltaConflict
	}
	return nil
}
func (d *deltaService) acceptHead(key string, m deltaManifest, version string) error {
	if version != "" {
		// Write the durable tagged proof before updating the ordinary merge base.
		// A crash between writes yields mismatching hashes, never a silent rebase.
		b := deltaJSON(autoHeadReceipt{syncSHA256(deltaJSON(m)), syncSHA256([]byte(version))})
		if e := saveAtomic(d.headPath(key), b); e != nil {
			return errors.New("无法保存远端版本凭证，请手动拉取核对。")
		}
		got, e := readChecked(d.headPath(key), 512)
		if e != nil || !bytes.Equal(b, got) {
			return errors.New("无法验证远端版本凭证，请手动拉取核对。")
		}
	}
	return d.accept(key, m)
}
func automaticDeletes(now, base deltaManifest) error {
	for id, n := range now.Notes {
		if n.Deleted && !base.Notes[id].Deleted {
			return errSyncScheduleDeletes
		}
	}
	for id, old := range base.Notes {
		if old.Deleted {
			continue
		}
		n, ok := now.Notes[id]
		if !ok || n.Deleted {
			return errSyncScheduleDeletes
		}
		// Attachments in each immutable entry are sorted; removal needs review
		// even if another note still references the original.
		for _, a := range old.Assets {
			if _, ok := slices.BinarySearch(n.Assets, a); !ok {
				return errSyncScheduleDeletes
			}
		}
	}
	have := map[string]bool{}
	for _, f := range now.Folders {
		have[f] = true
	}
	for _, f := range base.Folders {
		if !have[f] {
			return errSyncScheduleDeletes
		}
	}
	return nil
}

// Empty-folder housekeeping alone is not a saved note edit. Carry only new
// folder paths needed by changed live notes, preserving confirmed ordering.
func autoNoteFolders(d deltaDisk, base deltaManifest) []string {
	needed := map[string]bool{}
	for id, n := range d.data.Notes {
		if n.Deleted || n.same(base.Notes[id]) {
			continue
		}
		var h struct {
			Folder string `json:"folder"`
		}
		if json.Unmarshal(d.raw[n.Hash], &h) != nil {
			continue
		}
		path := h.Folder
		for path != "" {
			needed[path] = true
			i := strings.LastIndex(path, "/")
			if i < 0 {
				break
			}
			path = path[:i]
		}
	}
	result := slices.Clone(base.Folders)
	existing := map[string]bool{}
	for _, f := range result {
		existing[f] = true
	}
	for _, f := range d.data.Folders {
		if needed[f] && !existing[f] {
			result = append(result, f)
			existing[f] = true
		}
	}
	return result
}

// Resuming a paused policy is a read-only check. Never clear the warning
// simply because someone edited the timer or re-clicked its enable button.
func (d *deltaService) reviewAutoHead(ctx context.Context, q inkSyncRequest, disk deltaDisk, key string, m deltaManifest) error {
	var r deltaBackend
	var e error
	switch q.Provider {
	case "git":
		r, e = openDeltaGit(d.dir, disk.data.Vault, "", "")
	case "github":
		r, e = openDeltaHub(ctx, d.client, q)
	case "webdav", "s3":
		r, e = openDeltaObject(ctx, d.client, q)
	default:
		return errSyncScheduleBase
	}
	if e != nil {
		return e
	}
	b, v, missing, e := r.get(deltaName, deltaLimit)
	if e != nil {
		return e
	}
	if missing || !bytes.Equal(b, deltaJSON(m)) {
		return errDeltaConflict
	}
	return d.checkAcceptedHead(key, m, v)
}
