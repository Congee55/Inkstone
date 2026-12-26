//go:build windows

// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	unified "inkstone/syncadapters/client"
	"os"
	"path/filepath"
	"regexp"
	"time"
)

var offlineHandleRE = regexp.MustCompile("^local-oauth-[0-9a-f]{48}$")

func createOfflineHandle() (string, error) {
	var x [24]byte
	_, e := rand.Read(x[:])
	return "local-oauth-" + hex.EncodeToString(x[:]), e
}
func (s *cloudSession) path(handle string) (string, error) {
	if s.dir == "" || !filepath.IsAbs(s.dir) || !offlineHandleRE.MatchString(handle) {
		return "", os.ErrInvalid
	}
	return filepath.Join(s.dir, handle+".bin"), nil
}
func (s *cloudSession) stash(handle string, g unified.DeviceGrant) error {
	name, e := s.path(handle)
	if e != nil || !g.Valid() {
		return os.ErrInvalid
	}
	if _, e := os.Stat(name); os.IsNotExist(e) {
		entries, err := os.ReadDir(s.dir)
		if err != nil && !os.IsNotExist(err) {
			return err
		}
		count := 0
		for _, it := range entries {
			n := it.Name()
			if !it.IsDir() && len(n) > 4 && n[len(n)-4:] == ".bin" && offlineHandleRE.MatchString(n[:len(n)-4]) {
				count++
			}
		}
		if count >= 64 {
			return errors.New("请先清理不用的网盘授权。")
		}
	} else if e != nil {
		return e
	}
	b, e := json.Marshal(g)
	if e != nil {
		return e
	}
	defer clear(b)
	seal := s.seal
	if seal == nil {
		seal = windowsAIKeyCodec(true)
	}
	cipher, e := seal(b, []byte("Inkstone/cloud-device/v1/"+handle))
	if e != nil || len(cipher) == 0 {
		return os.ErrInvalid
	}
	if e = os.MkdirAll(s.dir, 0700); e != nil {
		return e
	}
	return saveAtomic(name, cipher)
}
func (s *cloudSession) retrieve(handle string) (g unified.DeviceGrant, e error) {
	name, e := s.path(handle)
	if e != nil {
		return
	}
	b, e := readChecked(name, 64000)
	if e != nil {
		return g, e
	}
	unseal := s.unseal
	if unseal == nil {
		unseal = windowsAIKeyCodec(false)
	}
	data, e := unseal(b, []byte("Inkstone/cloud-device/v1/"+handle))
	if e != nil {
		return g, e
	}
	defer clear(data)
	if json.Unmarshal(data, &g) != nil || !g.Valid() {
		return unified.DeviceGrant{}, os.ErrInvalid
	}
	return
}
func (s *cloudSession) removeGrant(handle string) error {
	p, e := s.path(handle)
	if e != nil {
		return e
	}
	if e = guardFile(p, true); e != nil && !errors.Is(e, os.ErrNotExist) {
		return e
	}
	e = os.Remove(p)
	if errors.Is(e, os.ErrNotExist) {
		return nil
	}
	return e
}

// Call with s.mu held; serialized rotation stops overlapping requests from
// saving an earlier token after a later exchange has already succeeded.
func (s *cloudSession) grantToken(ctx context.Context, q *unified.Request, dst *unified.Request) (string, unified.Reply) {
	deny := unified.Reply{Error: "此设备的网盘授权已失效或不属于该笔记库，请重新登录。", ErrorKind: "attention"}
	h := dst.Token
	if !offlineHandleRE.MatchString(h) {
		return "", deny
	}
	g, e := s.retrieve(h)
	if e != nil || g.Provider != dst.Provider || g.Local != q.Local || g.Namespace != dst.Endpoint {
		return "", deny
	}
	if q.Op == "logout" {
		if s.removeGrant(h) != nil {
			return "", unified.Reply{Error: "未能删除本机授权，请稍后重试。"}
		}
		delete(s.tickets, h)
		return "", unified.Reply{Stopped: true}
	}
	if t, ok := s.tickets[h]; ok && t.local == q.Local && t.namespace == dst.Endpoint && t.provider == dst.Provider && time.Now().Before(t.until) {
		return t.access, unified.Reply{}
	}
	renew := s.renew
	if renew == nil {
		renew = unified.RenewForDevice
	}
	v, next, revoked := renew(ctx, g)
	if revoked {
		delete(s.tickets, h)
		if s.removeGrant(h) != nil {
			return "", unified.Reply{Error: "授权已撤销；请手动清除本机授权。", ErrorKind: "attention"}
		}
	}
	if v.Error != "" || v.Access == "" || v.Lifetime <= 0 {
		if v.Error == "" {
			return "", deny
		}
		return "", unified.Reply{Error: v.Error, ErrorKind: v.ErrorKind}
	}
	if next.Provider != g.Provider || next.Local != g.Local || next.Namespace != g.Namespace || next.ClientID != g.ClientID || !next.Valid() {
		return "", deny
	}
	if next.Refresh != g.Refresh && s.stash(h, next) != nil {
		return "", unified.Reply{Error: "刷新后的授权未能在本机安全保存，请重新登录。", ErrorKind: "attention"}
	}
	if s.tickets == nil {
		s.tickets = map[string]cloudTicket{}
	}
	// Renew only an existing locally protected target; expire unused in-memory access handles.
	for k, t := range s.tickets {
		if time.Now().After(t.until) {
			delete(s.tickets, k)
		}
	}
	if len(s.tickets) >= 8 {
		if _, exists := s.tickets[h]; !exists {
			return "", unified.Reply{Error: "请先断开未使用的网盘连接。"}
		}
	}
	s.tickets[h] = cloudTicket{g.Provider, g.Local, g.Namespace, v.Access, time.Now().Add(time.Duration(min(int64(3600), v.Lifetime)) * time.Second)}
	return v.Access, unified.Reply{}
}

func (s *cloudSession) clearLocal(local string) error {
	if !resumeLocalRE.MatchString(local) || s.dir == "" {
		return os.ErrInvalid
	}
	entries, e := os.ReadDir(s.dir)
	if errors.Is(e, os.ErrNotExist) {
		return nil
	}
	if e != nil {
		return e
	}
	var incomplete bool
	for _, it := range entries {
		n := it.Name()
		if it.IsDir() || len(n) < 5 || n[len(n)-4:] != ".bin" {
			continue
		}
		h := n[:len(n)-4]
		if !offlineHandleRE.MatchString(h) {
			continue
		}
		g, e := s.retrieve(h)
		if e != nil {
			incomplete = true
			continue
		}
		if g.Local != local {
			continue
		}
		if e = s.removeGrant(h); e != nil {
			return e
		}
		delete(s.tickets, h)
	}
	if incomplete {
		return errors.New("有无法读取的本机授权；未删除无法确认所属的授权。")
	}
	return nil
}
