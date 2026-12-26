package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"time"
)

// Rotation is receipt-based. Never glob a user's directory or act on a file
// that merely resembles one created by the scheduler.
type scheduledFile struct {
	Name string `json:"name"`
	Hash string `json:"hash"`
}
type archivePolicy struct {
	Enabled bool            `json:"enabled"`
	Dir     string          `json:"dir"`
	Hours   int             `json:"hours"`
	Keep    int             `json:"keep"`
	History bool            `json:"history"`
	Last    int64           `json:"last"`
	VaultID string          `json:"vaultId"`
	Files   []scheduledFile `json:"files,omitempty"`
}

var autoFileName = regexp.MustCompile(`^Inkstone-Auto-[0-9]{8}-[0-9]{6}-[0-9]{1,20}\.zip$`)

func archiveFileHash(path string) (string, error) {
	if err := guardFile(path, false); err != nil {
		return "", err
	}
	f, e := os.Open(path)
	if e != nil {
		return "", e
	}
	defer f.Close()
	h := sha256.New()
	const cap = backupBytes + (128 << 20)
	n, e := io.Copy(h, io.LimitReader(f, cap+1))
	if e != nil {
		return "", e
	}
	if n > cap {
		return "", errors.New("备份文件超过容量限制")
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
func (s *vaultStore) backupPolicyIdentity() (string, string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := readChecked(filepath.Join(s.root, vaultState), maxStateSize)
	if err != nil {
		return "", "", err
	}
	var m struct {
		VaultID string `json:"vaultId"`
	}
	if validateMeta(data) != nil || json.Unmarshal(data, &m) != nil {
		return "", "", errors.New("无法核实当前库身份，未运行自动备份")
	}
	return filepath.Join(s.configHome, "backup-"+s.cacheID()+".json"), m.VaultID, nil
}
func (s *vaultStore) backupPolicy() (archivePolicy, error) {
	file, id, err := s.backupPolicyIdentity()
	if err != nil {
		return archivePolicy{}, err
	}
	p := archivePolicy{VaultID: id, Hours: 1, Keep: 7, History: true}
	b, e := readChecked(file, 1<<20)
	if os.IsNotExist(e) {
		return p, nil
	}
	if e != nil {
		return archivePolicy{}, e
	}
	if json.Unmarshal(b, &p) != nil || p.VaultID != id || p.Hours < 1 || p.Hours > 720 || p.Keep < 1 || p.Keep > 100 {
		return archivePolicy{}, errors.New("自动备份配置已失效，请重新选择目录")
	}
	return p, nil
}
func (s *vaultStore) saveBackupPolicy(p archivePolicy) error {
	file, id, err := s.backupPolicyIdentity()
	if err != nil {
		return err
	}
	if id != p.VaultID || p.Hours < 1 || p.Hours > 720 || p.Keep < 1 || p.Keep > 100 {
		return errors.New("备份间隔为 1–720 小时，保留 1–100 份")
	}
	if p.Enabled {
		if err = archiveSafeFolder(s, p.Dir); err != nil {
			return err
		}
	}
	data, err := json.Marshal(p)
	if err != nil {
		return err
	}
	return saveAtomic(file, data)
}
func (s *vaultStore) configureBackups(enabled bool, selected string, hours, keep int, history bool) (archivePolicy, error) {
	p, err := s.backupPolicy()
	if err != nil {
		return p, err
	}
	if selected != "" && p.Dir != selected {
		p.Dir = selected
		p.Files = nil
		p.Last = 0
	}
	p.Enabled = enabled
	p.Hours = hours
	p.Keep = keep
	p.History = history
	return p, s.saveBackupPolicy(p)
}
func (s *vaultStore) runScheduledBackup(now time.Time) (archiveReceipt, error) {
	return s.l30attempt(now, false)
}
func (s *vaultStore) legacyScheduledZIP(now time.Time) (archiveReceipt, error) {
	p, e := s.backupPolicy()
	if e != nil {
		return archiveReceipt{}, e
	}
	if !p.Enabled || p.Last > 0 && now.Before(time.UnixMilli(p.Last).Add(time.Duration(p.Hours)*time.Hour)) {
		return archiveReceipt{}, nil
	}
	created, e := s.archiveTo(p.Dir, p.History, true)
	if e != nil {
		return archiveReceipt{}, e
	}
	if created.VaultID != p.VaultID {
		return archiveReceipt{}, errors.New("库身份发生变化，未轮换旧备份")
	}
	fingerprint, e := archiveFileHash(created.Path)
	if e != nil {
		return archiveReceipt{}, e
	}
	p.Files = append(p.Files, scheduledFile{Name: filepath.Base(created.Path), Hash: fingerprint})
	p.Last = now.UnixMilli()
	// Persist the receipt first. A failed receipt write or a failed validation
	// leaves all previously verified backups in place.
	if e = s.saveBackupPolicy(p); e != nil {
		return archiveReceipt{}, e
	}
	if len(p.Files) > p.Keep {
		cut := len(p.Files) - p.Keep
		for _, f := range p.Files[:cut] {
			if !autoFileName.MatchString(f.Name) || f.Name == filepath.Base(created.Path) {
				continue
			}
			old := filepath.Join(p.Dir, f.Name)
			got, err := archiveFileHash(old)
			if err != nil || got != f.Hash {
				continue
			}
			if check, err := verifyArchive(old, ""); err != nil || check.VaultID != p.VaultID {
				continue
			}
			if err = os.Remove(old); err != nil {
				return created, errors.New("新备份已验证，旧备份无法轮换，已保留")
			}
		}
		p.Files = p.Files[cut:]
		if err := s.saveBackupPolicy(p); err != nil {
			return created, err
		}
	}
	return created, nil
}

// A restored library is never activated until the human selects it. This
// pointer changes the next start only; it does not redirect queued edits.
func (s *vaultStore) useRestored(path string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := checkVaultPath(path); err != nil {
		return err
	}
	// Activation can happen long after a ZIP was verified, or the user
	// may have picked an existing directory. Re-check it without replaying a
	// pending journal or touching the active vault's cache/observations.
	candidate := &vaultStore{root: path, pinned: true}
	release, e := candidate.writer()
	if e != nil {
		return e
	}
	defer release()
	raw, e := readChecked(filepath.Join(path, vaultState), maxStateSize)
	if e != nil {
		return e
	}
	if validateMeta(raw) != nil {
		return errors.New("不能核实目标库身份")
	}
	var id struct {
		VaultID   string `json:"vaultId"`
		Current   string `json:"current"`
		Migrating bool   `json:"inkstoneMigrating"`
	}
	if json.Unmarshal(raw, &id) != nil || !cleanNoteID(id.Current) || id.Migrating {
		return errors.New("目标库元数据有误")
	}
	lock, e := readChecked(filepath.Join(path, vaultIdentity), 256)
	if e != nil || string(lock) != id.VaultID+"\n" {
		return errors.New("目标库身份不匹配")
	}
	if _, e = os.Lstat(filepath.Join(path, vaultJournal)); !os.IsNotExist(e) {
		return errors.New("目标库有未完成事务，未切换")
	}
	report, err := candidate.health()
	if err != nil || report.ReadOnly || len(report.Issues) > 0 {
		return errors.New("目标库中有异常的笔记或附件，未更改下次启动位置")
	}
	active, err := candidate.diskNote(id.Current)
	var note struct {
		Trash bool `json:"trash"`
	}
	if err != nil || json.Unmarshal(active, &note) != nil || note.Trash {
		return errors.New("目标库的当前笔记不可用，未更改下次启动位置")
	}
	if latest, err := readChecked(filepath.Join(path, vaultState), maxStateSize); err != nil || string(latest) != string(raw) {
		return errDiskConflict
	}
	current, _ := json.Marshal(s.root)
	if err := saveAtomic(filepath.Join(s.configHome, "previous-vault.json"), current); err != nil {
		return err
	}
	next, _ := json.Marshal(path)
	return saveAtomic(s.config, next)
}
