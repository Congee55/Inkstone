package main

// A v1 directory is always a source, never a v2 write target. Migration
// records the generated destination outside that directory. The location
// pointer is the final commit, after the copy has been read back and checked.
import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const migrationFile = "v1-migration.json"

type migrationProgress struct {
	Source   string `json:"source"`
	Stage    string `json:"stage"`
	Digest   string `json:"digest"`
	Copied   int    `json:"copied"`
	Total    int    `json:"total"`
	Verified bool   `json:"verified"`
}
type migrationEntry struct {
	path  string
	bytes int64
	hash  string
}

func migrationInventory(source string) ([]migrationEntry, string, error) {
	if err := guardDir(source); err != nil {
		return nil, "", err
	}
	sig, err := readChecked(filepath.Join(source, vaultMarker), 256)
	if err != nil || string(sig) != legacyVaultSignature {
		return nil, "", errors.New("无法核实旧库标记")
	}
	var files []migrationEntry
	add := func(relative string, limit int64, optional bool) error {
		p := filepath.Join(source, relative)
		if err := guardFile(p, false); err != nil {
			if optional && os.IsNotExist(err) {
				return nil
			}
			return err
		}
		file, err := os.Open(p)
		if err != nil {
			return err
		}
		defer file.Close()
		sum := sha256.New()
		size, err := io.Copy(sum, io.LimitReader(file, limit+1))
		if err != nil {
			return err
		}
		if size > limit {
			return errors.New("原文件过大，无法安全迁移")
		}
		hash := hex.EncodeToString(sum.Sum(nil))
		if filepath.Dir(relative) == attachmentDir && !strings.HasPrefix(filepath.Base(relative), hash+".") {
			return errors.New("旧库附件哈希不匹配")
		}
		files = append(files, migrationEntry{relative, size, hash})
		return nil
	}
	for _, dir := range []string{attachmentDir, noteDir} {
		base := filepath.Join(source, dir)
		if err := guardDir(base); err != nil {
			return nil, "", err
		}
		children, err := os.ReadDir(base)
		if err != nil {
			return nil, "", err
		}
		for _, e := range children {
			name := e.Name()
			limit := int64(maxNoteSize)
			if dir == attachmentDir {
				if !validAsset.MatchString(name) {
					continue
				}
				limit = maxAssetSize
			} else if strings.HasPrefix(name, ".inkstone-clearing-") && cleanNoteID(strings.TrimPrefix(name, ".inkstone-clearing-")) {
				// Keep staged delete files alongside the copied journal.
			} else if strings.HasSuffix(name, ".json") {
				if !cleanNoteID(strings.TrimSuffix(name, ".json")) {
					return nil, "", errors.New("旧库存在无法识别的笔记编号")
				}
			} else {
				continue
			}
			if err = add(filepath.Join(dir, name), limit, false); err != nil {
				return nil, "", err
			}
		}
	}
	if err = add(vaultState, maxStateSize, true); err != nil {
		return nil, "", err
	}
	if err = add(vaultJournal, maxNoteSize, true); err != nil {
		return nil, "", err
	}
	sort.Slice(files, func(i, j int) bool { return files[i].path < files[j].path })
	h := sha256.New()
	for _, f := range files {
		fmt.Fprintf(h, "%s\x00%d\x00%s\n", f.path, f.bytes, f.hash)
	}
	return files, hex.EncodeToString(h.Sum(nil)), nil
}

func verifyMigrationCopy(stage string) error {
	store := &vaultStore{root: stage}
	if err := checkVaultPath(stage); err != nil {
		return err
	}
	if err := store.replay(); err != nil {
		return fmt.Errorf("试迁移日志不能安全恢复：%w", err)
	}
	raw, err := readChecked(filepath.Join(stage, vaultState), maxStateSize)
	if err != nil {
		return err
	}
	if err = validateMeta(raw); err != nil {
		return err
	}
	var meta archiveMeta
	if err = json.Unmarshal(raw, &meta); err != nil {
		return err
	}
	if !cleanNoteID(meta.Current) {
		return errors.New("旧库没有有效的当前笔记")
	}
	refs := map[string]int64{}
	all, err := os.ReadDir(filepath.Join(stage, noteDir))
	if err != nil {
		return err
	}
	active := false
	for _, entry := range all {
		name := entry.Name()
		if strings.HasPrefix(name, ".inkstone-clearing-") {
			return errors.New("旧库的回收站清理记录不完整")
		}
		if !strings.HasSuffix(name, ".json") {
			continue
		}
		path := filepath.Join(stage, noteDir, name)
		b, err := readChecked(path, maxNoteSize)
		if err != nil {
			return err
		}
		id := strings.TrimSuffix(name, ".json")
		doc, err := store.materializeNote(b)
		if err != nil {
			return err
		}
		_, trash, err := archiveNoteBytes(doc, id, true, refs)
		if err != nil {
			return err
		}
		if id == meta.Current && !trash {
			active = true
		}
		// The content tree, tags and snapshots are untouched except for replacing
		// reserved v1 attachment references with validated public identifiers.
		if !bytes.Equal(b, doc) {
			if err = saveAtomic(path, doc); err != nil {
				return err
			}
			result, e := readChecked(path, maxNoteSize)
			if e != nil || !bytes.Equal(result, doc) {
				return errors.New("笔记复制后校验失败")
			}
		}
	}
	if !active {
		return errors.New("无法验证当前笔记，未切换到副本")
	}
	for id, size := range refs {
		raw, err := store.readAsset(id)
		if err != nil || size >= 0 && int64(len(raw)) != size {
			return fmt.Errorf("附件 %s 缺失或损坏", id)
		}
	}
	return saveAtomic(filepath.Join(stage, vaultIdentity), []byte(meta.VaultID+"\n"))
}

func migrateLegacyVault(config, source string, checkpoint func(int) error) (string, error) {
	files, digest, err := migrationInventory(source)
	if err != nil {
		return "", err
	}
	if len(files) == 0 {
		return "", errors.New("旧库没有待迁移内容，请先从旧版检查缓存")
	}
	if len(files) > backupMaxEntries {
		return "", errors.New("旧库文件数超过安全限额")
	}
	dir := filepath.Dir(source)
	var state migrationProgress
	journal := filepath.Join(config, migrationFile)
	if data, e := readChecked(journal, 65536); e == nil {
		if json.Unmarshal(data, &state) != nil || state.Source != source || filepath.Dir(state.Stage) != dir || !strings.HasPrefix(filepath.Base(state.Stage), "Inkstone-v2-") {
			return "", errors.New("上次试迁移记录与本次来源不符，未覆盖")
		}
		if state.Digest != digest {
			// External edits invalidate a stage. Keep it untouched and create a new one.
			state = migrationProgress{}
		} else if err = checkVaultPath(state.Stage); err != nil {
			return "", errors.New("试迁移副本不完整，未覆盖")
		}
	} else if !os.IsNotExist(e) {
		return "", e
	}
	save := func() error {
		data, err := json.Marshal(state)
		if err != nil {
			return err
		}
		return saveAtomic(journal, data)
	}
	var need, largest int64
	for _, entry := range files {
		if entry.bytes > largest {
			largest = entry.bytes
		}
		need += entry.bytes
		if state.Stage != "" {
			b, e := readChecked(filepath.Join(state.Stage, entry.path), entry.bytes)
			if e == nil && archiveHash(b) == entry.hash {
				need -= entry.bytes
			} else if !os.IsNotExist(e) {
				// An edited or partially converted destination is not a resumable
				// byte copy. Never overwrite user data or rewind this stage.
				return "", errors.New("试迁移副本已变化，保留源和副本，请核对后重新迁移")
			}
		}
	}
	free, err := migrationFreeSpace(dir)
	if err != nil {
		return "", err
	}
	if free < uint64(need+largest+8*1024*1024) {
		return "", errors.New("没有足够空间创建独立副本，旧库未更改")
	}
	if state.Stage == "" {
		stage, err := os.MkdirTemp(dir, "Inkstone-v2-")
		if err != nil {
			return "", err
		}
		if err = ensureBlankVault(stage); err != nil {
			return "", err
		}
		state = migrationProgress{Source: source, Digest: digest, Stage: stage, Total: len(files)}
		if err = save(); err != nil {
			return "", err
		}
	}
	expected := map[string]bool{}
	for _, entry := range files {
		expected[entry.path] = true
	}
	for _, dir := range []string{noteDir, attachmentDir} {
		children, e := os.ReadDir(filepath.Join(state.Stage, dir))
		if e != nil {
			return "", e
		}
		for _, child := range children {
			if !expected[filepath.Join(dir, child.Name())] {
				// Never merge an unknown or hand-edited destination into an upgrade.
				// On interruption during journal replay it is safe to re-create a new copy.
				return "", errors.New("试迁移目标出现未登记内容，请保留副本后重新核对")
			}
		}
	}
	for i, f := range files {
		p := filepath.Join(state.Stage, f.path)
		if b, e := readChecked(p, f.bytes); e != nil || archiveHash(b) != f.hash {
			if !os.IsNotExist(e) {
				return "", errors.New("试迁移副本在复制期间已改变，未覆盖")
			}
			raw, err := readChecked(filepath.Join(source, f.path), f.bytes)
			if err != nil || archiveHash(raw) != f.hash {
				return "", errors.New("迁移期间旧库已变化，请先关闭旧版再重试")
			}
			if err = saveAtomic(p, raw); err != nil {
				return "", err
			}
			verify, e := readChecked(p, f.bytes)
			if e != nil || archiveHash(verify) != f.hash {
				return "", errors.New("迁移副本哈希不匹配")
			}
		}
		state.Copied = i + 1
		if i%32 == 0 || i+1 == len(files) || checkpoint != nil {
			if err = save(); err != nil {
				return "", err
			}
		}
		if checkpoint != nil {
			if err = checkpoint(state.Copied); err != nil {
				return "", err
			}
		}
	}
	if err = verifyMigrationCopy(state.Stage); err != nil {
		return "", err
	}
	if _, latest, e := migrationInventory(source); e != nil || latest != digest {
		return "", errors.New("迁移期间旧库已变化，未切换")
	}
	state.Verified = true
	if err = save(); err != nil {
		return "", err
	}
	return state.Stage, nil
}

func openV2VaultStore(configHome, defaultRoot string) (*vaultStore, error) {
	configHome = filepath.Clean(configHome)
	if err := guardDir(configHome); err != nil {
		return nil, err
	}
	config := filepath.Join(configHome, "v2")
	if err := checkedPath(config); err != nil {
		return nil, err
	}
	if err := os.Mkdir(config, 0700); err != nil && !os.IsExist(err) {
		return nil, err
	}
	if err := guardDir(config); err != nil {
		return nil, err
	}
	pointer := filepath.Join(config, "vault-location.json")
	fresh := filepath.Join(config, "Vault")
	if raw, e := readChecked(pointer, 65536); e == nil {
		var actual string
		if json.Unmarshal(raw, &actual) != nil || !filepath.IsAbs(actual) || filepath.Clean(actual) != actual {
			return nil, errors.New("二代笔记库位置无效，没有切换到空库")
		}
		store, err := openVaultStore(config, fresh)
		if err != nil {
			return openRescueVault(config, actual, "笔记库身份或路径无法核实。请保留原目录并检查恢复清单。")
		}
		return store, nil
	} else if !os.IsNotExist(e) {
		return nil, e
	}
	// Moved and restored vaults may leave an entirely valid, but stale,
	// default directory. Never replace a lost location pointer with that
	// directory (or create a new blank library) just because it still opens.
	for _, record := range []string{cacheRouteFile, "previous-vault.json"} {
		if _, err := os.Lstat(filepath.Join(config, record)); err == nil {
			return nil, errors.New("当前笔记库的位置记录缺失。已停止自动切换，避免写回旧副本。请保留原目录并恢复 v2/vault-location.json")
		} else if !os.IsNotExist(err) {
			return nil, err
		}
	}
	// A missing pointer must never silently rewind a previously committed v2 vault.
	if b, e := readChecked(filepath.Join(config, migrationFile), 65536); e == nil {
		var old migrationProgress
		if json.Unmarshal(b, &old) != nil {
			return nil, errors.New("无法读取试迁移记录")
		}
		if old.Verified {
			return openRescueVault(config, old.Stage, "已验证副本的位置指针缺失，未重新迁移或覆盖旧内容。")
		}
	} else if !os.IsNotExist(e) {
		return nil, e
	}
	source := filepath.Clean(defaultRoot)
	explicit := false
	if data, e := readChecked(filepath.Join(configHome, "vault-location.json"), 65536); e == nil {
		if json.Unmarshal(data, &source) != nil || !filepath.IsAbs(source) || filepath.Clean(source) != source {
			return nil, errors.New("旧版库位置无效，未创建空库")
		}
		explicit = true
	} else if !os.IsNotExist(e) {
		return nil, e
	}
	if _, e := os.Lstat(source); os.IsNotExist(e) && !explicit {
		s, err := openVaultStore(config, fresh)
		if err != nil {
			return nil, err
		}
		data, _ := json.Marshal(s.root)
		if err = saveAtomic(pointer, data); err != nil {
			return nil, err
		}
		return s, nil
	}
	if err := guardDir(source); err != nil {
		return nil, err
	}
	stage, err := migrateLegacyVault(config, source, nil)
	if err != nil {
		reason := "旧版副本校验未通过，原库未修改。"
		if strings.Contains(err.Error(), "空间") {
			reason = "创建旧库独立副本的可用空间不足，原库未修改。"
		}
		return openRescueVault(config, source, reason)
	}
	data, _ := json.Marshal(stage)
	if err = saveAtomic(pointer, data); err != nil {
		return nil, err
	}
	return openVaultStore(config, fresh)
}
