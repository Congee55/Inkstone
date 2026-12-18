package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode"
)

// The renderer can store, forget or query the existence of a credential.
// There is deliberately no RPC which returns decrypted bytes.
type aiCredentialOp struct {
	Action   string `json:"action"`
	Endpoint string `json:"endpoint"`
	Key      string `json:"key"`
}
type aiCredentialStatus struct {
	Saved bool   `json:"saved"`
	Error string `json:"error,omitempty"`
}
type desktopAIRequest struct {
	aiRequest
	UseStored bool `json:"useStored"`
}
type aiKeyCodec func(payload, scope []byte) ([]byte, error)
type aiKeyStore struct {
	mu                 sync.Mutex
	dir                string
	protect, unprotect aiKeyCodec
}

func (s *aiKeyStore) target(endpoint string) (string, []byte, error) {
	u, err := aiURL(endpoint)
	if err != nil {
		return "", nil, err
	}
	// Bind the DPAPI ciphertext to the requested origin AND API path, so
	// copying/renaming a stored blob never authorizes a different endpoint.
	scope := sha256.Sum256([]byte("Inkstone/AI/v1\x00" + u.String()))
	return filepath.Join(s.dir, "ai-key-"+hex.EncodeToString(scope[:])+".bin"), scope[:], nil
}
func validSecret(k string) bool {
	return len(k) > 0 && len(k) <= 4096 && strings.IndexFunc(k, unicode.IsControl) < 0 && strings.TrimSpace(k) == k
}
func (s *aiKeyStore) manage(op aiCredentialOp) aiCredentialStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	path, scope, err := s.target(op.Endpoint)
	if err != nil {
		return aiCredentialStatus{Error: err.Error()}
	}
	fail := func(msg string) aiCredentialStatus { return aiCredentialStatus{Error: msg} }
	switch op.Action {
	case "status":
		if err := guardFile(path, false); os.IsNotExist(err) {
			return aiCredentialStatus{}
		} else if err != nil {
			return fail("无法检查已保存的密钥")
		}
		return aiCredentialStatus{Saved: true}
	case "save":
		if !validSecret(op.Key) {
			return fail("请检查 API 密钥格式")
		}
		plain := []byte(op.Key)
		defer clear(plain)
		encrypted, err := s.protect(plain, scope)
		if err != nil || len(encrypted) == 0 {
			return fail("Windows 加密失败，未保存密钥")
		}
		if err := saveAtomic(path, encrypted); err != nil {
			return fail("无法写入加密密钥，请检查本机文件权限")
		}
		return aiCredentialStatus{Saved: true}
	case "forget":
		if err := guardFile(path, true); err != nil {
			return fail("无法检查已保存的密钥")
		}
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			return fail("无法删除已保存的密钥")
		}
		return aiCredentialStatus{}
	default:
		return fail("未知的密钥操作")
	}
}

// resolve is called in the host immediately before dispatching a request.
// Missing credentials are valid for anonymous local providers.
func (s *aiKeyStore) resolve(in desktopAIRequest) (aiRequest, error) {
	if !in.UseStored || in.Key != "" {
		return in.aiRequest, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	path, scope, err := s.target(in.Endpoint)
	if err != nil {
		return aiRequest{}, err
	}
	data, err := readChecked(path, 64*1024)
	if os.IsNotExist(err) {
		return in.aiRequest, nil
	}
	if err != nil || len(data) == 0 {
		return aiRequest{}, errors.New("无法读取密钥，请在 AI 设置中重新保存")
	}
	plain, err := s.unprotect(data, scope)
	defer clear(plain)
	if err != nil || !validSecret(string(plain)) {
		return aiRequest{}, errors.New("无法用当前 Windows 账户解密，请在 AI 设置中重新保存密钥")
	}
	in.Key = string(plain)
	return in.aiRequest, nil
}
