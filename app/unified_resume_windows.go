//go:build windows

// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/sys/windows"
	u "inkstone/syncadapters/client"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Separate from legacy sync, share credentials, OAuth tickets and vault backups.
// The renderer only receives a short-lived opaque handle and public routing metadata.
type winResumeConfig struct {
	Local, Vault, Provider, Endpoint, Prefix, Region, User, Password, Token, Key, Certificate, SFTPKey, FolderFileID string
}
type winResumeStore struct {
	mu                 sync.Mutex
	dir                string
	protect, unprotect aiKeyCodec
	verified           [32]byte
	verifiedUntil      time.Time
	local, handle      string
}

var resumeLocalRE = regexp.MustCompile("^[a-z0-9][a-z0-9_-]{0,79}$")

func resumeSupported(p string) bool {
	switch p {
	case "folder", "hub", "s3", "webdav", "sftp", "gitea", "forgejo", "github", "onedrive", "googledrive", "dropbox":
		return true
	}
	return false
}
func cloudResumeAllowed(provider, handle string) bool {
	switch provider {
	case "onedrive", "googledrive", "dropbox":
		return offlineHandleRE.MatchString(handle)
	}
	return true
}
func restoreFolderIdentity(path string) (string, error) {
	if !filepath.IsAbs(path) || strings.HasPrefix(path, `\\`) {
		return "", os.ErrInvalid
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil || !strings.EqualFold(filepath.Clean(resolved), filepath.Clean(path)) {
		return "", os.ErrInvalid
	}
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.IsDir() {
		return "", os.ErrInvalid
	}
	var id windows.ByHandleFileInformation
	if err = windows.GetFileInformationByHandle(windows.Handle(f.Fd()), &id); err != nil {
		return "", err
	}
	return fmt.Sprintf("%08x:%08x%08x", id.VolumeSerialNumber, id.FileIndexHigh, id.FileIndexLow), nil
}
func fromResumeRequest(q u.Request) winResumeConfig {
	return winResumeConfig{Local: q.Local, Vault: q.Vault, Provider: q.Provider, Endpoint: q.Endpoint, Prefix: q.Prefix, Region: q.Region, User: q.User, Password: q.Password, Token: q.Token, Key: q.Key, Certificate: q.Certificate, SFTPKey: q.SFTPKey}
}
func (c winResumeConfig) hash() [32]byte {
	c.FolderFileID = ""
	b, _ := json.Marshal(c)
	defer clear(b)
	return sha256.Sum256(b)
}
func (s *winResumeStore) observe(q u.Request, r u.Reply) {
	if (q.Op == "join" || q.Op == "create") && q.ResumeHandle == "" {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.handle = ""
		s.local = ""
		s.verifiedUntil = time.Time{}
		if r.Error == "" && r.Capability != nil && r.Capability.ConditionalWrites && resumeSupported(q.Provider) && cloudResumeAllowed(q.Provider, q.Token) && !q.ReadOnly {
			s.verified = fromResumeRequest(q).hash()
			s.verifiedUntil = time.Now().Add(time.Hour)
		}
	}
}
func (s *winResumeStore) name(local string) string {
	return filepath.Join(s.dir, fmt.Sprintf("%x.bin", sha256.Sum256([]byte(local))))
}

// Durable non-secret pause preference is independent of protected automatic-login enrollment.
func (s *winResumeStore) held(local string) bool {
	_, err := readChecked(s.name(local)+".pause", 128)
	return !os.IsNotExist(err) // do not bypass a damaged or unreadable marker
}
func (s *winResumeStore) hold(local string, paused bool) error {
	name := s.name(local) + ".pause"
	if paused {
		if err := os.MkdirAll(s.dir, 0700); err != nil {
			return err
		}
		return saveAtomic(name, []byte("paused/v1"))
	}
	if err := guardFile(name, true); err != nil && !os.IsNotExist(err) {
		return err
	}
	err := os.Remove(name)
	if os.IsNotExist(err) {
		return nil
	}
	return err
}
func (s *winResumeStore) entropy(local string) []byte {
	return []byte("Inkstone/unified/auto-resume/v1/" + local)
}
func (s *winResumeStore) load(local string) (c winResumeConfig, e error) {
	b, e := readChecked(s.name(local), 1<<20)
	if e != nil {
		return c, e
	}
	plain, e := s.unprotect(b, s.entropy(local))
	if e != nil {
		return c, errors.New("无法解密本机自动连接。")
	}
	defer clear(plain)
	if json.Unmarshal(plain, &c) != nil || c.Local != local || !resumeSupported(c.Provider) || !cloudResumeAllowed(c.Provider, c.Token) || c.Endpoint == "" || c.Vault == "" {
		return winResumeConfig{}, os.ErrInvalid
	}
	return c, nil
}
func (s *winResumeStore) scopeFor(q *u.Request) (r u.Reply, handled, folderApproved bool) {
	known := control33(q.Op) || q.Op == "persistent-pause" || q.Op == "persistent-unpause" || q.Op == "persistent-state" || q.Op == "persistent-start" || q.Op == "persistent-stop" || q.Op == "resume-on-open" || q.Op == "resume-close"
	if resumeLocalRE.MatchString(q.Local) {
		switch q.Op {
		case "index-flush35", "index-preview32", "pair-start", "hint-stage", "scan", "read", "get", "has", "put", "put-batch", "background-start", "background-queue", "commit", "watch", "join", "create", "resume-on-open", "persistent-start":
			s.mu.Lock()
			hold := s.held(q.Local)
			s.mu.Unlock()
			if hold {
				if q.Op == "resume-on-open" {
					return u.Reply{Paused: true}, true, false
				}
				return u.Reply{Error: "同步已手动暂停，请先继续同步。", ErrorKind: "user-paused"}, true, false
			}
		}
	}
	if !known && q.ResumeHandle == "" {
		if (q.Op == "join" || q.Op == "create" || q.Op == "rotate" || q.Op == "replicate") && resumeLocalRE.MatchString(q.Local) {
			s.mu.Lock()
			prior, e := s.load(q.Local)
			s.mu.Unlock()
			if e == nil && (q.Op == "rotate" || q.Op == "replicate" || prior.hash() != fromResumeRequest(*q).hash()) || e != nil && !os.IsNotExist(e) {
				return u.Reply{Error: "更换同步目标前，请先关闭并清除自动连接。"}, true, false
			}
		}
		return
	}
	handled = true
	s.mu.Lock()
	defer s.mu.Unlock()
	refuse := func() (u.Reply, bool, bool) {
		return u.Reply{Error: "自动连接无效、未授权或目标已改变，请重新核对配置。"}, true, false
	}
	if !resumeLocalRE.MatchString(q.Local) || q.Target != nil || q.Rollback != nil || q.BackupID != "" || q.ReviewID != "" {
		return refuse()
	}
	if control33(q.Op){ return s.controlLocked33(q) }
 switch q.Op {
 case "persistent-pause", "persistent-unpause":
		if !q.Confirm {
			return refuse()
		}
		hold := q.Op == "persistent-pause"
		if err := s.hold(q.Local, hold); err != nil {
			return refuse()
		}
		r.Paused = hold
		r.Resumed = !hold
		return
	case "persistent-stop":
		if !q.Confirm {
			return refuse()
		}
		s.handle = ""
		s.local = ""
		s.verifiedUntil = time.Time{}
		if err := guardFile(s.name(q.Local), true); err != nil && !os.IsNotExist(err) {
			return refuse()
		}
		if err := os.Remove(s.name(q.Local)); err != nil && !os.IsNotExist(err) {
			return refuse()
		}
		if s.resumePref33(q.Local,true)!=nil || s.hold(q.Local, false) != nil {
			return refuse()
		}
		r.Stopped = true
		return
	case "resume-close":
		if q.ResumeHandle == s.handle && q.Local == s.local {
			s.handle = ""
			s.local = ""
		}
		r.Stopped = true
		return
	case "persistent-start":
		if !q.Confirm || !q.ResumeOnOpen || q.ResumeHandle != "" || q.ReadOnly || !resumeSupported(q.Provider) || !cloudResumeAllowed(q.Provider, q.Token) || time.Now().After(s.verifiedUntil) {
			return refuse()
		}
		cfg := fromResumeRequest(*q)
		if cfg.hash() != s.verified {
			return refuse()
		}
		if prior, e := s.load(q.Local); e == nil && prior.hash() != cfg.hash() || e != nil && !os.IsNotExist(e) {
			return refuse()
		}
		if cfg.Provider == "folder" {
			id, e := restoreFolderIdentity(cfg.Endpoint)
			if e != nil {
				return refuse()
			}
			cfg.FolderFileID = id
		}
		plain, e := json.Marshal(cfg)
		if e != nil || len(plain) > 1<<19 {
			return refuse()
		}
		defer clear(plain)
		sealed, e := s.protect(plain, s.entropy(cfg.Local))
		if e != nil || len(sealed) == 0 {
			return refuse()
		}
		if os.MkdirAll(s.dir, 0700) != nil || saveAtomic(s.name(cfg.Local), sealed) != nil {
			return refuse()
		}
		s.handle = ""
		s.local = ""
		r.Enabled = true
		r.ResumeOnOpen = true
		return
	}
	if q.Op == "persistent-state" {
		r.Paused = s.held(q.Local)
	}
	cfg, e := s.load(q.Local)
	if os.IsNotExist(e) && (q.Op == "persistent-state" || q.Op == "resume-on-open") {
		return
	}
	if e != nil {
		return refuse()
	}
	if q.Op == "persistent-state" {
		r.Enabled = true
  r.ResumeOnOpen = !s.noResume33(q.Local)
  return
 }
 if q.Op=="resume-on-open" && s.noResume33(q.Local){return}
 if cfg.Provider == "folder" {
		id, err := restoreFolderIdentity(cfg.Endpoint)
		if err != nil || id != cfg.FolderFileID {
			return refuse()
		}
	}
	if q.Op == "resume-on-open" {
		var id [24]byte
		if _, e = rand.Read(id[:]); e != nil {
			return refuse()
		}
		s.handle = hex.EncodeToString(id[:])
		s.local = cfg.Local
		r.Config = map[string]string{"Provider": cfg.Provider, "Local": cfg.Local, "Vault": cfg.Vault, "Endpoint": cfg.Endpoint, "Prefix": cfg.Prefix, "Region": cfg.Region, "ResumeHandle": s.handle}
		r.Enabled = true
		return
	}
	// Classify only the expired opaque handle, never general authentication or scope failures.
	if q.ResumeHandle != "" && (q.ResumeHandle != s.handle || s.local != q.Local) {
		return u.Reply{Error: "同步会话已超时关闭，请重新连接", ErrorKind: "session-closed"}, true, false
	}
	if q.ResumeHandle == "" || q.Vault != cfg.Vault || q.Provider != cfg.Provider || q.Endpoint != cfg.Endpoint || q.Prefix != cfg.Prefix || q.Region != cfg.Region || q.User != "" || q.Password != "" || q.Token != "" || q.Key != "" || q.Certificate != "" || q.SFTPKey != "" {
		return refuse()
	}
	switch q.Op {
	case "index-flush35", "index-preview32", "pair-start", "join", "hint-stage", "scan", "read", "get", "put", "put-batch", "has", "commit", "watch":
	default:
		return refuse()
	}
	q.User = cfg.User
	q.Password = cfg.Password
	q.Token = cfg.Token
	q.Key = cfg.Key
	q.Certificate = cfg.Certificate
	q.SFTPKey = cfg.SFTPKey
	return r, false, cfg.Provider == "folder"
}
