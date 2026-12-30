package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
)

const (
	noteDir              = "notes"
	attachmentDir        = "attachments"
	vaultMarker          = ".inkstone-vault"
	vaultState           = ".inkstone-state.json"
	vaultJournal         = ".inkstone-pending.json"
	vaultSignature       = "Inkstone Note Vault v2\n"
	legacyVaultSignature = "Inkstone Note Vault v1\n"
	vaultIdentity        = ".inkstone-vault-id"
	diskRef              = "inkstoneDiskFile"
	maxNoteSize          = 128 * 1024 * 1024
	maxAssetSize         = 64 * 1024 * 1024
	maxStateSize         = 8 * 1024 * 1024
)

var validNoteID = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,79}$`)
var validAsset = regexp.MustCompile(`^[a-f0-9]{64}\.[a-z0-9]{2,6}$`)
var exeReserved = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[0-9]|lpt[0-9])$`)

type vaultAttachmentInfo struct {
	Name string `json:"name"`
	Path string `json:"path"`
}
type vaultLocation struct {
	Root            string                `json:"root"`
	Workspace       string                `json:"workspace"`
	NotesPath       string                `json:"notesPath"`
	AttachmentsPath string                `json:"attachmentsPath"`
	NotePath        string                `json:"notePath,omitempty"`
	Attachments     []vaultAttachmentInfo `json:"attachments"`
}
type vaultStore struct {
	mu                       sync.Mutex
	root, config, configHome string
	cacheScope               string
	// Protected by mu. The hashes describe what this window actually saw,
	// not the possibly different bytes present when a delayed write arrives.
	observed                   vaultBaseline
	listed                     map[string]bool
	known, pinned              bool
	readOnly                   string
	faults                     map[string]vaultIssue
	indexMS, writeMS           float64
	assetReads, assetReadBytes atomic.Int64
	unacked                    *vaultPatch
}
type vaultPatch struct {
	Meta       json.RawMessage   `json:"meta"`
	Notes      []json.RawMessage `json:"notes"`
	BaseSerial uint64            `json:"baseSerial,omitempty"`
	BaseHash   string            `json:"baseHash,omitempty"`
	BaseHashes map[string]string `json:"baseHashes,omitempty"`
}
type vaultIndex struct {
	Meta     json.RawMessage `json:"meta"`
	IDs      []string        `json:"ids"`
	ReadOnly bool            `json:"readOnly"`
	Issues   []vaultIssue    `json:"issues"`
	Source   string          `json:"source"`
	Baseline vaultBaseline   `json:"baseline"`
	CacheID  string          `json:"cacheId"`
}

func checkedPath(path string) error {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return errors.New("笔记库需要本机绝对路径")
	}
	if err := checkLocalVaultVolume(path); err != nil {
		return err
	}
	for p := path; ; p = filepath.Dir(p) {
		st, err := os.Lstat(p)
		if err == nil {
			if st.Mode()&os.ModeSymlink != 0 {
				return errors.New("笔记库路径不能使用符号链接或目录联接")
			}
			if err := rejectVaultReparse(p); err != nil {
				return err
			}
			if p != path && !st.IsDir() {
				return errors.New("笔记库父路径不是文件夹")
			}
		} else if !os.IsNotExist(err) {
			return err
		}
		if filepath.Dir(p) == p {
			break
		}
	}
	return nil
}
func guardDir(path string) error {
	if err := checkedPath(path); err != nil {
		return err
	}
	st, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !st.IsDir() {
		return errors.New("笔记库位置不是文件夹")
	}
	return nil
}
func guardFile(path string, mayMissing bool) error {
	if err := checkedPath(path); err != nil {
		return err
	}
	st, err := os.Lstat(path)
	if mayMissing && os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if !st.Mode().IsRegular() {
		return errors.New("笔记库包含非普通文件")
	}
	return nil
}

var errVaultChangedDuringOpen = errors.New("文件在打开时发生变化，拒绝读取")

func readChecked(path string, limit int64) ([]byte, error) {
	if err := guardFile(path, false); err != nil {
		return nil, err
	}
	before, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	f, err := openVaultSharedRead(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	opened, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if !opened.Mode().IsRegular() || !before.Mode().IsRegular() {
		return nil, errors.New("文件在打开时发生变化，拒绝读取")
	}
	if !os.SameFile(before, opened) {
		return nil, errVaultChangedDuringOpen
	}
	v, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(v)) > limit {
		return nil, errors.New("笔记库中的文件超过大小限制")
	}
	return v, nil
}
func saveAtomic(path string, data []byte) error {
	return replaceChecked(path, data, nil)
}
func replaceChecked(path string, data []byte, finalCheck func() error) error {
	if err := guardFile(path, true); err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err := guardDir(dir); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".inkstone-temp-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	tempInfo, statErr := f.Stat()
	closeErr := f.Close()
	if statErr != nil {
		return statErr
	}
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err := guardFile(path, true); err != nil {
		return err
	}
	if finalCheck != nil {
		if err := finalCheck(); err != nil {
			return err
		}
	}
	tempNow, err := os.Lstat(f.Name())
	if err != nil {
		return err
	}
	if !tempNow.Mode().IsRegular() || !os.SameFile(tempInfo, tempNow) {
		return errDiskConflict
	}
	if err := guardFile(f.Name(), false); err != nil {
		return err
	}
	return atomicVaultRename(f.Name(), path, tempInfo)
}
func openVaultStore(configHome, defaultRoot string) (*vaultStore, error) {
	configHome, defaultRoot = filepath.Clean(configHome), filepath.Clean(defaultRoot)
	if err := guardDir(configHome); err != nil {
		return nil, err
	}
	s := &vaultStore{root: defaultRoot, configHome: configHome, config: filepath.Join(configHome, "vault-location.json")}
	if raw, err := readChecked(s.config, 65536); err == nil {
		var override string
		if json.Unmarshal(raw, &override) != nil || override == "" {
			return nil, errors.New("无法读取笔记库位置配置")
		}
		s.root = filepath.Clean(override)
		if err := s.checkRoot(); err != nil {
			return nil, fmt.Errorf("无法打开已设置的笔记库 %s：%w", s.root, err)
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	} else {
		if err := checkedPath(defaultRoot); err != nil {
			return nil, err
		}
		if err := os.Mkdir(defaultRoot, 0700); err != nil && !os.IsExist(err) {
			return nil, err
		}
		if err := ensureBlankVault(defaultRoot); err != nil {
			return nil, err
		}
	}
	if err := s.loadCacheRoute(); err != nil {
		return nil, err
	}
	return s, nil
}
func checkVaultPath(root string) error {
	if err := guardDir(root); err != nil {
		return err
	}
	raw, err := readChecked(filepath.Join(root, vaultMarker), 256)
	if err != nil {
		return err
	}
	if string(raw) != vaultSignature {
		return errors.New("此目录不是砚记笔记库")
	}
	if err = guardDir(filepath.Join(root, noteDir)); err != nil {
		return err
	}
	return guardDir(filepath.Join(root, attachmentDir))
}
func (s *vaultStore) checkRoot() error { return checkVaultPath(s.root) }
func ensureBlankVault(root string) error {
	if err := guardDir(root); err != nil {
		return err
	}
	if _, err := os.Lstat(filepath.Join(root, vaultMarker)); err == nil {
		return checkVaultPath(root)
	} else if !os.IsNotExist(err) {
		return err
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return err
	}
	if len(entries) > 0 {
		return errors.New("发现同名但非砚记的文件夹，未写入任何笔记")
	}
	if err = os.Mkdir(filepath.Join(root, noteDir), 0700); err != nil {
		return err
	}
	if err = os.Mkdir(filepath.Join(root, attachmentDir), 0700); err != nil {
		os.Remove(filepath.Join(root, noteDir))
		return err
	}
	if err = saveAtomic(filepath.Join(root, vaultMarker), []byte(vaultSignature)); err != nil {
		os.Remove(filepath.Join(root, attachmentDir))
		os.Remove(filepath.Join(root, noteDir))
	}
	return err
}
func cleanNoteID(id string) bool {
	return validNoteID.MatchString(id) && !exeReserved.MatchString(id)
}
func rawNoteID(n json.RawMessage) (string, error) {
	var p struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(n, &p); err != nil || !cleanNoteID(p.ID) {
		return "", errors.New("笔记编号无效")
	}
	return p.ID, nil
}
func validateMeta(m json.RawMessage) error {
	var v struct {
		ID     string `json:"vaultId"`
		Serial uint64 `json:"serial"`
	}
	if len(m) > maxStateSize || json.Unmarshal(m, &v) != nil || !cleanNoteID(v.ID) || v.Serial == 0 || v.Serial >= 1<<53 {
		return errors.New("笔记库索引数据无效")
	}
	return nil
}
func (s *vaultStore) readNote(id string) (json.RawMessage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, err := s.readNoteBytes(id)
	if err != nil {
		return nil, err
	}
	var doc any
	if err = json.Unmarshal(b, &doc); err != nil {
		return nil, err
	}
	if err = s.transform(doc, false, nil); err != nil {
		s.noteFault(id, "asset", "附件缺失或内容校验失败，请执行笔记库健康检查。")
		return nil, err
	}
	return json.Marshal(doc)
}
func (s *vaultStore) info(id string) (vaultLocation, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.checkRoot(); err != nil {
		return vaultLocation{}, err
	}
	location := vaultLocation{Root: s.root, Workspace: s.trashWorkspace(), NotesPath: filepath.Join(s.root, noteDir), AttachmentsPath: filepath.Join(s.root, attachmentDir), Attachments: []vaultAttachmentInfo{}}
	if id == "" {
		return location, nil
	}
	if !cleanNoteID(id) {
		return vaultLocation{}, errors.New("笔记编号无效")
	}
	p := filepath.Join(location.NotesPath, id+".json")
	b, err := readChecked(p, maxNoteSize)
	if os.IsNotExist(err) {
		return location, nil
	}
	if err != nil {
		return vaultLocation{}, err
	}
	var note struct {
		Doc any `json:"doc"`
	}
	if err = json.Unmarshal(b, &note); err != nil {
		return vaultLocation{}, err
	}
	location.NotePath = p
	if err = s.transform(note.Doc, false, &location.Attachments); err != nil {
		return vaultLocation{}, err
	}
	return location, nil
}
func assetType(mime string) string {
	switch strings.ToLower(mime) {
	case "image/jpeg":
		return "jpg"
	case "image/png":
		return "png"
	case "image/gif":
		return "gif"
	case "image/webp":
		return "webp"
	case "image/bmp":
		return "bmp"
	case "image/avif":
		return "avif"
	case "application/pdf":
		return "pdf"
	case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
		return "docx"
	case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
		return "xlsx"
	case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
		return "pptx"
	case "application/msword":
		return "doc"
	case "text/plain":
		return "txt"
	case "text/markdown":
		return "md"
	case "text/csv":
		return "csv"
	case "audio/mpeg":
		return "mp3"
	case "audio/wav":
		return "wav"
	case "video/mp4":
		return "mp4"
	}
	return "bin"
}
func (s *vaultStore) transform(data any, split bool, listing *[]vaultAttachmentInfo) error {
	switch n := data.(type) {
	case []any:
		for _, e := range n {
			if err := s.transform(e, split, listing); err != nil {
				return err
			}
		}
	case map[string]any:
		nodeType, _ := n["type"].(string)
		if attrs, ok := n["attrs"].(map[string]any); ok && (nodeType == "image" || nodeType == "attachment") {
			fld, name := "data", "name"
			mime, _ := attrs["mime"].(string)
			if nodeType == "image" {
				fld, name = "src", "alt"
			}

			if ref, provided := attrs["assetId"]; provided && ref != nil && ref != "" {
				if err := checkRefMetadata(attrs, nodeType == "image"); err != nil {
					return err
				}
				id := ref.(string)
				p := filepath.Join(s.root, attachmentDir, id)
				// A valid hash string alone is not authority: references must
				// be present in this vault, with the declared type and size.
				if err := guardFile(p, false); err != nil {
					return err
				}
				st, err := os.Stat(p)
				if err != nil {
					return err
				}
				if st.Size() != int64(attrs["size"].(float64)) {
					return errors.New("附件原件长度异常，未覆盖笔记")
				}
				if listing != nil {
					label, _ := attrs[name].(string)
					if label == "" {
						label = id
					}
					*listing = append(*listing, vaultAttachmentInfo{Name: label, Path: p})
				}
				if split {
					// Verify the digest before publication, without expanding
					// the note, history, or RPC payload with the binary.
					if err := s.checkAssetSeal(id, st); err != nil {
						return err
					}

				}
			} else if split {
				if _, has := attrs[diskRef]; has {
					return errors.New("笔记内容包含保留的内部附件字段")
				}
				raw, hasData := attrs[fld].(string)
				if raw != "" || nodeType == "attachment" && hasData {
					if nodeType == "image" {
						if !strings.HasPrefix(raw, "data:image/") {
							return nil
						}
						header, payload, ok := strings.Cut(raw, ",")
						if !ok || !strings.HasSuffix(header, ";base64") {
							return errors.New("图片格式无效")
						}
						mime = strings.TrimSuffix(strings.TrimPrefix(header, "data:"), ";base64")
						raw = payload
					}
					if len(raw) > base64.StdEncoding.EncodedLen(maxAssetSize)+4 {
						return errors.New("单个附件不能超过 64 MB")
					}
					decoded, err := base64.StdEncoding.DecodeString(raw)
					if err != nil {
						return errors.New("附件内容编码无效")
					}
					digest := sha256.Sum256(decoded)
					file := hex.EncodeToString(digest[:]) + "." + assetType(mime)
					p := filepath.Join(s.root, attachmentDir, file)
					if old, err := readChecked(p, maxAssetSize); err == nil {
						if !bytes.Equal(old, decoded) {
							return errors.New("同名附件校验不匹配，未覆盖附件")
						}
					} else if !os.IsNotExist(err) {
						return err
					} else if err = saveAtomic(p, decoded); err != nil {
						return err
					}
					delete(attrs, "assetId") // no empty/schema-default second reference on disk
					attrs[diskRef] = file
					if nodeType == "image" {
						attrs["inkstoneDiskMime"] = mime
					}
					delete(attrs, fld)
				}
			} else if file, ok := attrs[diskRef].(string); ok {
				if !validAsset.MatchString(file) {
					return errors.New("笔记中的附件引用无效")
				}
				p := filepath.Join(s.root, attachmentDir, file)
				if listing != nil {
					if err := guardFile(p, false); err != nil {
						return err
					}
					label, _ := attrs[name].(string)
					if label == "" {
						label = file
					}
					*listing = append(*listing, vaultAttachmentInfo{Name: label, Path: p})
				} else {
					decoded, err := readChecked(p, maxAssetSize)
					if err != nil {
						return fmt.Errorf("无法读取附件 %s：%w", file, err)
					}
					digest := sha256.Sum256(decoded)
					if hex.EncodeToString(digest[:]) != strings.Split(file, ".")[0] {
						return errors.New("附件文件校验失败，未自动覆盖")
					}
					raw := base64.StdEncoding.EncodeToString(decoded)
					if nodeType == "image" {
						m, _ := attrs["inkstoneDiskMime"].(string)
						if !strings.HasPrefix(m, "image/") || strings.ContainsAny(m, ";\r\n,") {
							return errors.New("图片类型无效")
						}
						raw = "data:" + m + ";base64," + raw
					}
					attrs[fld] = raw
					delete(attrs, diskRef)
					delete(attrs, "inkstoneDiskMime")
				}
			}
		}
		for k, e := range n {
			if k == "attrs" {
				continue
			}
			if err := s.transform(e, split, listing); err != nil {
				return err
			}
		}
	}
	return nil
}
func containsPath(root, child string) bool {
	rel, err := filepath.Rel(root, child)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}
func (s *vaultStore) relocate(path string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.checkRoot(); err != nil {
		return err
	}
	release, err := s.writer()
	if err != nil {
		return err
	}
	defer release()
	if err := s.replay(); err != nil {
		return err
	}
	ids, err := s.snapshotIDs()
	if err != nil {
		return err
	}
	path = filepath.Clean(path)
	if containsPath(s.root, path) || containsPath(path, s.root) ||
		containsPath(s.configHome, path) || containsPath(path, s.configHome) {
		return errors.New("请选择独立的空文件夹，不能位于当前笔记库或程序数据目录内")
	}
	if err := guardDir(path); err != nil {
		return err
	}
	entries, err := os.ReadDir(path)
	if err != nil {
		return err
	}
	if len(entries) > 0 {
		return errors.New("目标文件夹必须为空，未覆盖任何已有文件")
	}
	stage, err := os.MkdirTemp(path, ".inkstone-move-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	if err = ensureBlankVault(stage); err != nil {
		return err
	}
	copyOne := func(src, dst string, max int64) error {
		var raw []byte
		var err error
		if filepath.Dir(src) == filepath.Join(s.root, noteDir) {
			id := strings.TrimSuffix(filepath.Base(src), ".json")
			raw, err = s.readNoteBytes(id)
		} else {
			raw, err = readChecked(src, max)
		}
		if err != nil {
			return err
		}
		if err = saveAtomic(dst, raw); err != nil {
			return err
		}
		check, err := readChecked(dst, max)
		if err != nil {
			return err
		}
		if !bytes.Equal(raw, check) {
			return errors.New("复制后文件校验失败")
		}
		return nil
	}
	for _, dir := range []string{noteDir, attachmentDir} {
		list, err := os.ReadDir(filepath.Join(s.root, dir))
		if err != nil {
			return err
		}
		for _, entry := range list {
			nm := entry.Name()
			if dir == noteDir && (!strings.HasSuffix(nm, ".json") || !cleanNoteID(strings.TrimSuffix(nm, ".json"))) {
				continue
			}
			if dir == attachmentDir && !validAsset.MatchString(nm) {
				continue
			}
			limit := int64(maxNoteSize)
			if dir == attachmentDir {
				limit = maxAssetSize
			}
			if err = copyOne(filepath.Join(s.root, dir, nm), filepath.Join(stage, dir, nm), limit); err != nil {
				return err
			}
		}
	}
	names := []string{noteDir, attachmentDir, vaultMarker}
	if err = copyOne(filepath.Join(s.root, vaultIdentity), filepath.Join(stage, vaultIdentity), 256); err == nil {
		names = append(names, vaultIdentity)
	} else if !os.IsNotExist(err) {
		return err
	}
	if err = copyOne(filepath.Join(s.root, vaultState), filepath.Join(stage, vaultState), maxStateSize); err == nil {
		names = append(names, vaultState)
	} else if !os.IsNotExist(err) {
		return err
	}
	// A byte-for-byte copy of a damaged vault is not a safe new default.
	// Audit the staged copy, including originals referenced only by history.
	replica := &vaultStore{root: stage, known: s.known, pinned: s.pinned, observed: s.observed, listed: s.listed}
	report, err := replica.health()
	if err != nil || report.ReadOnly || len(report.Issues) != 0 || report.NoteCount != len(ids) {
		return errors.New("迁移副本存在缺失或异常的笔记、附件或历史，未切换笔记库。请执行只读健康检查")
	}
	if err = s.verifySnapshot(ids); err != nil {
		return err
	}
	// Install the copy without overwriting existing entries. Never delete source.
	moved := []string{}
	for _, name := range names {
		dst := filepath.Join(path, name)
		if _, err = os.Lstat(dst); !os.IsNotExist(err) {
			err = errors.New("目标文件夹已发生变化，未切换笔记库")
			break
		}
		if err = os.Rename(filepath.Join(stage, name), dst); err != nil {
			break
		}
		moved = append(moved, name)
	}
	if err == nil {
		err = checkVaultPath(path)
	}
	if err == nil {
		var raw []byte
		raw, err = json.Marshal(path)
		if err == nil {
			err = s.routeMove(path, raw)
		}
	}
	if err != nil {
		for _, name := range moved {
			_ = os.Rename(filepath.Join(path, name), filepath.Join(stage, name))
		}
		return err
	}
	s.root = path
	return nil
}
