package main

// This is an independent, local-only store: remote credentials, application
// caches, other vaults and transport settings are never inputs to this backup.
import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

var l30Gate sync.Mutex
var l30Hex = regexp.MustCompile("^[a-f0-9]{64}$")
var l30ID = regexp.MustCompile("^[0-9]{13}-[a-f0-9]{64}$")

const l30Kind = "inkstone-local-incremental-v1"

type l30Manifest struct {
	Kind    string         `json:"kind"`
	Vault   string         `json:"vault"`
	Scope   string         `json:"scope"`
	At      int64          `json:"createdAt"`
	Hash    string         `json:"vaultHash"`
	History bool           `json:"history"`
	Entries []archiveEntry `json:"entries"`
}
type l30Row struct {
	ID     string `json:"id"`
	At     int64  `json:"createdAt"`
	Notes  int    `json:"notes"`
	Assets int    `json:"assets"`
	Bytes  int64  `json:"bytes"`
}
type l30Pool struct{ root, objs, snaps string }

func l30pool(p archivePolicy, scope string, makeNew bool) (a l30Pool, err error) {
	if !cleanNoteID(p.VaultID) || !cleanNoteID(scope) {
		return a, errBadIdentity
	}
	if err = guardDir(p.Dir); err != nil {
		return
	}
	a.root = filepath.Join(p.Dir, "Inkstone-Local-v1-"+p.VaultID+"-"+scope)
	a.objs = filepath.Join(a.root, "backup_objects")
	a.snaps = filepath.Join(a.root, "snapshots")
	path := filepath.Join(a.root, "BACKUP-STORE")
	marker := []byte(l30Kind + "\n" + p.VaultID + "\n" + scope + "\n")
	if makeNew {
		if err = os.Mkdir(a.root, 0700); err == nil {
			if err = saveAtomic(path, marker); err != nil {
				return
			}
		} else if !os.IsExist(err) {
			return
		}
	}
	if err = guardDir(a.root); err != nil {
		return
	}
	data, e := readChecked(path, 400)
	if e != nil {
		return a, e
	}
	if !bytes.Equal(data, marker) {
		return a, errBadIdentity
	}
	for _, dir := range []string{a.objs, a.snaps} {
		if makeNew {
			if e = os.Mkdir(dir, 0700); e != nil && !os.IsExist(e) {
				return a, e
			}
		}
		if err = guardDir(dir); err != nil {
			return
		}
	}
	return
}
func (a l30Pool) lease() (func(), error) {
	path := filepath.Join(a.root, "BACKUP-STORE")
	if e := guardFile(path, false); e != nil {
		return nil, e
	}
	f, e := os.OpenFile(path, os.O_RDWR, 0)
	if e != nil {
		return nil, e
	}
	if e = leaseMarker(f); e != nil {
		f.Close()
		return nil, errors.New("已有备份任务正在使用此目录")
	}
	return func() { f.Close() }, nil
}
func (m l30Manifest) row(id string) (r l30Row) {
	r.ID = id
	r.At = m.At
	for _, v := range m.Entries {
		r.Bytes += v.Bytes
		if strings.HasPrefix(v.Path, "notes/") {
			r.Notes++
		}
		if strings.HasPrefix(v.Path, "attachments/") {
			r.Assets++
		}
	}
	return
}
func (a l30Pool) manifest(id, vault, scope string) (m l30Manifest, err error) {
	if !l30ID.MatchString(id) {
		return m, errors.New("快照编号无效")
	}
	b, err := readChecked(filepath.Join(a.snaps, id+".json"), backupManifestMax)
	if err != nil {
		return
	}
	if archiveHash(b) != id[14:] || json.Unmarshal(b, &m) != nil || m.Vault != vault || m.Scope != scope || m.Kind != l30Kind || fmt.Sprintf("%013d", m.At) != id[:13] || !l30Hex.MatchString(m.Hash) || len(m.Entries) < 2 || len(m.Entries) >= backupMaxEntries {
		return m, errors.New("本机快照清单校验失败")
	}
	seen := map[string]bool{}
	var total int64
	for _, v := range m.Entries {
		lim := archiveLimit(v.Path)
		if v.Path == "manifest.json" || seen[v.Path] || lim < 0 || v.Bytes < 0 || v.Bytes > lim || !l30Hex.MatchString(v.SHA256) {
			return m, errors.New("快照项目无效")
		}
		seen[v.Path] = true
		total += v.Bytes
		if total > backupBytes {
			return m, errors.New("快照容量超限")
		}
	}
	if !seen["meta.json"] {
		return m, errBadIdentity
	}
	return
}
func (a l30Pool) list(vault, scope string) (r []l30Row, err error) {
	d, e := os.ReadDir(a.snaps)
	if e != nil {
		return nil, e
	}
	r = []l30Row{}
	for _, f := range d {
		id := strings.TrimSuffix(f.Name(), ".json")
		if f.Name() != id+".json" || !l30ID.MatchString(id) {
			continue
		}
		m, e := a.manifest(id, vault, scope)
		if e != nil {
			return nil, e
		}
		r = append(r, m.row(id))
	}
	sort.Slice(r, func(i, j int) bool { return r[i].ID > r[j].ID })
	return
}
func (s *vaultStore) l30location(p archivePolicy) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := archiveSafeFolder(s, p.Dir); e != nil {
		return "", e
	}
	return s.cacheID(), nil
}
func l30verifyFile(path string, v archiveEntry) error {
	if e := guardFile(path, false); e != nil {
		return e
	}
	f, e := openVaultSharedRead(path)
	if e != nil {
		return e
	}
	defer f.Close()
	h := sha256.New()
	n, e := io.Copy(h, io.LimitReader(f, v.Bytes+1))
	if e != nil {
		return e
	}
	if n != v.Bytes || hex.EncodeToString(h.Sum(nil)) != v.SHA256 {
		return errors.New("备份对象完整性校验失败")
	}
	return nil
}

type l30Proof struct {
	hash   string
	info   os.FileInfo
	change int64
}

var l30known = map[string]l30Proof{} // serialized by l30Gate
func l30verifyCached(path string, v archiveEntry) error {
	info, stamp, e := l30stamp(path)
	if e != nil {
		return e
	}
	if old, ok := l30known[path]; ok && old.hash == v.SHA256 && stamp != 0 && old.change == stamp && info.Size() == v.Bytes && os.SameFile(old.info, info) {
		return nil
	}
	if e = l30verifyFile(path, v); e != nil {
		return e
	}
	after, t, e := l30stamp(path)
	if e != nil || stamp != t || !os.SameFile(info, after) {
		return errDiskConflict
	}
	if len(l30known) > 50000 {
		clear(l30known)
	}
	l30known[path] = l30Proof{v.SHA256, after, t}
	return nil
}
func (a l30Pool) put(v archiveEntry, get func() (io.ReadCloser, error)) error {
	path := filepath.Join(a.objs, v.SHA256)
	if e := guardFile(path, true); e != nil {
		return e
	}
	if _, e := os.Lstat(path); e == nil {
		return l30verifyCached(path, v)
	} else if !os.IsNotExist(e) {
		return e
	}
	in, e := get()
	if e != nil {
		return e
	}
	defer in.Close()
	tmp, e := os.CreateTemp(a.objs, ".writing-")
	if e != nil {
		return e
	}
	name := tmp.Name()
	defer os.Remove(name)
	defer tmp.Close()
	h := sha256.New()
	n, e := io.Copy(io.MultiWriter(tmp, h), io.LimitReader(in, v.Bytes+1))
	if e != nil {
		return e
	}
	if n != v.Bytes || hex.EncodeToString(h.Sum(nil)) != v.SHA256 {
		return errors.New("本机原件不完整，未生成恢复点")
	}
	if e = tmp.Sync(); e != nil {
		return e
	}
	if e = tmp.Close(); e != nil {
		return e
	}
	if e = l30publish(name, path); e != nil {
		return e
	}
	return l30verifyCached(path, v)
}
func (a l30Pool) writeManifest(m l30Manifest) (id string, err error) {
	b, e := json.Marshal(m)
	if e != nil || len(b) > int(backupManifestMax) {
		return "", errors.New("快照清单过大")
	}
	id = fmt.Sprintf("%013d-%s", m.At, archiveHash(b))
	f, e := os.CreateTemp(a.snaps, ".pending-")
	if e != nil {
		return "", e
	}
	name := f.Name()
	defer os.Remove(name)
	defer f.Close()
	if _, e = f.Write(b); e == nil {
		e = f.Sync()
	}
	if e != nil {
		return "", e
	}
	if e = f.Close(); e != nil {
		return "", e
	}
	if e = l30verifyFile(name, archiveEntry{"manifest.json", int64(len(b)), archiveHash(b)}); e != nil {
		return "", e
	}
	return id, l30publish(name, filepath.Join(a.snaps, id+".json"))
}
func l30logicalMeta(m archiveMeta) string {
	m.Serial = 0
	m.Current = ""
	m.Tabs = nil
	m.Closed = nil
	m.Recent = nil
	m.Sidebar = false
	m.Settings = nil
	b, _ := json.Marshal(m)
	return archiveHash(b)
}

// Capture canonical notes and their references under a short vault lease. Do
// not hold the editor mutex while transferring originals. Immutable hashed
// source objects are verified when copied; a missing required original is fatal.
func (s *vaultStore) l30capture(a l30Pool, p archivePolicy) (m l30Manifest, root string, disk map[string]string, metaHash string, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rel, err := s.writer()
	if err != nil {
		return
	}
	defer rel()
	ids, err := s.snapshotIDs()
	if err != nil {
		return
	}
	if len(ids) == 0 || len(ids) >= backupMaxEntries {
		err = errors.New("没有可校验的笔记或项目过多")
		return
	}
	raw, err := readChecked(filepath.Join(s.root, vaultState), maxStateSize)
	if err != nil {
		return
	}
	safe, meta, err := archiveMetaBytes(raw)
	if err != nil || meta.VaultID != p.VaultID {
		err = errBadIdentity
		return
	}
	root = s.root
	disk = map[string]string{}
	m = l30Manifest{Kind: l30Kind, Vault: p.VaultID, Scope: s.cacheID(), History: p.History}
	metaHash = l30logicalMeta(meta)
	add := func(path string, b []byte) error {
		v := archiveEntry{path, int64(len(b)), archiveHash(b)}
		m.Entries = append(m.Entries, v)
		return a.put(v, func() (io.ReadCloser, error) { return io.NopCloser(bytes.NewReader(b)), nil })
	}
	refs := map[string]int64{}
	var current bool
	for _, id := range ids {
		var b, clean []byte
		var doc json.RawMessage
		var trash bool
		b, err = s.readNoteBytes(id)
		if err != nil {
			return
		}
		disk[id] = vaultHash(b)
		doc, err = s.materializeNote(b)
		if err != nil {
			return
		}
		clean, trash, err = archiveNoteBytes(doc, id, p.History, refs)
		if err != nil {
			return
		}
		if !trash && id == meta.Current {
			current = true
		}
		if err = add("notes/"+id+".json", clean); err != nil {
			return
		}
	}
	if !current {
		err = errors.New("缺少可恢复的当前笔记")
		return
	}
	for id, n := range refs {
		path := filepath.Join(root, attachmentDir, id)
		if err = guardFile(path, false); err != nil {
			return
		}
		st, e := os.Stat(path)
		if e != nil {
			err = e
			return
		}
		if n >= 0 && n != st.Size() || st.Size() > maxAssetSize {
			err = errors.New("附件尚未完整，未标记已备份")
			return
		}
		m.Entries = append(m.Entries, archiveEntry{"attachments/" + id, st.Size(), strings.SplitN(id, ".", 2)[0]})
	}
	sort.Slice(m.Entries, func(i, j int) bool { return m.Entries[i].Path < m.Entries[j].Path })
	b, _ := json.Marshal(struct {
		Vault, Meta string
		History     bool
		Entries     []archiveEntry
	}{p.VaultID, metaHash, p.History, m.Entries})
	m.Hash = archiveHash(b)
	if err = add("meta.json", safe); err != nil {
		return
	}
	if len(m.Entries) >= backupMaxEntries || m.row("").Bytes > backupBytes {
		err = errors.New("快照容量超限")
		return
	}
	if err = s.verifySnapshot(ids); err != nil {
		return
	}
	after, e := readChecked(filepath.Join(root, vaultState), maxStateSize)
	if e != nil || !bytes.Equal(after, raw) {
		err = errDiskConflict
	}
	return
}
func (s *vaultStore) l30snapshot(p archivePolicy, now time.Time) (r archiveReceipt, disk map[string]string, meta string, err error) {
	scope, err := s.l30location(p)
	if err != nil {
		return
	}
	a, err := l30pool(p, scope, true)
	if err != nil {
		return
	}
	rel, err := a.lease()
	if err != nil {
		return
	}
	defer rel()
	rows, err := a.list(p.VaultID, scope)
	if err != nil {
		return
	}
	m, root, disk, meta, err := s.l30capture(a, p)
	if err != nil {
		return
	}
	for _, v := range m.Entries {
		if strings.HasPrefix(v.Path, "attachments/") {
			v := v
			path := filepath.Join(root, filepath.FromSlash(v.Path))
			// A previously verified pool object cannot attest to the current source file.
			// Reuse only a proof bound to the same on-disk identity and change stamp.
			// Check before allowing an identical hash to reuse a snapshot or rotate its predecessor.
			if err = l30verifyCached(path, v); err != nil {
				return
			}
			err = a.put(v, func() (io.ReadCloser, error) {
				if e := guardFile(path, false); e != nil {
					return nil, e
				}
				return openVaultSharedRead(path)
			})
			if err != nil {
				return
			}
		}
	}
	id := ""
	m.At = now.UnixMilli()
	if len(rows) > 0 {
		var prev l30Manifest
		prev, err = a.manifest(rows[0].ID, p.VaultID, scope)
		if err != nil {
			return
		}
		if prev.Hash == m.Hash {
			id = rows[0].ID
		} else if m.At <= prev.At {
			m.At = prev.At + 1
		}
	}
	if id == "" {
		id, err = a.writeManifest(m)
		if err != nil {
			return
		}
	}
	actual, err := a.manifest(id, p.VaultID, scope)
	if err != nil {
		return
	}
	rr := actual.row(id)
	r = archiveReceipt{Path: filepath.Join(a.snaps, id+".json"), VaultID: p.VaultID, Notes: rr.Notes, Assets: rr.Assets, Bytes: rr.Bytes, History: p.History, SnapshotID: id}
	all, err := a.list(p.VaultID, scope)
	if err != nil {
		return
	}
	if len(all) > p.Keep {
		for _, old := range all[p.Keep:] {
			if old.ID != id {
				if _, err = a.manifest(old.ID, p.VaultID, scope); err != nil {
					return
				}
				if err = os.Remove(filepath.Join(a.snaps, old.ID+".json")); err != nil {
					return
				}
			}
		}
	}
	return
}

// Only explicit preview/restore builds a temporary interchange archive. Reuse
// the production semantic verifier and restore-to-new; no activation, no merge.
func (s *vaultStore) l30recover(p archivePolicy, id, dest string) (r archiveReceipt, err error) {
	scope, err := s.l30location(p)
	if err != nil {
		return
	}
	a, err := l30pool(p, scope, false)
	if err != nil {
		return
	}
	rel, err := a.lease()
	if err != nil {
		return
	}
	defer rel()
	return s.l30recoverPool(a, p.VaultID, scope, id, dest)
}

// Read immutable, verified objects without modifying the backup directory.
// A cold drive may be read-only and has no writable device receipt.
func (s *vaultStore) l30recoverPool(a l30Pool, vault, scope, id, dest string) (r archiveReceipt, err error) {
	m, err := a.manifest(id, vault, scope)
	if err != nil {
		return
	}
	dir := s.configHome
	if dest != "" {
		s.mu.Lock()
		err = archiveSafeFolder(s, dest)
		s.mu.Unlock()
		if err != nil {
			return
		}
		if containsPath(a.root, dest) {
			return r, errors.New("请选择备份对象目录以外的恢复位置")
		}
		dir = dest
	}
	f, err := os.CreateTemp(dir, ".inkstone-local-preview-*.zip")
	if err != nil {
		return
	}
	name := f.Name()
	defer os.Remove(name)
	defer f.Close()
	z := zip.NewWriter(f)
	for _, v := range m.Entries {
		path := filepath.Join(a.objs, v.SHA256)
		if err = guardFile(path, false); err != nil {
			return
		}
		in, e := openVaultSharedRead(path)
		if e != nil {
			return r, e
		}
		w, e := z.CreateHeader(&zip.FileHeader{Name: v.Path, Method: zip.Store})
		if e != nil {
			in.Close()
			return r, e
		}
		h := sha256.New()
		n, e := io.Copy(io.MultiWriter(w, h), io.LimitReader(in, v.Bytes+1))
		in.Close()
		if e != nil {
			return r, e
		}
		if n != v.Bytes || hex.EncodeToString(h.Sum(nil)) != v.SHA256 {
			return r, errors.New("快照对象损坏，未生成恢复副本")
		}
	}
	w, err := z.Create("manifest.json")
	if err != nil {
		return
	}
	if err = json.NewEncoder(w).Encode(archiveManifest{backupKind, 2, vault, m.History, time.UnixMilli(m.At).UTC().Format(time.RFC3339Nano), m.Entries}); err != nil {
		return
	}
	if err = z.Close(); err != nil {
		return
	}
	if err = f.Close(); err != nil {
		return
	}
	if dest == "" {
		r, err = verifyArchive(name, "")
	} else {
		r, err = s.restoreToNew(name, dest)
	}
	r.SnapshotID = id
	return
}
