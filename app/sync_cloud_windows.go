//go:build windows

package main

import (
	"context"
	"crypto/rand"
	"golang.org/x/sys/windows"
	unified "inkstone/syncadapters/client"
	"sync"
	"time"
)

type cloudTicket struct {
	provider, local, namespace, access string
	until                              time.Time
}
type cloudSession struct {
	dir          string
	seal, unseal aiKeyCodec
	renew        func(context.Context, unified.DeviceGrant) (unified.Reply, unified.DeviceGrant, bool)
	mu           sync.Mutex
	tickets      map[string]cloudTicket
}

func (s *cloudSession) accept(ctx context.Context, q *unified.Request) (unified.Reply, bool) {
	fail := unified.Reply{Error: "授权已失效，已暂停。请重新登录网盘。"}
	if q.Op == "forget-cloud-device" {
		if !q.Confirm || q.Target != nil || q.Rollback != nil {
			return fail, true
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.clearLocal(q.Local) != nil {
			return unified.Reply{Error: "未能清除全部属于本库的网盘授权。"}, true
		}
		return unified.Reply{Stopped: true}, true
	}
	if q.Op == "authorize" {
		result, grant := unified.AuthorizeForDevice(ctx, *q, func(target string) error {
			return windows.ShellExecute(0, desktopWide("open"), desktopWide(target), nil, nil, 1)
		})
		if result.Access != "" {
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.tickets == nil {
				s.tickets = make(map[string]cloudTicket)
			}
			for k, v := range s.tickets {
				if time.Now().After(v.until) {
					delete(s.tickets, k)
				}
			}
			if len(s.tickets) >= 8 {
				return fail, true
			}
			handle := rand.Text()
			if grant != nil {
				var e error
				handle, e = createOfflineHandle()
				if e != nil || s.stash(handle, *grant) != nil {
					return unified.Reply{Error: "本机不能安全保存网盘续期授权。"}, true
				}
				result.OfflineEnabled = true
			}
			s.tickets[handle] = cloudTicket{q.Provider, q.Local, q.Endpoint, result.Access, time.Now().Add(time.Duration(min(int64(3600), result.Lifetime)) * time.Second)}
			result.Access = handle
			result.Lifetime = 0
		}
		return result, true
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, dst := range []*unified.Request{q, q.Target} {
		if dst == nil {
			continue
		}
		switch dst.Provider {
		case "dropbox", "onedrive", "googledrive":
			if offlineHandleRE.MatchString(dst.Token) {
				access, decision := s.grantToken(ctx, q, dst)
				if decision.Error != "" || q.Op == "logout" {
					return decision, true
				}
				if access == "" {
					return fail, true
				}
				dst.Token = access
				continue
			}
			t, ok := s.tickets[dst.Token]
			if !ok && q.Op == "logout" {
				return unified.Reply{}, true
			}
			if !ok || q.Local != t.local || dst.Provider != t.provider || dst.Endpoint != t.namespace {
				return fail, true
			}
			if q.Op == "logout" {
				delete(s.tickets, dst.Token)
				return unified.Reply{}, true
			}
			if time.Now().After(t.until) {
				delete(s.tickets, dst.Token)
				return fail, true
			}
			dst.Token = t.access
		}
	}
	return unified.Reply{}, false
}
