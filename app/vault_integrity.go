package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"
)

// All state below is per vaultStore and is only accessed while holding its
// mutex. No title, API key, document body or external path is included in an
// error code, receipt or diagnostic. Paths are relative to the open vault.
type vaultBaseline struct {
	Serial   uint64            `json:"serial"`
	MetaHash string            `json:"metaHash"`
	Hashes   map[string]string `json:"hashes,omitempty"`
}
type vaultVersion struct {
	ID        string `json:"vaultId"`
	Serial    uint64 `json:"serial"`
	Migrating bool   `json:"inkstoneMigrating"`
	Schema    int    `json:"schemaVersion"`
}
type vaultIssue struct {
	Code    string `json:"code"`
	Path    string `json:"path"`
	NoteID  string `json:"noteId,omitempty"`
	AssetID string `json:"assetId,omitempty"`
	Message string `json:"message"`
}

var (
	errDiskConflict = errors.New("VAULT_CONFLICT：磁盘文件、修订或笔记库身份已变化，保留磁盘和待保存的两个版本")
	errVaultRescue  = errors.New("VAULT_RESCUE：笔记库处于只读救援，禁止写回、清空、迁移及同步")
	errBadJournal   = errors.New("VAULT_INVALID：未提交日志不完整、校验失败或与磁盘版本不匹配")
	errBadIdentity  = errors.New("VAULT_INVALID：笔记库身份或元数据不匹配")
	errBadDocument  = errors.New("VAULT_INVALID：笔记 JSON、文档版本或编号无效")
)

func vaultHash(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

func (s *vaultStore) addIssue(i vaultIssue) {
	if s.faults == nil {
		s.faults = make(map[string]vaultIssue)
	}
	key := i.Code + "\x00" + i.Path + "\x00" + i.NoteID
	s.faults[key] = i
}
func (s *vaultStore) noteFault(id, code, message string) {
	if !cleanNoteID(id) {
		return
	}
	s.addIssue(vaultIssue{Code: code, Path: noteDir + "/" + id + ".json", NoteID: id, Message: message})
}
func (s *vaultStore) issues() []vaultIssue {
	faults := make([]vaultIssue, 0, len(s.faults))
	for _, f := range s.faults {
		faults = append(faults, f)
	}
	sort.Slice(faults, func(i, j int) bool {
		a, b := faults[i], faults[j]
		if a.Path != b.Path {
			return a.Path < b.Path
		}
		if a.NoteID != b.NoteID {
			return a.NoteID < b.NoteID
		}
		return a.Code < b.Code
	})
	return faults
}
func (s *vaultStore) rescue(code, path, message string) {
	s.readOnly = message
	s.addIssue(vaultIssue{Code: code, Path: path, Message: message})
}

// Only used by the trusted desktop opener with the configured root. Never
// create a replacement vault or replay a v1 journal when migration failed.
func openRescueVault(configHome, root, reason string) (*vaultStore, error) {
	root = filepath.Clean(root)
	if err := guardDir(root); err != nil {
		return nil, err
	}
	if err := guardDir(filepath.Join(root, noteDir)); err != nil {
		return nil, err
	}
	s := &vaultStore{configHome: configHome, root: root, config: filepath.Join(configHome, "vault-location.json")}
	if reason == "" {
		reason = "原笔记库无法安全升级，已只读打开，未修改源文件。"
	}
	_ = s.loadCacheRoute()
	s.rescue("migration", vaultMarker, reason)
	return s, nil
}
func (s *vaultStore) writer() (func(), error) {
	if s.readOnly != "" {
		return nil, errVaultRescue
	}
	if err := s.checkRoot(); err != nil {
		return nil, err
	}
	f, err := os.Open(filepath.Join(s.root, vaultMarker))
	if err != nil {
		return nil, err
	}
	if err = leaseMarker(f); err != nil {
		_ = f.Close()
		return nil, errors.New("占用：另一个编辑器正在提交笔记，请稍后重试")
	}
	st, e := f.Stat()
	live, e2 := os.Lstat(filepath.Join(s.root, vaultMarker))
	if e != nil || e2 != nil || !st.Mode().IsRegular() || !os.SameFile(st, live) || s.checkRoot() != nil {
		_ = f.Close()
		return nil, errDiskConflict
	}
	return func() { _ = f.Close() }, nil
}

func readOptional(path string, limit int64) ([]byte, error) {
	data, err := readChecked(path, limit)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if data == nil {
		return []byte{}, nil
	}
	return data, nil
}
func optionalHash(b []byte) string {
	if b == nil {
		return ""
	}
	return vaultHash(b)
}
func commitFile(path string, data []byte, base string, limit int64) error {
	// Check after the temporary file has been flushed, immediately before
	// replacing the old file. The marker lease serializes all application writers.
	err := replaceChecked(path, data, func() error {
		current, err := readOptional(path, limit)
		if err != nil {
			return err
		}
		if optionalHash(current) != base {
			return errDiskConflict
		}
		return nil
	})
	if err != nil {
		return err
	}
	actual, err := readChecked(path, limit)
	if err != nil {
		return err
	}
	if !bytes.Equal(data, actual) {
		return errDiskConflict
	}
	return nil
}
func versionOf(b []byte) (v vaultVersion, err error) {
	if b == nil {
		return v, nil
	}
	if !utf8.Valid(b) || validateMeta(b) != nil || json.Unmarshal(b, &v) != nil || v.Schema > 2 || v.Schema < 0 {
		return v, errBadIdentity
	}
	// Known fields must not silently change type during normalization.
	var m struct {
		Current  string                       `json:"current"`
		Tabs     []string                     `json:"tabs"`
		Recent   []string                     `json:"recent"`
		Settings map[string]json.RawMessage   `json:"settings"`
		Order    []string                     `json:"noteOrder"`
		Folders  []string                     `json:"folders"`
		Trash    []map[string]json.RawMessage `json:"folderTrash"`
		Closed   []string                     `json:"closedFolders"`
		Sync     map[string]json.RawMessage   `json:"syncBases"`
	}
	if json.Unmarshal(b, &m) != nil || m.Current != "" && !cleanNoteID(m.Current) {
		return v, errBadIdentity
	}
	return v, nil
}
func (s *vaultStore) state() ([]byte, vaultVersion, error) {
	b, err := readOptional(filepath.Join(s.root, vaultState), maxStateSize)
	if err != nil {
		return nil, vaultVersion{}, err
	}
	v, err := versionOf(b)
	if err != nil {
		return nil, vaultVersion{}, err
	}
	pin, err := readOptional(filepath.Join(s.root, vaultIdentity), 256)
	if err != nil {
		return nil, vaultVersion{}, err
	}
	if pin != nil {
		id := strings.TrimSuffix(string(pin), "\n")
		if !cleanNoteID(id) || b != nil && v.ID != id {
			return nil, vaultVersion{}, errBadIdentity
		}
		s.pinned = true
	} else if s.pinned || b != nil && s.configHome != "" && s.readOnly == "" {
		return nil, vaultVersion{}, errBadIdentity
	}
	return b, v, nil
}
func (s *vaultStore) checkIdentity(id string) error {
	pin, err := readOptional(filepath.Join(s.root, vaultIdentity), 256)
	if err != nil {
		return err
	}
	if pin != nil {
		if strings.TrimSuffix(string(pin), "\n") != id {
			return errBadIdentity
		}
		s.pinned = true
		return nil
	}
	if s.pinned {
		return errBadIdentity
	}
	if err := commitFile(filepath.Join(s.root, vaultIdentity), []byte(id+"\n"), "", 256); err != nil {
		return err
	}
	s.pinned = true
	return nil
}
func (s *vaultStore) setBaseline(raw []byte, v vaultVersion) {
	if s.observed.Hashes == nil {
		s.observed.Hashes = make(map[string]string)
	}
	s.known = true
	s.observed.Serial = v.Serial
	s.observed.MetaHash = optionalHash(raw)
}
func (s *vaultStore) checkAssetWrite() error {
	if s.readOnly != "" {
		return errVaultRescue
	}
	if err := s.checkRoot(); err != nil {
		return err
	}
	b, v, err := s.state()
	if err != nil {
		return err
	}
	if s.known && s.observed.MetaHash != optionalHash(b) {
		return errDiskConflict
	}
	if b == nil && s.pinned {
		return errBadIdentity
	}
	if !s.known {
		s.setBaseline(b, v)
	}
	return nil
}
func (s *vaultStore) checkSyncReady() error {
	if err := s.checkAssetWrite(); err != nil {
		return err
	}
	if len(s.faults) > 0 {
		return errors.New("笔记库存在未排除的故障，禁止同步或删除。请核对健康检查结果后重开。")
	}
	if _, err := os.Lstat(filepath.Join(s.root, vaultJournal)); !os.IsNotExist(err) {
		return errors.New("存在未完成的本机提交，禁止同步或删除。")
	}
	return nil
}

func checkedNoteBytes(raw []byte, id string) error {
	if len(raw) > maxNoteSize || !utf8.Valid(raw) || !cleanNoteID(id) {
		return errBadDocument
	}
	var n struct {
		ID       string `json:"id"`
		Schema   int    `json:"schemaVersion"`
		Revision uint64 `json:"revision"`
		Doc      struct {
			Type    string            `json:"type"`
			Content []json.RawMessage `json:"content"`
		} `json:"doc"`
	}
	if json.Unmarshal(raw, &n) != nil || n.ID != id || n.Doc.Type != "doc" || n.Schema > 2 || n.Schema < 0 || n.Revision >= 1<<53 {
		return errBadDocument
	}
	return nil
}
func (s *vaultStore) diskNote(id string) ([]byte, error) {
	if !cleanNoteID(id) {
		return nil, errBadDocument
	}
	b, err := readOptional(filepath.Join(s.root, noteDir, id+".json"), maxNoteSize)
	if err != nil {
		return nil, err
	}
	if b != nil {
		if err = checkedNoteBytes(b, id); err != nil {
			return nil, err
		}
	}
	return b, nil
}
func (s *vaultStore) readNoteBytes(id string) ([]byte, error) {
	if !cleanNoteID(id) {
		return nil, errBadDocument
	}
	if s.readOnly == "" {
		if err := s.checkRoot(); err != nil {
			return nil, err
		}
		if err := s.recoverIfNeeded(); err != nil {
			return nil, err
		}
	}
	b, err := s.diskNote(id)
	if err != nil || b == nil {
		s.noteFault(id, "note", "笔记缺失、JSON 损坏、格式版本过新或编号不匹配。原件保持不变。")
		if err != nil {
			return nil, err
		}
		return nil, errors.New("笔记文件缺失，未自动创建空白文档")
	}
	if s.observed.Hashes == nil {
		s.observed.Hashes = make(map[string]string)
	}
	hash := vaultHash(b)
	if seen, ok := s.observed.Hashes[id]; ok && hash != seen {
		s.noteFault(id, "conflict", "文件已被外部修改，未覆盖原件。请保留应急副本后重开。")
		return nil, errDiskConflict
	}
	s.observed.Hashes[id] = hash
	return b, nil
}
func (s *vaultStore) fingerprint(id string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !cleanNoteID(id) {
		return "", errBadDocument
	}
	return s.observed.Hashes[id], nil
}

func (s *vaultStore) noteIDs() ([]string, error) {
	dir := filepath.Join(s.root, noteDir)
	if err := guardDir(dir); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(entries))
	for _, e := range entries {
		nm := e.Name()
		if filepath.Ext(nm) != ".json" {
			continue
		}
		id := strings.TrimSuffix(nm, ".json")
		if !cleanNoteID(id) {
			s.addIssue(vaultIssue{Code: "invalid-name", Path: noteDir, Message: "发现非常规笔记文件名，未读取或删除。"})
			continue
		}
		if !e.Type().IsRegular() {
			s.noteFault(id, "note", "文件不是可读取的普通笔记，已跳过。")
			continue
		}
		ids = append(ids, id)
	}
	// A disappeared file cannot simply fall out of an inventory. A real
	// trash commit removes the ID from both observed sets during replay.
	present := make(map[string]bool, len(ids))
	for _, id := range ids {
		present[id] = true
	}
	for id := range s.listed {
		if !present[id] {
			s.noteFault(id, "missing", "此前列出的笔记文件已缺失，未将其作为主动删除。")
		}
	}
	for id, h := range s.observed.Hashes {
		if h != "" && !present[id] {
			s.noteFault(id, "missing", "此前打开的笔记文件已缺失，未将其作为主动删除。")
		}
	}
	return ids, nil // os.ReadDir already sorts by filename.
}

// snapshotIDs and verifySnapshot are for infrequent whole-vault operations,
// never normal typing or individual attachment reads. The caller owns s.mu and
// the native marker lease. Non-cooperating external file changes must still
// stop a backup or move before it is published.
func (s *vaultStore) snapshotIDs() ([]string, error) {
	ids, err := s.noteIDs()
	if err != nil {
		return nil, err
	}
	if len(s.faults) > 0 {
		return nil, errors.New("笔记文件缺失或目录异常，已停止备份或迁移。请执行只读健康检查")
	}
	return ids, s.checkSyncReady()
}

func (s *vaultStore) verifySnapshot(ids []string) error {
	current, err := s.snapshotIDs()
	if err != nil {
		return err
	}
	if !slices.Equal(ids, current) {
		return errDiskConflict
	}
	for _, id := range ids {
		b, e := s.diskNote(id)
		if e != nil || b == nil || vaultHash(b) != s.observed.Hashes[id] {
			s.noteFault(id, "conflict", "复制时原笔记发生变化，未发布不一致的副本。")
			return errDiskConflict
		}
	}
	return s.checkSyncReady()
}

func (s *vaultStore) index() (vaultIndex, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	started := time.Now()
	defer func() { s.indexMS = float64(time.Since(started).Microseconds()) / 1e3 }()
	if s.readOnly == "" {
		if err := s.checkRoot(); err != nil {
			s.rescue("identity", vaultMarker, "笔记库标识或目录结构损坏，未写回。")
		} else if err := s.recoverIfNeeded(); err != nil {
			if s.unacked == nil && !strings.Contains(err.Error(), "另一个编辑器") || errors.Is(err, errDiskConflict) || errors.Is(err, errBadJournal) || errors.Is(err, errBadIdentity) || errors.Is(err, errBadDocument) {
				s.rescue("journal", vaultJournal, "未提交日志与磁盘不一致或已损坏，禁止自动重放。")
			} else {
				return vaultIndex{}, err
			}
		}
	}
	ids, err := s.noteIDs()
	if err != nil {
		return vaultIndex{}, err
	}
	raw, v, err := s.state()
	if err != nil || raw == nil && (len(ids) != 0 || s.pinned || len(s.faults) != 0) || raw != nil && len(ids) == 0 && !v.Migrating {
		s.rescue("metadata", vaultState, "库编号、索引或内容不完整。仅展示可读取的磁盘副本。")
		raw = nil
		v = vaultVersion{}
	}
	if s.known && s.observed.MetaHash != optionalHash(raw) && s.readOnly == "" {
		s.rescue("conflict", vaultState, "磁盘中的笔记库已被其他窗口更改，请先导出待存内容。")
	}
	if !s.known {
		s.setBaseline(raw, v)
	}
	if s.readOnly == "" && len(s.faults) == 0 {
		s.listed = make(map[string]bool, len(ids))
		for _, id := range ids {
			s.listed[id] = true
		}
	}
	out := vaultIndex{
		IDs: ids, Meta: raw, ReadOnly: s.readOnly != "", Issues: s.issues(), Source: "disk", CacheID: s.cacheID(),
		Baseline: vaultBaseline{Serial: v.Serial, MetaHash: optionalHash(raw)},
	}
	if out.ReadOnly {
		out.Source = "rescue"
	}
	return out, nil
}

func (s *vaultStore) recoverIfNeeded() error {
	if _, err := os.Lstat(filepath.Join(s.root, vaultJournal)); os.IsNotExist(err) {
		return nil
	} else if err != nil {
		return err
	}
	release, err := s.writer()
	if err != nil {
		return err
	}
	defer release()
	return s.replay()
}

func classifyVaultWrite(err error) error {
	if err == nil {
		return nil
	}
	if nativeDiskFull(err) || errors.Is(err, syscall.ENOSPC) || strings.Contains(strings.ToLower(err.Error()), "not enough space") || strings.Contains(strings.ToLower(err.Error()), "disk full") {
		return errors.New("ENOSPC：可用磁盘空间不足，待保存版本仍保留")
	}
	if nativeDiskReadOnly(err) || errors.Is(err, os.ErrPermission) || errors.Is(err, syscall.EROFS) {
		return errors.New("EACCES：没有文件夹写入权限，待保存版本仍保留")
	}
	var p *os.PathError
	if errors.As(err, &p) {
		return errors.New("磁盘写入暂时失败，待保存版本仍保留")
	}
	var l *os.LinkError
	if errors.As(err, &l) {
		return errors.New("文件替换暂时失败，待保存版本仍保留")
	}
	return err
}

func decodeJournal(raw []byte) (vaultCommit, error) {
	var c vaultCommit
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if err := d.Decode(&c); err != nil || d.Decode(new(any)) != io.EOF {
		return c, errBadJournal
	}
	if c.Integrity != "" {
		received := c.Integrity
		c.Integrity = ""
		body, err := json.Marshal(c)
		if err != nil || received != vaultHash(body) {
			return c, errBadJournal
		}
		c.Integrity = received
	} else if c.BaseHashes != nil || c.BaseHash != "" || c.BaseSerial != 0 {
		return c, errBadJournal
	}
	if c.Trash != nil && (len(c.Notes) != 0 || len(c.Meta) > 0 && string(c.Meta) != "null") {
		return c, errBadJournal
	}
	return c, nil
}
func encodeCommit(c vaultCommit) ([]byte, error) {
	c.Integrity = ""
	b, err := json.Marshal(c)
	if err != nil {
		return nil, err
	}
	c.Integrity = vaultHash(b)
	b, err = json.Marshal(c)
	if err != nil || len(b) > maxNoteSize {
		return nil, errors.New("单次保存的笔记内容超过本机写入限制")
	}
	return b, nil
}

// The complete write set is validated before the first note is installed.
// A partial commit may contain either each old fingerprint or its corresponding
// new image. Anything else is a conflict; keep both disk bytes and the WAL.
func (s *vaultStore) applyPatch(j vaultPatch, legacy bool, recovering bool) error {
	old, prev, err := s.state()
	if err != nil {
		return err
	}
	next, err := versionOf(j.Meta)
	if err != nil || next.ID == "" || len(j.Notes) > 50000 || prev.ID != "" && prev.ID != next.ID {
		return errBadJournal
	}
	exact := bytes.Equal(old, j.Meta)
	if legacy {
		// Compatibility for the original WAL: never replay backwards, across
		// vaults, into a damaged index, or from unverified/invalid note bodies.
		if !exact && (prev.ID == "" || next.Serial <= prev.Serial || s.configHome != "" && prev.Serial+1 != next.Serial) {
			return errBadJournal
		}
	} else {
		if !exact && (optionalHash(old) != j.BaseHash || prev.Serial != j.BaseSerial) {
			return errDiskConflict
		}
		if next.Serial < j.BaseSerial || next.Serial == j.BaseSerial && !prev.Migrating && !exact {
			return errBadJournal
		}
		if len(j.BaseHashes) != len(j.Notes) {
			return errBadJournal
		}
	}
	ids := make([]string, len(j.Notes))
	bases := make([]string, len(j.Notes))
	seen := make(map[string]bool, len(j.Notes))
	done := make(map[string]string, len(j.Notes))
	for i, n := range j.Notes {
		id, e := rawNoteID(n)
		if e != nil || seen[id] || checkedNoteBytes(n, id) != nil {
			return errBadJournal
		}
		if recovering {
			if e = checkJournalAssets(s.root, n); e != nil {
				return errBadJournal
			}
		}
		seen[id] = true
		ids[i] = id
		current, e := s.diskNote(id)
		if e != nil {
			return e
		}
		oldHash := optionalHash(current)
		want := vaultHash(n)
		done[id] = want
		if legacy {
			if prior, ok := s.observed.Hashes[id]; ok && oldHash != prior && oldHash != want {
				return errDiskConflict
			}
		} else {
			expected, ok := j.BaseHashes[id]
			if !ok {
				return errBadJournal
			}
			if oldHash != expected && oldHash != want {
				return errDiskConflict
			}
		}
		if exact && oldHash != want && !next.Migrating {
			return errDiskConflict
		}
		bases[i] = oldHash
	}
	if err := s.checkIdentity(next.ID); err != nil {
		return err
	}
	for i, n := range j.Notes {
		id := ids[i]
		if bases[i] == done[id] {
			continue
		}
		if err := commitFile(filepath.Join(s.root, noteDir, id+".json"), n, bases[i], maxNoteSize); err != nil {
			return err
		}
	}
	if !exact {
		if err := commitFile(filepath.Join(s.root, vaultState), j.Meta, optionalHash(old), maxStateSize); err != nil {
			return err
		}
	}
	// Recheck the whole write set, including an early note in a long batch.
	for _, id := range ids {
		b, e := readChecked(filepath.Join(s.root, noteDir, id+".json"), maxNoteSize)
		if e != nil {
			return e
		}
		if vaultHash(b) != done[id] {
			return errDiskConflict
		}
	}
	s.setBaseline(j.Meta, next)
	for id, h := range done {
		s.observed.Hashes[id] = h
	}
	indexNotesCommitted(s.root, j.Notes, nil)
	return nil
}

func (s *vaultStore) replay() error {
	if s.readOnly != "" {
		return errVaultRescue
	}
	path := filepath.Join(s.root, vaultJournal)
	raw, err := readOptional(path, maxNoteSize)
	if err != nil {
		return err
	}
	if raw == nil {
		return nil
	}
	c, err := decodeJournal(raw)
	if err != nil {
		return err
	}
	// A v1 WAL can be imported only by the isolated migration copy. An
	// active legacy writer in this process can also recover a known old
	// transaction against its observed fingerprints. Never treat a fresh,
	// unsigned WAL on a reopened v2 vault as authoritative.
	if c.Integrity == "" && s.configHome != "" && !s.known {
		return errBadJournal
	}
	if c.Trash != nil {
		if _, _, err = s.state(); err != nil {
			return err
		}
		if err = s.recoverTrash(c.Trash); err != nil {
			return errors.Join(errBadJournal, err)
		}
		b, v, e := s.state()
		if e != nil {
			return e
		}
		s.setBaseline(b, v)
		if v.Serial == c.Trash.Request.Serial+1 {
			deleted := make([]string, 0, len(c.Trash.Request.Targets))
			for _, target := range c.Trash.Request.Targets {
				delete(s.observed.Hashes, target.ID)
				delete(s.listed, target.ID)
				deleted = append(deleted, target.ID)
			}
			indexNotesCommitted(s.root, nil, deleted)
		}
	} else if err = s.applyPatch(c.vaultPatch, c.Integrity == "", true); err != nil {
		return err
	}
	return removeJournal(path, raw)
}
func removeJournal(path string, raw []byte) error {
	actual, e := readChecked(path, maxNoteSize)
	if e != nil {
		return e
	}
	if !bytes.Equal(actual, raw) {
		return errDiskConflict
	}
	return os.Remove(path)
}

func (s *vaultStore) writeVault(in vaultPatch) error {
	_, err := s.writeVerified(in)
	return err
}

// Reconcile the one unacknowledged commit owned by this writer. A lost
// response or disk-full during WAL application must not make a later, merged
// A+B retry look like an unrelated editor, but never trust an arbitrary serial.
func (s *vaultStore) rebaseOwnRetry(in *vaultPatch, prior []byte) {
	j := s.unacked
	if j == nil || !bytes.Equal(prior, j.Meta) || in.BaseHash != j.BaseHash || in.BaseSerial != j.BaseSerial {
		return
	}
	in.BaseHashes = maps.Clone(in.BaseHashes)
	in.BaseHash = optionalHash(prior)
	in.BaseSerial = s.observed.Serial
	for _, n := range j.Notes {
		id, _ := rawNoteID(n)
		if h, ok := in.BaseHashes[id]; ok && h == j.BaseHashes[id] {
			in.BaseHashes[id] = vaultHash(n)
		}
	}
}
func (s *vaultStore) writeVerified(in vaultPatch) (receipt vaultBaseline, problem error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	started := time.Now()
	defer func() {
		s.writeMS = float64(time.Since(started).Microseconds()) / 1e3
		problem = classifyVaultWrite(problem)
	}()
	release, err := s.writer()
	if err != nil {
		return receipt, err
	}
	defer release()
	if err = s.replay(); err != nil {
		return receipt, err
	}
	old, prev, err := s.state()
	if err != nil {
		return receipt, err
	}
	next, err := versionOf(in.Meta)
	if err != nil || next.ID == "" || len(in.Notes) > 50000 {
		return receipt, errBadIdentity
	}
	if old == nil {
		ids, e := s.noteIDs()
		if e != nil {
			return receipt, e
		}
		if len(ids) != 0 || len(s.faults) > 0 || s.pinned || len(in.Notes) == 0 && !next.Migrating {
			return receipt, errBadIdentity
		}
	}
	if s.known && s.observed.MetaHash != optionalHash(old) || old != nil && prev.ID != next.ID || next.Serial < prev.Serial {
		return receipt, errDiskConflict
	}
	s.rebaseOwnRetry(&in, old)
	meta, err := json.Marshal(in.Meta)
	if err != nil || len(meta) > maxStateSize {
		return receipt, errBadIdentity
	}
	sameSerial := next.Serial == prev.Serial && !prev.Migrating
	if sameSerial && !bytes.Equal(old, meta) {
		return receipt, errDiskConflict
	}
	if !sameSerial && (in.BaseHash != "" || in.BaseSerial != 0) && (in.BaseHash != optionalHash(old) || in.BaseSerial != prev.Serial) {
		return receipt, errDiskConflict
	}
	j := vaultPatch{Meta: meta, Notes: make([]json.RawMessage, 0, len(in.Notes)), BaseHash: optionalHash(old), BaseSerial: prev.Serial, BaseHashes: make(map[string]string, len(in.Notes))}
	for _, n := range in.Notes {
		id, e := rawNoteID(n)
		if e != nil || checkedNoteBytes(n, id) != nil {
			return receipt, errBadDocument
		}
		if _, seen := j.BaseHashes[id]; seen {
			return receipt, errors.New("无效保存请求：含重复笔记")
		}
		current, e := s.diskNote(id)
		if e != nil {
			return receipt, e
		}
		h := optionalHash(current)
		if expected, ok := s.observed.Hashes[id]; ok && h != expected {
			return receipt, errDiskConflict
		}
		if expected, ok := in.BaseHashes[id]; !sameSerial && ok && h != expected {
			return receipt, errDiskConflict
		}
		j.BaseHashes[id] = h
	}
	receipt = vaultBaseline{Serial: next.Serial, MetaHash: vaultHash(meta), Hashes: make(map[string]string, len(in.Notes))}
	for _, n := range in.Notes {
		var decoded any
		if json.Unmarshal(n, &decoded) != nil {
			return receipt, errBadDocument
		}
		if err := s.transform(decoded, true, nil); err != nil {
			return receipt, err
		}
		disk, err := json.Marshal(decoded)
		if err != nil || len(disk) > maxNoteSize {
			return receipt, errBadDocument
		}
		id, _ := rawNoteID(disk)
		hash := vaultHash(disk)
		if sameSerial && j.BaseHashes[id] != hash {
			return receipt, errDiskConflict
		}
		receipt.Hashes[id] = hash
		j.Notes = append(j.Notes, disk)
	}
	if sameSerial {
		s.setBaseline(old, prev)
		for id, h := range receipt.Hashes {
			s.observed.Hashes[id] = h
		}
		s.unacked = nil
		return receipt, nil
	}
	raw, err := encodeCommit(vaultCommit{vaultPatch: j})
	if err != nil {
		return receipt, err
	}
	path := filepath.Join(s.root, vaultJournal)
	if err = commitFile(path, raw, "", maxNoteSize); err != nil {
		return receipt, err
	}
	s.unacked = &j
	if err = s.applyPatch(j, false, false); err != nil {
		return receipt, err
	}
	if err = removeJournal(path, raw); err != nil {
		return receipt, err
	}
	l30wake(s, "save")
	s.unacked = nil
	return receipt, nil
}
