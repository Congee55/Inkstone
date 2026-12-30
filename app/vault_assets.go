package main

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// The renderer receives a content identifier, never a path. Keep the extension
// mapping used by 0.2.x, including ".bin" for formats with no native extension.
const (
	assetPart = assetChunkSize
)

var assetMIME = regexp.MustCompile(`^[[:alnum:]_.+-]+/[[:alnum:]_.+-]+$`)
var assetImageMIME = regexp.MustCompile(`^image/(png|jpeg|gif|webp)$`)

func validateAsset(id, mime string, size int, image bool) error {
	if !validAsset.MatchString(id) || !assetMIME.MatchString(mime) || len(mime) >= 160 || !strings.HasSuffix(id, "."+assetType(mime)) {
		return errors.New("附件引用、类型或文件名无效")
	}
	if image && !assetImageMIME.MatchString(mime) {
		return errors.New("图片类型无效")
	}
	if size < 0 || image && size > assetImageLimit || !image && size > assetFileLimit {
		return errors.New("附件大小超出允许范围")
	}
	return nil
}
func verifyAsset(id string, raw []byte) error {
	if !validAsset.MatchString(id) || len(raw) > maxAssetSize {
		return errors.New("附件引用无效或超过大小限制")
	}
	d := sha256.Sum256(raw)
	if hex.EncodeToString(d[:]) != id[:64] {
		return errors.New("附件文件校验失败，不会覆盖原件")
	}
	return nil
}

// Internal helpers: callers hold s.mu. Neither accepts a path from JS.
func (s *vaultStore) readAsset(id string) ([]byte, error) {
	if !validAsset.MatchString(id) {
		return nil, errors.New("附件编号无效")
	}
	b, err := readChecked(filepath.Join(s.root, attachmentDir, id), maxAssetSize)
	if err != nil {
		return nil, fmt.Errorf("无法读取附件 %s：%w", id, err)
	}
	s.assetReads.Add(1)
	s.assetReadBytes.Add(int64(len(b)))
	if err := verifyAsset(id, b); err != nil {
		return nil, fmt.Errorf("附件 %s：%w", id, err)
	}
	return b, nil
}
func (s *vaultStore) putAsset(id string, raw []byte) error {
	if err := verifyAsset(id, raw); err != nil {
		return err
	}
	p := filepath.Join(s.root, attachmentDir, id)
	if _, err := os.Lstat(p); err == nil {
		_, err = s.readAsset(id)
		return err
	} else if !os.IsNotExist(err) {
		return err
	}
	if err := saveAtomic(p, raw); err != nil {
		return err
	}
	// Never commit a reference to a truncated or unverified original.
	_, err := s.readAsset(id)
	return err
}

// Convert only trusted files from the active vault, not external input. Don't
// hydrate any binary; old images lacked a size, so stat only those images.
func (s *vaultStore) materializeNote(b []byte) (json.RawMessage, error) {
	var n any
	if err := json.Unmarshal(b, &n); err != nil {
		return nil, err
	}
	var walk func(any) error
	walk = func(v any) error {
		switch x := v.(type) {
		case []any:
			for _, e := range x {
				if err := walk(e); err != nil {
					return err
				}
			}
		case map[string]any:
			if x["type"] == "image" || x["type"] == "attachment" {
				a, ok := x["attrs"].(map[string]any)
				if !ok {
					return errors.New("附件属性无效")
				}
				if id, ok := a[diskRef].(string); ok {
					if !validAsset.MatchString(id) {
						return errors.New("旧附件引用无效")
					}
					if other, has := a["assetId"]; has && other != nil {
						return errors.New("附件引用重复")
					}
					// Older image nodes serialized the schema default assetId:null next to the
					// packed local reference. It is not another ID. Verify the actual original
					// before admitting this legacy form, without rewriting the note on open.
					if _, hadNull := a["assetId"]; hadNull {
						p := filepath.Join(s.root, attachmentDir, id)
						if err := guardFile(p, false); err != nil {
							return err
						}
						st, err := os.Stat(p)
						if err != nil {
							return err
						}
						if st.Size() > maxAssetSize {
							return errors.New("oversized legacy asset")
						}
						if size, ok := a["size"].(float64); ok && size != float64(st.Size()) {
							return errors.New("legacy asset size mismatch")
						}
						if err = s.checkAssetSeal(id, st); err != nil {
							return err
						}
					}
					a["assetId"] = id
					delete(a, diskRef)
					if x["type"] == "image" {
						a["mime"] = a["inkstoneDiskMime"]
						delete(a, "inkstoneDiskMime")
					}
					if _, ok := a["size"].(float64); !ok {
						p := filepath.Join(s.root, attachmentDir, id)
						if err := guardFile(p, false); err != nil {
							return fmt.Errorf("附件 %s 无法定位：%w", id, err)
						}
						st, err := os.Stat(p)
						if err != nil {
							return err
						}
						a["size"] = float64(st.Size())
					}
				}
				if _, ok := a["assetId"].(string); ok {
					if err := checkRefMetadata(a, x["type"] == "image"); err != nil {
						return err
					}
				}
			}
			for k, e := range x {
				if k != "attrs" {
					if err := walk(e); err != nil {
						return err
					}
				}
			}
		}
		return nil
	}
	if err := walk(n); err != nil {
		return nil, err
	}
	return json.Marshal(n)
}

func checkRefMetadata(a map[string]any, image bool) error {
	id, _ := a["assetId"].(string)
	mime, _ := a["mime"].(string)
	size, ok := a["size"].(float64)
	if !ok || size != float64(int(size)) {
		return errors.New("附件长度无效")
	}
	for _, key := range []string{diskRef, "inkstoneDiskMime", "src", "data"} {
		if v, has := a[key]; has && v != nil && v != "" {
			return errors.New("附件引用不能同时嵌入原件或包含保留字段")
		}
	}
	return validateAsset(id, mime, int(size), image)
}

// Every transfer is scoped to one vault. A new reference is returned only
// after its complete payload has passed validation and atomic write/readback.
type assetRequest struct {
	Op      string `json:"op"`
	VaultID string `json:"vaultId"`
	ID      string `json:"assetId"`
	MIME    string `json:"mime"`
	Image   bool   `json:"image"`
	Size    int    `json:"size"`
	Offset  int    `json:"offset"`
	Data    string `json:"data"`
}
type assetTransfer struct {
	data  []byte
	timer *time.Timer
}
type assetBridge struct {
	mu       sync.Mutex
	sessions map[string]*assetTransfer
	root     string
}

func (b *assetBridge) call(s *vaultStore, q assetRequest) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := validateAsset(q.ID, q.MIME, q.Size, q.Image); err != nil {
		return "", err
	}
	if !cleanNoteID(q.VaultID) {
		return "", errors.New("笔记库标识无效")
	}
	if s.readOnly != "" {
		// The damaged metadata does not get to choose a directory or identity.
		// A rescue capability identifies only the already open local root.
		if (q.Op != "read" && q.Op != "release") || q.VaultID != "rescue-"+s.cacheID() {
			return "", errVaultRescue
		}
		if err := guardDir(s.root); err != nil {
			return "", err
		}
		if err := guardDir(filepath.Join(s.root, attachmentDir)); err != nil {
			return "", err
		}
	} else {
		if err := s.checkRoot(); err != nil {
			return "", err
		}
		meta, err := readChecked(filepath.Join(s.root, vaultState), maxStateSize)
		if err != nil {
			return "", err
		}
		var identity vaultVersion
		if json.Unmarshal(meta, &identity) != nil || identity.ID != q.VaultID {
			return "", errors.New("当前笔记库已变化，未访问附件")
		}
	}
	if q.Offset < 0 || q.Offset > q.Size {
		return "", errors.New("附件范围无效")
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.root != s.root || b.sessions == nil {
		b.root = s.root
		b.sessions = make(map[string]*assetTransfer)
	}
	key := q.VaultID + ":" + q.Op + ":" + q.ID
	if q.Op == "release" {
		delete(b.sessions, q.VaultID+":read:"+q.ID)
		delete(b.sessions, q.VaultID+":put:"+q.ID)
		return "", nil
	}
	if q.Op != "put" && q.Op != "read" {
		return "", errors.New("未知资源请求")
	}
	t, ok := b.sessions[key]
	if q.Offset == 0 {
		if !ok && len(b.sessions) >= 12 {
			return "", errors.New("同时处理的附件过多，请稍后重试")
		}
		t = &assetTransfer{}
		if q.Op == "read" {
			raw, err := s.readAsset(q.ID)
			if err != nil {
				return "", err
			}
			if len(raw) != q.Size {
				return "", errors.New("附件原件与引用的长度不同")
			}
			t.data = raw
		}
	} else if !ok {
		return "", errors.New("附件传输已过期，请重新读取")
	}
	keep := func() {
		b.sessions[key] = t
		if t.timer != nil {
			t.timer.Stop()
		}
		var timer *time.Timer
		timer = time.AfterFunc(30*time.Second, func() {
			b.mu.Lock()
			defer b.mu.Unlock()
			if b.sessions[key] == t && t.timer == timer {
				delete(b.sessions, key)
			}
		})
		t.timer = timer
	}
	release := func() {
		if t.timer != nil {
			t.timer.Stop()
		}
		delete(b.sessions, key)
	}
	if q.Op == "read" {
		if len(t.data) != q.Size {
			return "", errors.New("读取期间附件引用已变化")
		}
		end := min(q.Size, q.Offset+assetPart)
		if end == q.Size {
			release()
		} else {
			keep()
		}
		return base64.StdEncoding.EncodeToString(t.data[q.Offset:end]), nil
	}
	if len(t.data) != q.Offset || len(q.Data) > base64.StdEncoding.EncodedLen(assetPart) {
		return "", errors.New("附件分片越界或重复")
	}
	fragment, err := base64.StdEncoding.Strict().DecodeString(q.Data)
	if err != nil || len(fragment) != min(q.Size-q.Offset, assetPart) {
		return "", errors.New("附件分片长度或编码不符")
	}
	t.data = append(t.data, fragment...)
	if len(t.data) < q.Size {
		keep()
		return "", nil
	}
	release()
	if err := s.checkAssetWrite(); err != nil {
		return "", err
	}
	if err := s.putAsset(q.ID, t.data); err != nil {
		return "", err
	}
	return q.ID, nil
}

// Since assets are immutable, once a file has been checked we may reuse that
// verification during a typing burst, while its OS identity, size and mtime
// remain equal. Preview, backup and sync always rehash the actual bytes.
type assetSealCache struct {
	mu      sync.Mutex
	entries map[string]os.FileInfo
}

var assetSeals = assetSealCache{entries: map[string]os.FileInfo{}}

func (s *vaultStore) checkAssetSeal(id string, st os.FileInfo) error {
	p := filepath.Join(s.root, attachmentDir, id)
	assetSeals.mu.Lock()
	prior := assetSeals.entries[p]
	assetSeals.mu.Unlock()
	if prior != nil && os.SameFile(prior, st) && prior.ModTime().Equal(st.ModTime()) && prior.Size() == st.Size() {
		return nil
	}
	if _, err := s.readAsset(id); err != nil {
		return err
	}
	assetSeals.mu.Lock()
	if len(assetSeals.entries) >= 4096 {
		assetSeals.entries = map[string]os.FileInfo{}
	}
	assetSeals.entries[p] = st
	assetSeals.mu.Unlock()
	return nil
}
