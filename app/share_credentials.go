package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
)

// The bridge exposes state only, never the decrypted publication key.
type shareCredentialOp struct {
	Action          string `json:"action"`
	Server          string `json:"server"`
	Secret          string `json:"secret"`
	RememberAddress bool   `json:"rememberAddress"`
	RememberSecret  bool   `json:"rememberSecret"`
}

func (shareCredentialOp) String() string   { return "[private share credential operation]" }
func (shareCredentialOp) GoString() string { return "[private share credential operation]" }

type shareCredentialStatus struct {
	Server          string `json:"server,omitempty"`
	Saved           bool   `json:"saved"`
	Available       bool   `json:"available"`
	RememberAddress bool   `json:"rememberAddress"`
	RememberSecret  bool   `json:"rememberSecret"`
	Error           string `json:"error,omitempty"`
}
type shareCredentialRecord struct {
	Server, Secret  string
	RememberAddress bool
}
type shareCredentialStore struct {
	mu                 sync.Mutex
	dir                string
	protect, unprotect aiKeyCodec
}

var shareCredentialScope = []byte("Inkstone/share/settings/v1")

func (s *shareCredentialStore) path() string {
	return filepath.Join(s.dir, "share-credential-v1.bin")
}
func (s *shareCredentialStore) load() (shareCredentialRecord, error) {
	var rec shareCredentialRecord
	data, err := readChecked(s.path(), 64*1024)
	if err != nil {
		return rec, err
	}
	plain, err := s.unprotect(data, shareCredentialScope)
	defer clear(plain)
	if err != nil {
		return rec, errors.New("无法解密本机分享凭据。")
	}
	if json.Unmarshal(plain, &rec) != nil {
		return shareCredentialRecord{}, errors.New("本机分享凭据无效。")
	}
	root, err := shareRoot(rec.Server)
	if err != nil || root != rec.Server || rec.Secret != "" && !shareHex.MatchString(rec.Secret) || rec.Secret == "" && !rec.RememberAddress {
		return shareCredentialRecord{}, errors.New("本机分享凭据无效。")
	}
	return rec, nil
}
func shareCredStatus(rec shareCredentialRecord, endpoint string) shareCredentialStatus {
	st := shareCredentialStatus{Saved: rec.Server != "", Available: rec.Secret != "" && rec.Server == endpoint, RememberAddress: rec.RememberAddress, RememberSecret: rec.Secret != ""}
	if rec.RememberAddress {
		st.Server = rec.Server
	}
	return st
}
func (s *shareCredentialStore) manage(q shareCredentialOp) shareCredentialStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	fail := func(s string) shareCredentialStatus { return shareCredentialStatus{Error: s} }
	var endpoint string
	var err error
	if q.Server != "" {
		endpoint, err = shareRoot(q.Server)
		if err != nil {
			return fail(err.Error())
		}
	}
	switch q.Action {
	case "forget":
		if err := guardFile(s.path(), true); err != nil {
			return fail("无法检查本机分享凭据。")
		}
		if err := os.Remove(s.path()); err != nil && !os.IsNotExist(err) {
			return fail("无法清除本机分享凭据。")
		}
		return shareCredentialStatus{}
	case "status":
		rec, err := s.load()
		if os.IsNotExist(err) {
			return shareCredentialStatus{}
		}
		if err != nil {
			return fail("无法读取本机分享凭据，可清除后重新保存。")
		}
		if endpoint == "" && rec.RememberAddress {
			endpoint = rec.Server
		}
		return shareCredStatus(rec, endpoint)
	case "save":
		if endpoint == "" || !q.RememberAddress && !q.RememberSecret {
			return fail("请填写服务地址，并选择要记住的内容。")
		}
		rec := shareCredentialRecord{Server: endpoint, RememberAddress: q.RememberAddress}
		if q.RememberSecret {
			rec.Secret = q.Secret
			if rec.Secret == "" {
				old, e := s.load()
				if e == nil && old.Server == endpoint {
					rec.Secret = old.Secret
				}
			}
			if !shareHex.MatchString(rec.Secret) {
				return fail("请填写 64 位小写十六进制发布密钥。")
			}
		}
		plain, err := json.Marshal(rec)
		if err != nil {
			return fail("无法保存本机分享凭据。")
		}
		defer clear(plain)
		sealed, err := s.protect(plain, shareCredentialScope)
		if err != nil || len(sealed) == 0 {
			return fail("Windows 加密失败，未保存分享凭据。")
		}
		if saveAtomic(s.path(), sealed) != nil {
			return fail("无法写入本机分享凭据。")
		}
		return shareCredStatus(rec, endpoint)
	default:
		return fail("未知的本机分享凭据操作。")
	}
}
func (s *shareCredentialStore) resolve(q shareRequest) (shareRequest, error) {
	if q.Secret != "" || !q.UseStored {
		return q, nil
	}
	endpoint, err := shareRoot(q.Server)
	if err != nil {
		return q, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rec, err := s.load()
	if err != nil || rec.Server != endpoint || !shareHex.MatchString(rec.Secret) {
		return q, errors.New("此服务没有可用的已存密钥，请重新输入。")
	}
	q.Secret = rec.Secret
	return q, nil
}
