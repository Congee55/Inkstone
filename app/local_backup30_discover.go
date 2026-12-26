package main

import (
	"bytes"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// An explicitly picked old backup can be recovered without knowing (or
// recreating) its old device ID, backup policy, directory preference or ledger.
// The grant and preview receipts are in memory only; no access to an account
// or to a credential service is needed.
type l30ColdStore struct {
	StoreID string   `json:"storeId"`
	Name    string   `json:"name"`
	VaultID string   `json:"vaultId"`
	Scope   string   `json:"scope"`
	Rows    []l30Row `json:"rows"`
	pool    l30Pool
	marker  os.FileInfo
}
type l30ColdDiscovery struct {
	Stores  []l30ColdStore `json:"stores"`
	Skipped int            `json:"skipped"`
}

// Only inspect a selected folder itself or its conventional direct children.
// Never recursively crawl an entire disk. Do not follow links/junctions.
func l30ColdScan(dir string, visit func(os.DirEntry) error) error {
	if e := guardDir(dir); e != nil {
		return e
	}
	expected, e := os.Lstat(dir)
	if e != nil {
		return e
	}
	d, e := os.Open(dir)
	if e != nil {
		return e
	}
	defer d.Close()
	actual, e := d.Stat()
	if e != nil || !os.SameFile(expected, actual) {
		return errDiskConflict
	}
	n := 0
	for {
		entries, e := d.ReadDir(128)
		if e != nil && !errors.Is(e, io.EOF) {
			return e
		}
		for _, item := range entries {
			n++
			if n > 20000 {
				return errors.New("所选目录项目过多，请选择具体的一套备份子目录")
			}
			if er := visit(item); er != nil {
				return er
			}
		}
		if errors.Is(e, io.EOF) {
			return nil
		}
	}
}
func l30ColdPool(path string) (l30ColdStore, error) {
	var out l30ColdStore
	if e := guardDir(path); e != nil {
		return out, e
	}
	marker := filepath.Join(path, "BACKUP-STORE")
	// Windows os.Lstat is lazy about obtaining identity. Capture a real
	// opened-file handle's identity before and after reading the marker,
	// rather than comparing two path-derived metadata objects after a swap.
	first, beforeStamp, e := l30stamp(marker)
	if e != nil {
		return out, e
	}
	raw, e := readChecked(marker, 400)
	if e != nil {
		return out, e
	}
	words := strings.Split(string(raw), "\n")
	if len(words) != 4 || words[0] != l30Kind || words[3] != "" ||
		!cleanNoteID(words[1]) || !cleanNoteID(words[2]) {
		return out, errors.New("该目录不是可识别的砚记本机增量备份")
	}
	out.VaultID, out.Scope = words[1], words[2]
	out.pool = l30Pool{path, filepath.Join(path, "backup_objects"), filepath.Join(path, "snapshots")}
	for _, d := range []string{out.pool.objs, out.pool.snaps} {
		if e := guardDir(d); e != nil {
			return out, e
		}
	}
	last, afterStamp, e := l30stamp(marker)
	if e != nil {
		return out, e
	}
	if !os.SameFile(first, last) || beforeStamp != afterStamp || first.Size() != int64(len(raw)) || last.Size() != first.Size() || !first.ModTime().Equal(last.ModTime()) {
		return out, errDiskConflict
	}
	out.marker = last
	out.Name = filepath.Base(path)
	out.StoreID = archiveHash([]byte(path + "\x00" + string(raw)))
	out.Rows = []l30Row{}
	return out, nil
}

// Reconfirm the exact granted store before opening any object; a volume
// change/replaced marker invalidates the selection even if its path is reused.
// Manifest and all objects are independently re-hashed for both preview and
// restore. An immutable read does not need write access to the old disk.
func (s *vaultStore) l30ColdValidate(c l30ColdStore) error {
	s.mu.Lock()
	e := archiveSafeFolder(s, c.pool.root)
	s.mu.Unlock()
	if e != nil {
		return e
	}
	probe, e := l30ColdPool(c.pool.root)
	if e != nil {
		return e
	}
	if probe.StoreID != c.StoreID || !os.SameFile(probe.marker, c.marker) {
		return errors.New("备份目录已更换，请重新选择并预览")
	}
	marker, e := readChecked(filepath.Join(c.pool.root, "BACKUP-STORE"), 400)
	if e != nil {
		return e
	}
	if !bytes.Equal(marker, []byte(l30Kind+"\n"+c.VaultID+"\n"+c.Scope+"\n")) {
		return errBadIdentity
	}
	return nil
}
func (s *vaultStore) l30ColdDiscover(selected string) (l30ColdDiscovery, error) {
	out := l30ColdDiscovery{Stores: []l30ColdStore{}}
	if e := guardDir(selected); e != nil {
		return out, e
	}
	// The selected folder itself might have been renamed during migration.
	// Child discovery is conventional-name-only and never recurses further.
	examined := 0
	add := func(path string) error {
		examined++
		if examined > 128 {
			return errors.New("独立备份目录过多，请选择需要恢复的子目录")
		}
		c, e := l30ColdPool(path)
		if e == nil {
			e = s.l30ColdValidate(c)
		}
		if e != nil {
			out.Skipped++
			return nil
		}
		e = l30ColdScan(c.pool.snaps, func(f os.DirEntry) error {
			id := strings.TrimSuffix(f.Name(), ".json")
			if f.Name() != id+".json" || !l30ID.MatchString(id) {
				return nil
			}
			if len(c.Rows) >= 1000 {
				return errors.New("恢复点过多，请检查原备份磁盘")
			}
			m, e := c.pool.manifest(id, c.VaultID, c.Scope)
			if e != nil {
				out.Skipped++
				return nil
			}
			c.Rows = append(c.Rows, m.row(id))
			return nil
		})
		if e != nil {
			return e
		}
		if len(c.Rows) == 0 {
			out.Skipped++
			return nil
		}
		sort.Slice(c.Rows, func(i, j int) bool { return c.Rows[i].ID > c.Rows[j].ID })
		out.Stores = append(out.Stores, c)
		return nil
	}
	if _, e := os.Lstat(filepath.Join(selected, "BACKUP-STORE")); !os.IsNotExist(e) {
		if e := add(selected); e != nil {
			return out, e
		}
	} else {
		if e := l30ColdScan(selected, func(f os.DirEntry) error {
			if !strings.HasPrefix(f.Name(), "Inkstone-Local-v1-") {
				return nil
			}
			return add(filepath.Join(selected, f.Name()))
		}); e != nil {
			return out, e
		}
	}
	sort.Slice(out.Stores, func(i, j int) bool {
		if out.Stores[i].Rows[0].At == out.Stores[j].Rows[0].At {
			return out.Stores[i].StoreID < out.Stores[j].StoreID
		}
		return out.Stores[i].Rows[0].At > out.Stores[j].Rows[0].At
	})
	return out, nil
}

type l30ColdGrant struct {
	discovery                  l30ColdDiscovery
	previewStore, previewPoint string
}

func (g *l30ColdGrant) store(storeID, point string, restore bool) (l30ColdStore, error) {
	// Consume any previous proof even on a failed/cancelled next attempt.
	// A stale confirmation cannot grant writes for a different store or point.
	priorStore, priorPoint := g.previewStore, g.previewPoint
	g.previewStore, g.previewPoint = "", ""
	if !l30Hex.MatchString(storeID) || !l30ID.MatchString(point) {
		return l30ColdStore{}, errors.New("请先选择旧备份目录和恢复点")
	}
	if restore && (priorStore != storeID || priorPoint != point) {
		return l30ColdStore{}, errors.New("请先完整预览该恢复点")
	}
	for _, c := range g.discovery.Stores {
		if c.StoreID == storeID {
			for _, row := range c.Rows {
				if row.ID == point {
					return c, nil
				}
			}
		}
	}
	return l30ColdStore{}, errors.New("恢复点不属于已选择的旧备份目录，请重新选择")
}
func (s *vaultStore) l30ColdRecover(c l30ColdStore, id, dest string) (archiveReceipt, error) {
	if e := s.l30ColdValidate(c); e != nil {
		return archiveReceipt{}, e
	}
	r, e := s.l30recoverPool(c.pool, c.VaultID, c.Scope, id, dest)
	if e == nil {
		r.StoreID = c.StoreID
	}
	return r, e
}
func (g *l30ColdGrant) previewed(r archiveReceipt) {
	// Only call this on completion of the native verifier, not on status
	// request or a renderer-maintained boolean.
	if l30Hex.MatchString(r.StoreID) && l30ID.MatchString(r.SnapshotID) {
		g.previewStore, g.previewPoint = r.StoreID, r.SnapshotID
	}
}
