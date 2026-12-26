//go:build windows

// SPDX-License-Identifier: GPL-3.0-only
//
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	u "inkstone/syncadapters/client"
	"os"
	"strings"
	"time"
)

type rememberedDraft29 struct {
	ID     string
	Config winResumeConfig
}

func draft29Allowed(p string) bool {
	return strings.Contains("|webdav|s3|hub|sftp|github|forgejo|gitea|", "|"+p+"|") && p != "" && !strings.ContainsRune(p, '|')
}
func (s *winResumeStore) draft29(q *u.Request) (u.Reply, bool) {
	op := q.Op
	draft := strings.HasPrefix(op, "draft-")
	if !draft && q.DraftHandle == "" {
		return u.Reply{}, false
	}
	fail := func() (u.Reply, bool) {
		return u.Reply{Error: "无法使用这份本机凭据。请核对连接，或清除后重新填写。", Diagnostic: "LOCAL_CREDENTIAL"}, true
	}
	if !resumeLocalRE.MatchString(q.Local) || q.ResumeHandle != "" {
		return fail()
	}
	s.mu.Lock()
 defer s.mu.Unlock()
 return s.draftLocked33(q)
}
func (s *winResumeStore) draftLocked33(q *u.Request)(u.Reply,bool) {
 op:=q.Op
 draft:=strings.HasPrefix(op,"draft-")
 fail:=func()(u.Reply,bool){return u.Reply{Error:"无法核对本机保存的连接。",Diagnostic:"LOCAL_CREDENTIAL"},true}
 path := s.name(q.Local) + ".draft29"
	entropy := []byte("Inkstone/connection-form/v1/" + q.Local)
	if op == "draft-forget" {
		if !q.Confirm {
			return fail()
		}
		if e := guardFile(path, true); e != nil && !os.IsNotExist(e) {
			return fail()
		}
		if e := os.Remove(path); e != nil && !os.IsNotExist(e) {
			return fail()
		}
		return u.Reply{Stopped: true}, true
	}
	get := func() (rememberedDraft29, error) {
		var v rememberedDraft29
		b, e := readChecked(path, 1<<20)
		if e != nil {
			return v, e
		}
		p, e := s.unprotect(b, entropy)
		if e != nil {
			return v, e
		}
		defer clear(p)
		if json.Unmarshal(p, &v) != nil || len(v.ID) != 32 || v.Config.Local != q.Local || !draft29Allowed(v.Config.Provider) {
			return v, errors.New("bad draft")
		}
		return v, nil
	}
	if op == "draft-save" {
		if !q.Confirm || !draft29Allowed(q.Provider) || q.Vault == "" || q.Endpoint == "" || q.Target != nil || len(q.Password)+len(q.Token)+len(q.SFTPKey)+len(q.Key)+len(q.Endpoint) > 192<<10 {
			return fail()
		}
		var id [16]byte
		if _, e := rand.Read(id[:]); e != nil {
			return fail()
		}
		cfg := fromResumeRequest(*q)
		v := rememberedDraft29{hex.EncodeToString(id[:]), cfg}
		p, e := json.Marshal(v)
		if e != nil {
			return fail()
		}
		defer clear(p)
		b, e := s.protect(p, entropy)
		if e != nil || os.MkdirAll(s.dir, 0700) != nil || saveAtomic(path, b) != nil {
			return fail()
		}
		return u.Reply{Enabled: true}, true
	}
	v, e := get()
	if os.IsNotExist(e) && (op == "draft-info" || op == "draft-display33") {
		return u.Reply{}, true
	}
	if e != nil {
		return fail()
	}
	cfg := v.Config
	if (op == "draft-info" || op == "draft-display33") {
        user:=""; if op=="draft-display33"{user=displayUser33(cfg.Provider,cfg.User)}
		return u.Reply{Enabled: true, Config: map[string]string{"Provider": cfg.Provider, "Endpoint": cfg.Endpoint, "Local": cfg.Local, "Vault": cfg.Vault, "Region": cfg.Region, "Prefix": cfg.Prefix, "User":user,"DraftHandle": v.ID}}, true
	}
	if draft || q.DraftHandle != v.ID || !strings.Contains("|pair-start|index-preview32|create|join|scan|read|get|has|put|put-batch|commit|watch|hint-stage|publish-hint|persistent-start|background-queue|background-invalidate|background-start|background-stop|background-status|grants|issue|reissue|revoke|backup|", "|"+op+"|") || strings.ContainsRune(op, '|') || q.Local != cfg.Local || q.Provider != cfg.Provider || q.Vault != cfg.Vault || q.Endpoint != cfg.Endpoint || q.Region != cfg.Region || q.Prefix != cfg.Prefix || q.User != "" || q.Password != "" || q.Token != "" || q.Key != "" || q.Certificate != "" || q.SFTPKey != "" {
		return fail()
	}
	q.User = cfg.User
	q.Password = cfg.Password
	q.Token = cfg.Token
	q.Key = cfg.Key
	q.SFTPKey = cfg.SFTPKey
	q.Certificate = cfg.Certificate
	q.DraftHandle = ""
	return u.Reply{}, false
}

var _ = sha256.Size
var _ = time.Second
