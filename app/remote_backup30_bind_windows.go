//go:build windows

// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"context"
	"encoding/json"
	u "inkstone/syncadapters/client"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Native entitlements are never routed into synchronization, note content,
// source archives, logs, plaintext drafts, UI status or provider requests.
// Keep confirmed replacement distinct from an I/O error. Do not follow a
// newly installed junction/symlink even if its target names the old folder.
func r30NativeFolderIdentity(path string) (string, error) {
	if !filepath.IsAbs(path) || strings.HasPrefix(path, `\`) {
		return "", r30FolderChanged
	}
	fi, e := os.Lstat(path)
	if e != nil {
		return "", e
	}
	if !fi.IsDir() || fi.Mode()&os.ModeSymlink != 0 {
		return "", r30FolderChanged
	}
	resolved, e := filepath.EvalSymlinks(path)
	if e != nil {
		return "", e
	}
	if !strings.EqualFold(filepath.Clean(resolved), filepath.Clean(path)) {
		return "", r30FolderChanged
	}
	// The original Windows volume serial + file ID (not directory timestamps)
	// remains the only positive authorization.
	return restoreFolderIdentity(path)
}

func r30new(root string, resume *winResumeStore, cloud *cloudSession) *r30Grant {
	g := &r30Grant{dir: filepath.Join(root, "independent-backup-grants-v1"), seal: windowsAIKeyCodec(true), unseal: windowsAIKeyCodec(false), folderID: r30NativeFolderIdentity, held: func(local string) bool { resume.mu.Lock(); defer resume.mu.Unlock(); return resume.held(local) }}
	g.identity = func() (string, error) {
		s := syncV2Store.Load()
		if s == nil {
			return "", os.ErrInvalid
		}
		return s.l30identity()
	}
	g.localStamp = func() (string, string, error) {
		s := syncV2Store.Load()
		if s == nil {
			return "", "", os.ErrInvalid
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		if e := s.checkSyncReady(); e != nil {
			return "", "", e
		}
		raw, e := readChecked(filepath.Join(s.root, vaultState), maxStateSize)
		if e != nil {
			return "", "", e
		}
		var m archiveMeta
		if json.Unmarshal(raw, &m) != nil || !cleanNoteID(m.VaultID) {
			return "", "", os.ErrInvalid
		}
		slot := m.LocalNamespace
		if slot == "" {
			slot = m.VaultID
		}
		return slot, vaultHash(raw), nil
	}
	g.run = func(ctx context.Context, req u.Request) u.Reply {
		if r, end := cloud.accept(ctx, &req); end {
			return r
		}
		return u.Run(ctx, filepath.Join(root, "unified-sync"), req)
	}
	return g
}
func r30stopNative(app syncNativeBinder, g *r30Grant) error {
	return app.Bind("inkBackupStopPlan30", func(q u.Request) inkSyncReply {
		if q.Op != "backup-plan30-stop" {
			return inkSyncReply{OK: true, Unified: r30denied()}
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		r, _ := g.handle(ctx, q)
		return inkSyncReply{OK: true, Unified: r}
	})
}
