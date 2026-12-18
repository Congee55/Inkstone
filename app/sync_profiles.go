package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode"
)

// Only a view may cross the host boundary. Do not persist the request itself:
// it can also carry the user's complete notebook, a commit message or a token.
type syncProfileTarget struct {
	Provider  string `json:"provider"`
	Endpoint  string `json:"endpoint"`
	Username  string `json:"username,omitempty"`
	Region    string `json:"region,omitempty"`
	AccessKey string `json:"accessKey,omitempty"`
	Branch    string `json:"branch,omitempty"`
}
type syncProfileView struct {
	syncProfileTarget
	Remember  bool `json:"remember"`
	Split     bool `json:"split,omitempty"`
	Directory bool `json:"directory,omitempty"`
}
type syncProfileSecrets struct {
	Password, SecretKey, SessionToken, Token string
}
type syncProfileRecord struct {
	View    syncProfileView
	Secrets syncProfileSecrets
}
type syncProfileStore struct {
	mu                 sync.Mutex
	dir                string
	protect, unprotect aiKeyCodec
}

func (s *syncProfileStore) target(provider string) (string, []byte, error) {
	switch provider {
	case "webdav", "s3", "github", "gitee":
	default:
		return "", nil, errors.New("不支持保存该同步方式。")
	}
	// In addition to DPAPI current-user protection, prevent substitution of
	// an AI credential or another provider's ciphertext by copying the file.
	scope := sha256.Sum256([]byte("Inkstone/Sync/v1\x00" + provider))
	return filepath.Join(s.dir, "sync-"+provider+"-v1.bin"), scope[:], nil
}

func syncProfileIdentity(q inkSyncRequest) (syncProfileTarget, error) {
	t := syncProfileTarget{Provider: q.Provider}
	switch q.Provider {
	case "webdav", "s3":
		u, err := resolveInkEndpoint(q)
		if err != nil {
			return t, err
		}
		t.Endpoint = u.String()
		if q.Provider == "webdav" {
			if len(q.Username) > 512 || strings.Contains(q.Username, ":") || strings.IndexFunc(q.Username, unicode.IsControl) >= 0 {
				return t, errors.New("请核对 WebDAV 用户名。")
			}
			t.Username = q.Username
		} else {
			if q.Region == "" && strings.HasSuffix(strings.ToLower(u.Hostname()), ".r2.cloudflarestorage.com") {
				q.Region = "auto"
			}
			if q.Region != "" && !safeAWSRegion.MatchString(q.Region) || q.AccessKey != "" && !safeAWSKey.MatchString(q.AccessKey) {
				return t, errors.New("请核对 S3 区域与 Access Key ID。")
			}
			t.Region, t.AccessKey = q.Region, q.AccessKey
		}
	case "github", "gitee":
		_, repo, err := parseHostedRepo(q.Provider, q.Endpoint)
		if err != nil {
			return t, err
		}
		if q.Branch != "" && !validHostedBranch(q.Branch) {
			return t, errors.New("请核对仓库分支名。")
		}
		t.Endpoint, t.Branch = repo, q.Branch
	default:
		return t, errors.New("未知同步方式。")
	}
	return t, nil
}

func profileSecrets(q inkSyncRequest) (syncProfileSecrets, error) {
	var v syncProfileSecrets
	if !q.Remember {
		return v, nil
	}
	switch q.Provider {
	case "webdav":
		if q.Password == "" || len(q.Password) > 4096 || strings.IndexFunc(q.Password, unicode.IsControl) >= 0 {
			return v, errors.New("要记住凭据，请先填写有效的 WebDAV 密码或授权码。")
		}
		v.Password = q.Password
	case "s3":
		if q.AccessKey == "" || q.SecretKey == "" || len(q.SecretKey) > 512 || len(q.SessionToken) > 8192 || strings.IndexFunc(q.SecretKey+q.SessionToken, unicode.IsControl) >= 0 {
			return v, errors.New("要记住凭据，请填写有效的 S3 密钥对。")
		}
		v.SecretKey, v.SessionToken = q.SecretKey, q.SessionToken
	case "github", "gitee":
		if !hostedGitToken.MatchString(q.Token) {
			return v, errors.New("要记住凭据，请先填写有效的仓库访问令牌。")
		}
		v.Token = q.Token
	default:
		return v, errors.New("未知同步方式。")
	}
	return v, nil
}

func (s *syncProfileStore) read(provider string) (*syncProfileRecord, error) {
	record, _, err := s.readWithRevision(provider)
	return record, err
}
func (s *syncProfileStore) readWithRevision(provider string) (*syncProfileRecord, string, error) {
	path, scope, err := s.target(provider)
	if err != nil {
		return nil, "", err
	}
	raw, err := readChecked(path, 64<<10)
	if os.IsNotExist(err) {
		return nil, "", nil
	}
	if err != nil || len(raw) == 0 {
		return nil, "", errors.New("无法读取本机同步配置。请检查文件权限或重新保存。")
	}
	plain, err := s.unprotect(raw, scope)
	defer clear(plain)
	var record syncProfileRecord
	if err != nil || json.Unmarshal(plain, &record) != nil || record.View.Provider != provider || record.View.Endpoint == "" {
		return nil, "", errors.New("当前 Windows 账户无法解密本机同步配置，请重新填写后保存。")
	}
	return &record, syncSHA256(raw), nil
}

// Scheduled work may use only a saved, explicitly pinned destination.
// Return a fingerprint of its authenticated ciphertext so overwriting a
// profile (even with the same URL) cannot silently retarget a schedule.
func (s *syncProfileStore) scheduled(target syncProfileTarget, revision string) (q inkSyncRequest, actual string, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, v, e := s.readWithRevision(target.Provider)
	if e != nil || r == nil || !r.View.Remember || target != r.View.syncProfileTarget || revision != "" && revision != v {
		return q, "", errSyncScheduleCredential
	}
	if target.Provider == "github" && target.Branch == "" {
		return q, "", errors.New("定期同步 GitHub 前，请明确填写并保存分支名。")
	}
	q.Provider = target.Provider
	q.Endpoint = target.Endpoint
	q.Username = target.Username
	q.AccessKey = target.AccessKey
	q.Region = target.Region
	q.Branch = target.Branch
	q.Password = r.Secrets.Password
	q.SecretKey = r.Secrets.SecretKey
	q.SessionToken = r.Secrets.SessionToken
	q.Token = r.Secrets.Token
	q.Remember = true
	if _, e = profileSecrets(q); e != nil {
		return inkSyncRequest{}, "", errSyncScheduleCredential
	}
	return q, v, nil
}

func (s *syncProfileStore) resolve(q inkSyncRequest) (inkSyncRequest, error) {
	if !q.UseStored {
		return q, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.resolveLocked(q)
}

func (s *syncProfileStore) resolveLocked(q inkSyncRequest) (inkSyncRequest, error) {
	if q.Password != "" || q.SecretKey != "" || q.SessionToken != "" || q.Token != "" {
		return inkSyncRequest{}, errors.New("请勿混合使用手动填写和已保存的凭据。")
	}
	t, err := syncProfileIdentity(q)
	if err != nil {
		return inkSyncRequest{}, err
	}
	r, err := s.read(q.Provider)
	if err != nil {
		return inkSyncRequest{}, err
	}
	if r == nil || !r.View.Remember {
		return inkSyncRequest{}, errors.New("未找到本机保存的凭据，请重新填写。")
	}
	// The remote API may have resolved a previously blank default branch.
	// Only the server's CURRENT default may be used in that case. A change of
	// a saved branch cannot silently broaden an existing credential's scope.
	if r.View.Branch == "" && t.Branch != "" && q.Action != "profile-save" {
		q.defaultBranch = true
		t.Branch = ""
	}
	if t != r.View.syncProfileTarget {
		return inkSyncRequest{}, errors.New("同步地址、账号或分支已改变，未使用本机凭据。请重新填写。")
	}
	q.Password, q.SecretKey, q.SessionToken, q.Token = r.Secrets.Password, r.Secrets.SecretKey, r.Secrets.SessionToken, r.Secrets.Token
	return q, nil
}

func (s *syncProfileStore) manage(q inkSyncRequest) (inkSyncReply, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out inkSyncReply
	path, scope, err := s.target(q.Provider)
	if err != nil {
		return out, err
	}
	switch q.Action {
	case "profile-load":
		record, err := s.read(q.Provider)
		if err != nil {
			return out, err
		}
		if record != nil {
			out.Profile = &record.View
		}
	case "profile-forget":
		if guardFile(path, true) != nil {
			return out, errors.New("无法检查本机同步配置。")
		}
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			return out, errors.New("未能删除本机同步配置，请检查文件权限。")
		}
	case "profile-save":
		t, err := syncProfileIdentity(q)
		if err != nil {
			return out, err
		}
		if q.Remember && q.UseStored {
			q, err = s.resolveLocked(q)
			if err != nil {
				return out, err
			}
		}
		secrets, err := profileSecrets(q)
		if err != nil {
			return out, err
		}
		view := syncProfileView{syncProfileTarget: t, Remember: q.Remember, Split: q.Provider == "s3" && q.Split, Directory: q.Provider == "webdav" && q.Directory && strings.HasSuffix(t.Endpoint, "/inkstone.json")}
		plain, err := json.Marshal(syncProfileRecord{View: view, Secrets: secrets})
		if err != nil {
			return out, errors.New("无法编码本机同步配置。")
		}
		defer clear(plain)
		encrypted, err := s.protect(plain, scope)
		if err != nil || len(encrypted) == 0 || len(encrypted) > 64<<10 {
			return out, errors.New("Windows 加密失败，未保存同步配置。")
		}
		if saveAtomic(path, encrypted) != nil {
			return out, errors.New("无法写入本机同步配置，请检查磁盘空间或文件权限。")
		}
		out.Profile = &view
	default:
		return out, errors.New("未知同步配置操作。")
	}
	return out, nil
}
