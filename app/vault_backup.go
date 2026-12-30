package main

// Portable archives are a content allowlist, not a dump of the profile or a
// recursive copy of the work tree. Checksums detect corruption, not authorship.
// Restore writes only to a new staging directory and does not activate it.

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
	"time"
	"unicode/utf16"
)

const (
	backupKind              = "inkstone-archive"
	backupMaxEntries        = 100000
	backupBytes       int64 = 8 << 30
	backupManifestMax int64 = 24 << 20
)

type archiveEntry struct {
	Path   string `json:"path"`
	Bytes  int64  `json:"bytes"`
	SHA256 string `json:"sha256"`
}
type archiveManifest struct {
	Kind      string         `json:"kind"`
	Version   int            `json:"version"`
	VaultID   string         `json:"vaultId"`
	History   bool           `json:"history"`
	CreatedAt string         `json:"createdAt"`
	Entries   []archiveEntry `json:"entries"`
}
type archiveReceipt struct {
	StoreID    string `json:"storeId,omitempty"`
	SnapshotID string `json:"snapshotId,omitempty"`
	Path       string `json:"path"`
	Notes      int    `json:"notes"`
	Assets     int    `json:"assets"`
	History    bool   `json:"history"`
	Bytes      int64  `json:"bytes"`
	VaultID    string `json:"vaultId"`
}
type archiveFolderIdentity struct {
	Path   string `json:"path"`
	ID     string `json:"id,omitempty"`
	Origin string `json:"origin,omitempty"`
}
type archiveFolderTrash struct {
	Root             string                  `json:"root"`
	Folders          []string                `json:"folders"`
	IDs              []string                `json:"ids"`
	At               int64                   `json:"at"`
	FolderIdentities []archiveFolderIdentity `json:"folderIdentities,omitempty"`
}
type archiveMeta struct {
	LocalNamespace   string                     `json:"localNamespace,omitempty"`
	VaultID          string                     `json:"vaultId"`
	Serial           uint64                     `json:"serial"`
	Current          string                     `json:"current"`
	Tabs             []string                   `json:"tabs"`
	Recent           []string                   `json:"recent"`
	Folders          []string                   `json:"folders"`
	Closed           []string                   `json:"closedFolders"`
	FolderIdentities []archiveFolderIdentity    `json:"folderIdentities,omitempty"`
	FolderTrash      []archiveFolderTrash       `json:"folderTrash"`
	Order            []string                   `json:"noteOrder"`
	Sidebar          bool                       `json:"sidebar"`
	Settings         map[string]json.RawMessage `json:"settings"`
}

var archiveFolderUUID = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[48][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

func validateArchiveFolderIdentities(rows []archiveFolderIdentity, folders []string) error {
	bad := errors.New("备份中的文件夹身份或路径无效")
	if len(rows) > 50000 {
		return bad
	}
	paths := map[string]bool{}
	ids := map[string]bool{}
	allowed := map[string]bool{}
	for _, p := range folders {
		allowed[p] = true
	}
	clean := func(p string) bool {
		if p == "" || len(utf16.Encode([]rune(p))) > 100 || strings.Contains(p, "\\") || strings.IndexFunc(p, func(r rune) bool { return r < 32 || r == 127 }) >= 0 {
			return false
		}
		for _, s := range strings.Split(p, "/") {
			if s == "" || s == "." || s == ".." || s != strings.TrimSpace(s) {
				return false
			}
		}
		return true
	}
	for _, r := range rows {
		if !clean(r.Path) || !allowed[r.Path] || paths[r.Path] || (r.ID == "") == (r.Origin == "") {
			return bad
		}
		key := "i:" + r.ID
		if r.ID != "" {
			if !archiveFolderUUID.MatchString(r.ID) {
				return bad
			}
		} else {
			if !clean(r.Origin) {
				return bad
			}
			key = "o:" + r.Origin
		}
		if ids[key] {
			return bad
		}
		ids[key] = true
		paths[r.Path] = true
	}
	return nil
}
func archiveHash(data []byte) string { h := sha256.Sum256(data); return hex.EncodeToString(h[:]) }
func archiveMetaBytes(raw []byte) ([]byte, archiveMeta, error) {
	var m archiveMeta
	if validateMeta(raw) != nil || json.Unmarshal(raw, &m) != nil || len(m.Folders) > 50000 {
		return nil, m, errors.New("备份的笔记库元数据无效")
	}
	if err := validateArchiveFolderIdentities(m.FolderIdentities, m.Folders); err != nil {
		return nil, m, err
	}
	for _, group := range m.FolderTrash {
		if err := validateArchiveFolderIdentities(group.FolderIdentities, group.Folders); err != nil {
			return nil, m, err
		}
	}
	m.LocalNamespace = ""
	for _, f := range m.Folders {
		if f == "" || strings.ContainsAny(f, "\x00\\") || len([]rune(f)) > 100 {
			return nil, m, errors.New("备份中的文件夹无效")
		}
		for _, part := range strings.Split(f, "/") {
			if part == "." || part == ".." || part == "" {
				return nil, m, errors.New("无效文件夹层级")
			}
		}
	}
	if m.Folders == nil {
		m.Folders = []string{}
	}
	if m.Tabs == nil {
		m.Tabs = []string{}
	}
	if m.Closed == nil {
		m.Closed = []string{}
	}
	if m.Recent == nil {
		m.Recent = []string{}
	}
	if m.Order == nil {
		m.Order = []string{}
	}
	if m.FolderTrash == nil {
		m.FolderTrash = []archiveFolderTrash{}
	}
	for _, g := range m.FolderTrash {
		if g.Root == "" || g.Folders == nil || g.IDs == nil {
			return nil, m, errors.New("备份中回收站的文件夹信息无效")
		}
		for _, id := range g.IDs {
			if !cleanNoteID(id) {
				return nil, m, errors.New("无效回收站编号")
			}
		}
	}
	// Only the five user-visible basic appearance settings are portable. Never
	// serialize sync baselines, endpoints, auth material, AI chats or preferences.
	safe := map[string]any{"theme": "light", "size": 17, "font": "sans", "width": 790, "line": 1.9}
	var theme, font string
	var size, width int
	var line float64
	if json.Unmarshal(m.Settings["theme"], &theme) == nil && (theme == "dark" || theme == "system" || theme == "light") {
		safe["theme"] = theme
	}
	if json.Unmarshal(m.Settings["font"], &font) == nil && (font == "serif" || font == "sans" || font == "mono") {
		safe["font"] = font
	}
	if json.Unmarshal(m.Settings["size"], &size) == nil && size >= 12 && size <= 30 {
		safe["size"] = size
	}
	if json.Unmarshal(m.Settings["width"], &width) == nil && (width == 660 || width == 790 || width == 840 || width == 980 || width == 2000) {
		safe["width"] = width
	}
	if json.Unmarshal(m.Settings["line"], &line) == nil && (line == 1.5 || line == 1.7 || line == 1.75 || line == 1.8 || line == 1.9 || line == 2.2) {
		safe["line"] = line
	}
	m.Settings = map[string]json.RawMessage{}
	for k, v := range safe {
		m.Settings[k], _ = json.Marshal(v)
	}
	out, err := json.Marshal(m)
	return out, m, err
}

func archiveFields(x map[string]any, keys ...string) map[string]any {
	out := make(map[string]any, len(keys))
	for _, key := range keys {
		if v, ok := x[key]; ok {
			out[key] = v
		}
	}
	return out
}
func archiveCheckTree(node any, depth int, assets map[string]int64) error {
	v, ok := node.(map[string]any)
	if !ok || depth > 100 {
		return errors.New("正文节点无效或层级过深")
	}
	t, _ := v["type"].(string)
	if depth == 0 && t != "doc" {
		return errors.New("备份缺少正文")
	}
	if a, ok := v["attrs"].(map[string]any); ok {
		for _, k := range []string{"proseAlign", "cellVAlign"} {
			if val, present := a[k]; present && !validAlignment40(t, k, val) {
				return errors.New("正文或单元格对齐属性不正确")
			}
		}
		for _, k := range []string{"rowHeight", "tableScale"} {
			if val, present := a[k]; present && !validTableDimension(t, k, val) {
				return errors.New("表格尺寸不符合类型与取值范围")
			}
		}
	}
	switch t {
	case "text":
		if _, ok := v["text"].(string); !ok {
			return errors.New("文字节点无效")
		}
	case "doc", "paragraph", "heading", "foldBlock", "foldTitle", "bulletList", "orderedList", "listItem", "taskList", "taskItem", "table", "tableRow", "tableHeader", "tableCell", "hardBreak", "horizontalRule", "codeBlock", "blockquote":
	case "inlineMath", "blockMath":
		a, _ := v["attrs"].(map[string]any)
		source, ok := a["latex"].(string)
		if !ok || len(a) != 1 || len(source) > 131072 || v["content"] != nil {
			return errors.New("公式节点无效")
		}
	case "attachment", "image":
		a, _ := v["attrs"].(map[string]any)
		if err := checkRefMetadata(a, t == "image"); err != nil {
			return err
		}
		id, _ := a["assetId"].(string)
		if !validAsset.MatchString(id) || a["data"] != nil && a["data"] != "" || a["src"] != nil && a["src"] != "" || a[diskRef] != nil {
			return errors.New("备份的附件引用无效或含内嵌原件")
		}
		size, hasSize := a["size"].(float64)
		if hasSize && (size < 0 || size > maxAssetSize || size != float64(int64(size))) {
			return errors.New("资源大小无效")
		}
		prev, exists := assets[id]
		if hasSize {
			if exists && prev >= 0 && int64(size) != prev {
				return errors.New("同名资源大小冲突")
			}
			assets[id] = int64(size)
		} else if !exists {
			assets[id] = -1
		}
	default:
		return errors.New("无法安全恢复未知节点类型")
	}
	if v["content"] != nil {
		children, ok := v["content"].([]any)
		if !ok {
			return errors.New("正文节点内容无效")
		}
		for _, child := range children {
			if err := archiveCheckTree(child, depth+1, assets); err != nil {
				return err
			}
		}
	}
	return nil
}
func archiveNoteBytes(raw []byte, id string, history bool, refs map[string]int64) ([]byte, bool, error) {
	var src map[string]any
	if len(raw) > maxNoteSize || json.Unmarshal(raw, &src) != nil || src["id"] != id || !cleanNoteID(id) {
		return nil, false, errors.New("备份的笔记编号或正文无效")
	}
	if v, ok := src["schemaVersion"]; ok && v != float64(1) && v != float64(2) {
		return nil, false, errors.New("未知文档版本，未修改原库")
	}
	if err := archiveCheckTree(src["doc"], 0, refs); err != nil {
		return nil, false, err
	}
	n := archiveFields(src, "id", "title", "folder", "doc", "tags", "star", "trash", "created", "updated", "deleted", "schemaVersion", "revision")
	if _, ok := n["title"].(string); !ok {
		return nil, false, errors.New("缺少笔记标题")
	}
	if _, ok := n["folder"].(string); !ok {
		return nil, false, errors.New("缺少笔记文件夹")
	}
	if n["tags"] == nil {
		n["tags"] = []string{}
	} else if tags, ok := n["tags"].([]any); !ok {
		return nil, false, errors.New("笔记标签无效")
	} else {
		for _, tag := range tags {
			if _, ok := tag.(string); !ok {
				return nil, false, errors.New("笔记标签格式无效")
			}
		}
	}
	versions := []any{}
	if history && src["versions"] != nil {
		arr, ok := src["versions"].([]any)
		if !ok {
			return nil, false, errors.New("历史快照无效")
		}
		for _, item := range arr {
			v, ok := item.(map[string]any)
			if !ok {
				return nil, false, errors.New("历史快照无效")
			}
			if err := archiveCheckTree(v["doc"], 0, refs); err != nil {
				return nil, false, fmt.Errorf("历史快照：%w", err)
			}
			versions = append(versions, archiveFields(v, "at", "title", "doc"))
		}
		if stamp, ok := src["lastVersion"].(float64); ok {
			n["lastVersion"] = stamp
		}
	}
	n["versions"] = versions
	raw, err := json.Marshal(n)
	return raw, n["trash"] == true, err
}
func archiveLimit(name string) int64 {
	switch {
	case name == "meta.json":
		return maxStateSize
	case name == "manifest.json":
		return backupManifestMax
	case strings.HasPrefix(name, "notes/") && strings.HasSuffix(name, ".json") && cleanNoteID(strings.TrimSuffix(strings.TrimPrefix(name, "notes/"), ".json")):
		return maxNoteSize
	case strings.HasPrefix(name, "attachments/") && validAsset.MatchString(strings.TrimPrefix(name, "attachments/")):
		return maxAssetSize
	}
	return -1
}
func archiveSafeFolder(s *vaultStore, folder string) error {
	if err := guardDir(folder); err != nil {
		return err
	}
	if containsPath(s.root, folder) || containsPath(folder, s.root) || containsPath(s.configHome, folder) || containsPath(folder, s.configHome) {
		return errors.New("请在当前库和程序数据目录之外选择独立备份目录")
	}
	for p := folder; ; p = filepath.Dir(p) {
		if _, e := os.Lstat(filepath.Join(p, vaultMarker)); !os.IsNotExist(e) {
			return errors.New("不能在笔记库中保存新的完整备份")
		}
		if p == filepath.Dir(p) {
			break
		}
	}
	return nil
}

func (s *vaultStore) archiveTo(folder string, history bool, automatic bool) (archiveReceipt, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var result archiveReceipt
	release, err := s.writer()
	if err != nil {
		return result, err
	}
	defer release()
	ids, err := s.snapshotIDs()
	if err != nil {
		return result, err
	}
	if err := archiveSafeFolder(s, folder); err != nil {
		return result, err
	}
	oldMeta, err := readChecked(filepath.Join(s.root, vaultState), maxStateSize)
	if err != nil {
		return result, err
	}
	clean, m, err := archiveMetaBytes(oldMeta)
	if err != nil {
		return result, err
	}
	now := time.Now().UTC()
	manifest := archiveManifest{Kind: backupKind, Version: 2, History: history, VaultID: m.VaultID, CreatedAt: now.Format(time.RFC3339Nano)}
	result.History = history
	result.VaultID = m.VaultID
	file, err := os.CreateTemp(folder, ".inkstone-unverified-")
	if err != nil {
		return result, err
	}
	defer os.Remove(file.Name())
	defer file.Close()
	writer := zip.NewWriter(file)
	var total int64
	add := func(path string, r io.Reader) error {
		if len(manifest.Entries)+1 >= backupMaxEntries {
			return errors.New("备份项目过多")
		}
		z, e := writer.Create(path)
		if e != nil {
			return e
		}
		h := sha256.New()
		length, e := io.Copy(io.MultiWriter(z, h), io.LimitReader(r, archiveLimit(path)+1))
		if e != nil {
			return e
		}
		total += length
		if length > archiveLimit(path) || total > backupBytes {
			return errors.New("备份容量超限")
		}
		digest := hex.EncodeToString(h.Sum(nil))
		if strings.HasPrefix(path, "attachments/") && !strings.HasPrefix(path, "attachments/"+digest+".") {
			return errors.New("附件哈希不匹配，未创建不完整备份")
		}
		manifest.Entries = append(manifest.Entries, archiveEntry{Path: path, Bytes: length, SHA256: digest})
		return nil
	}
	if err = add("meta.json", bytes.NewReader(clean)); err != nil {
		return result, err
	}
	refs := map[string]int64{}
	for _, id := range ids {
		name := id + ".json"
		b, e := s.readNoteBytes(id)
		if e != nil {
			return result, e
		}
		doc, e := s.materializeNote(b)
		if e != nil {
			return result, e
		}
		data, _, e := archiveNoteBytes(doc, id, history, refs)
		if e != nil {
			return result, fmt.Errorf("%s：%w", name, e)
		}
		if err = add("notes/"+name, bytes.NewReader(data)); err != nil {
			return result, err
		}
		result.Notes++
	}
	ordered := make([]string, 0, len(refs))
	for id := range refs {
		ordered = append(ordered, id)
	}
	sort.Strings(ordered)
	for _, id := range ordered {
		path := filepath.Join(s.root, attachmentDir, id)
		if err = guardFile(path, false); err != nil {
			return result, fmt.Errorf("无法读取 %s，未生成不完整的备份：%w", id, err)
		}
		f, e := os.Open(path)
		if e != nil {
			return result, e
		}
		err = add("attachments/"+id, f)
		f.Close()
		if err != nil {
			return result, err
		}
		result.Assets++
	}
	if result.Notes == 0 {
		return result, errors.New("没有可校验的笔记")
	}
	if after, e := readChecked(filepath.Join(s.root, vaultState), maxStateSize); e != nil || !bytes.Equal(oldMeta, after) {
		return result, errors.New("生成备份时笔记库发生变化，请重新备份")
	}
	manifestRaw, err := json.Marshal(manifest)
	if err != nil || len(manifestRaw) > int(backupManifestMax) {
		return result, errors.New("备份清单过大")
	}
	out, err := writer.Create("manifest.json")
	if err != nil {
		return result, err
	}
	if _, err = out.Write(manifestRaw); err != nil {
		return result, err
	}
	if err = writer.Close(); err != nil {
		return result, err
	}
	if err = file.Sync(); err != nil {
		return result, err
	}
	if err = file.Close(); err != nil {
		return result, err
	}
	check, err := verifyArchive(file.Name(), "")
	if err != nil {
		return result, fmt.Errorf("生成后校验失败：%w", err)
	}
	if check.VaultID != result.VaultID || check.Notes != result.Notes || check.Assets != result.Assets {
		return result, errors.New("生成后备份清单不匹配")
	}
	if err = s.verifySnapshot(ids); err != nil {
		return result, err
	}
	result.Bytes = check.Bytes
	prefix := "Inkstone-"
	if automatic {
		prefix = "Inkstone-Auto-"
	}
	target := filepath.Join(folder, prefix+now.Format("20060102-150405")+"-"+strings.TrimPrefix(filepath.Base(file.Name()), ".inkstone-unverified-")+".zip")
	if err = guardFile(target, true); err != nil {
		return result, err
	}
	if _, err = os.Lstat(target); !os.IsNotExist(err) {
		return result, errors.New("同名文件已存在，未覆盖")
	}
	if err = os.Rename(file.Name(), target); err != nil {
		return result, err
	}
	result.Path = target
	return result, nil
}

func writeRestoredFile(path string, data []byte) error {
	if err := saveAtomic(path, data); err != nil {
		return err
	}
	got, err := readChecked(path, int64(len(data)))
	if err != nil || !bytes.Equal(got, data) {
		return errors.New("恢复副本回读校验失败，未切换笔记库")
	}
	return nil
}

// All paths are derived from ID allowlists. ZIP headers are never treated as
// filesystem paths; the content, size, CRC, SHA and set of references are checked.
func verifyArchive(path, stage string) (archiveReceipt, error) {
	var receipt archiveReceipt
	if err := guardFile(path, false); err != nil {
		return receipt, err
	}
	info, err := os.Stat(path)
	if err != nil {
		return receipt, err
	}
	if info.Size() > backupBytes+128<<20 {
		return receipt, errors.New("压缩包超过安全容量")
	}
	receipt.Bytes = info.Size()
	z, err := zip.OpenReader(path)
	if err != nil {
		return receipt, err
	}
	defer z.Close()
	if len(z.File) < 3 || len(z.File) > backupMaxEntries {
		return receipt, errors.New("备份文件数量无效")
	}
	files := map[string]*zip.File{}
	var size int64
	for _, f := range z.File {
		limit := archiveLimit(f.Name)
		if limit < 0 || f.UncompressedSize64 > uint64(limit) || !f.Mode().IsRegular() || files[f.Name] != nil || f.Flags&1 != 0 {
			return receipt, errors.New("ZIP 包含不安全、过大或重复的路径")
		}
		files[f.Name] = f
		size += int64(f.UncompressedSize64)
		if size > backupBytes+backupManifestMax {
			return receipt, errors.New("备份解压容量超限")
		}
	}
	read := func(name string) ([]byte, error) {
		f := files[name]
		if f == nil {
			return nil, errors.New("备份缺少必要项目")
		}
		r, e := f.Open()
		if e != nil {
			return nil, e
		}
		defer r.Close()
		raw, e := io.ReadAll(io.LimitReader(r, int64(f.UncompressedSize64)+1))
		if e != nil {
			return nil, e
		}
		if uint64(len(raw)) != f.UncompressedSize64 {
			return nil, errors.New("备份文件长度错误")
		}
		return raw, nil
	}
	raw, err := read("manifest.json")
	if err != nil {
		return receipt, err
	}
	var manifest archiveManifest
	if json.Unmarshal(raw, &manifest) != nil || manifest.Kind != backupKind || manifest.Version != 2 || !cleanNoteID(manifest.VaultID) || len(manifest.Entries) != len(z.File)-1 {
		return receipt, errors.New("ZIP 不是完整的砚记 v2 备份")
	}
	receipt.History = manifest.History
	receipt.VaultID = manifest.VaultID
	refs := map[string]int64{}
	seen := map[string]bool{}
	dataSizes := map[string]int64{}
	live := map[string]bool{}
	var meta archiveMeta
	var metaBytes []byte
	for _, entry := range manifest.Entries {
		name := entry.Path
		f := files[name]
		if name == "manifest.json" || seen[name] || f == nil || entry.Bytes < 0 || entry.Bytes != int64(f.UncompressedSize64) || len(entry.SHA256) != 64 {
			return receipt, errors.New("备份项目与清单不匹配")
		}
		seen[name] = true
		data, e := read(name)
		if e != nil {
			return receipt, e
		}
		if archiveHash(data) != entry.SHA256 {
			return receipt, errors.New("备份内容哈希与清单不符：" + name)
		}
		var target string
		switch {
		case name == "meta.json":
			metaBytes, meta, e = archiveMetaBytes(data)
			if e != nil {
				return receipt, e
			}
			if meta.VaultID != manifest.VaultID {
				return receipt, errors.New("备份库编号不匹配")
			}
			continue
		case strings.HasPrefix(name, "notes/"):
			id := strings.TrimSuffix(strings.TrimPrefix(name, "notes/"), ".json")
			var trash bool
			data, trash, e = archiveNoteBytes(data, id, manifest.History, refs)
			if e != nil {
				return receipt, e
			}
			if !trash {
				live[id] = true
			}
			target = filepath.Join(stage, noteDir, id+".json")
			receipt.Notes++
		case strings.HasPrefix(name, "attachments/"):
			id := strings.TrimPrefix(name, "attachments/")
			if !strings.HasPrefix(id, entry.SHA256+".") {
				return receipt, errors.New("附件文件名与哈希不符")
			}
			dataSizes[id] = entry.Bytes
			receipt.Assets++
			target = filepath.Join(stage, attachmentDir, id)
		default:
			return receipt, errors.New("未知备份项目")
		}
		if stage != "" {
			if e = writeRestoredFile(target, data); e != nil {
				return receipt, e
			}
		}
	}
	if metaBytes == nil || !live[meta.Current] || len(dataSizes) != len(refs) {
		return receipt, errors.New("备份缺少有效的当前笔记或完整资源")
	}
	for id, n := range refs {
		if size, ok := dataSizes[id]; !ok || n >= 0 && size != n {
			return receipt, fmt.Errorf("缺失或大小不符的资源：%s", id)
		}
	}
	if stage != "" {
		meta.LocalNamespace = "restored-" + archiveHash([]byte(stage))[:24]
		metaBytes, err = json.Marshal(meta)
		if err != nil {
			return receipt, err
		}
		if err = writeRestoredFile(filepath.Join(stage, vaultState), metaBytes); err != nil {
			return receipt, err
		}
		if err = writeRestoredFile(filepath.Join(stage, vaultIdentity), []byte(meta.VaultID+"\n")); err != nil {
			return receipt, err
		}
	}
	return receipt, nil
}

// Restore is intentionally non-destructive: a new path is generated under an
// independently selected parent, never a caller-supplied destination file.
func (s *vaultStore) restoreToNew(path, folder string) (archiveReceipt, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var receipt archiveReceipt
	if err := archiveSafeFolder(s, folder); err != nil {
		return receipt, err
	}
	stage, err := os.MkdirTemp(folder, ".inkstone-restore-")
	if err != nil {
		return receipt, err
	}
	defer os.RemoveAll(stage)
	if err = ensureBlankVault(stage); err != nil {
		return receipt, err
	}
	receipt, err = verifyArchive(path, stage)
	if err != nil {
		return receipt, err
	}
	if err = checkVaultPath(stage); err != nil {
		return receipt, err
	}
	dest := filepath.Join(folder, "Inkstone-Restored-"+strings.TrimPrefix(filepath.Base(stage), ".inkstone-restore-"))
	if _, e := os.Lstat(dest); !os.IsNotExist(e) {
		return receipt, errors.New("恢复目标已存在，未覆盖")
	}
	if err = os.Rename(stage, dest); err != nil {
		return receipt, err
	}
	receipt.Path = dest
	return receipt, nil
}
