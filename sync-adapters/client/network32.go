// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	a "inkstone/syncadapters"
	c "inkstone/synccore"
	"io"
	"net/url"
	"strings"
	"sync"
)

type netState32 struct {
	SyncSupported   bool   `json:",omitempty"`
	SyncToken       string `json:",omitempty"`
	Binding, Layout string
	Capability      *a.Capability     `json:",omitempty"`
	Tags            map[string]string `json:",omitempty"`
	Check           string            `json:",omitempty"`
}

func endpoint32(q Request) string {
	v := q.Endpoint
	if q.Provider != "webdav" && q.Provider != "s3" {
		return v
	}
	u, e := url.Parse(v)
	if e != nil || u.User != nil || !strings.EqualFold(u.Scheme, "https") || u.Host == "" || u.RawQuery != "" || u.Fragment != "" {
		return v
	}
	u.Host = strings.ToLower(strings.TrimSuffix(u.Host, ":443"))
	u.Scheme = "https"
	return strings.TrimRight(u.String(), "/") + "/"
}
func bind32(q Request) string {
	// Capability evidence is a property of the scoped store, NOT a bearer grant.
	// Passwords are never used in offline verifiers. The same named account must
	// still authenticate on each request; 401/403/failed CAS invalidates evidence.
	// Ambiguous ephemeral-token identity is never cached.
	if (q.Provider != "webdav" && q.Provider != "s3") || q.Token != "" || q.poolID30 != "" || q.BackupID != "" {
		return ""
	}
	return sum([]byte(strings.Join([]string{"net32-v1", q.Local, q.Provider, endpoint32(q), q.Vault, q.Region, q.Prefix, q.User, q.Certificate, sum([]byte(q.Key)), fmt.Sprint(q.ReadOnly)}, "\x00")))
}

type witness32 struct {
	c.Backend
	raw  c.Backend
	mu   sync.Mutex
	tags map[string]string
}

func (w *witness32) ParallelReads32() bool { return a.FastLayout32(w.raw) != "" }
func (w *witness32) Get(ctx context.Context, k string) (io.ReadCloser, c.ObjectInfo, error) {
	r, o, e := w.Backend.Get(ctx, k)
	if e == nil && (k == "meta/vault.json" || strings.HasPrefix(k, "devices/")) {
		v := a.SeenTag32(w.raw, k, o.Validator)
		w.mu.Lock()
		w.tags[k] = v
		w.mu.Unlock()
	}
	return r, o, e
}
// A listing taken after the commit could include unrelated peer changes.
 // Only bind the own byte-verified, strong readback to the observed graph.
func(w *witness32)commit36(s *c.Snapshot,id string){
 w.mu.Lock();defer w.mu.Unlock()
 // A guard scan during a directory repair may witness a concurrent peer
 // publication AFTER the core's observed snapshot. Never bind that newer
 // tag to the older peer body. Missing/mismatched proof disables the fast
 // cache; the following enumeration reads the peer's real version.
 for peer:=range s.Devices{k:="devices/"+peer+".json";v:=s.StrongTags35[k]
  if v==""||a.SeenTag32(w.raw,k,v)!=v||w.tags[k]!=v{delete(w.tags,k)}else if peer==id{w.tags[k]=v}
 }
}
func cacheHash32(st *checkpoint) string {
	b, _ := json.Marshal([]any{st.Scope, st.Device, st.Net32.Binding, st.Net32.Layout, st.Net32.SyncToken, st.Net32.Tags, st.Devices})
	return sum(b)
}
func (w *witness32) save(st *checkpoint) {
	st.Net32.Tags = nil
	st.Net32.Check = ""
	m := map[string]string{"meta/vault.json": w.tags["meta/vault.json"]}
	if m["meta/vault.json"] == "" {
		return
	}
	for id := range st.Devices {
		k := "devices/" + id + ".json"
		m[k] = w.tags[k]
		if m[k] == "" {
			return
		}
	}
	st.Net32.Tags = m
	st.Net32.Check = cacheHash32(st)
}
func invalidates32(e error, op string) bool {
	// Archive/migration destinations and malformed local user objects are NOT evidence
	// that this source lost safe conditional writes. Do not revoke an unrelated grant.
	switch op {
	case "create", "join", "scan", "read", "commit", "put", "put-batch", "get", "has":
	default:
		return false
	}
	if errors.Is(e, c.ErrIntegrity) || errors.Is(e, c.ErrUnsupported) {
		return op == "create" || op == "join" || op == "scan"
	}

	return errors.Is(e, c.ErrIntegrity) || errors.Is(e, c.ErrMigrated) || errors.Is(e, c.ErrRemoteReset) || errors.Is(e, c.ErrVaultMismatch) || errors.Is(e, a.ErrAccess) || errors.Is(e, a.ErrWeakStore) || errors.Is(e, a.ErrDAVLayout) || errors.Is(e, c.ErrUnsupported)
}

// Distinguish listing hints from the exact raw tag read for a decrypted body.
// DAV slots deliberately decline: a generation plus reservation proof is needed.
func(w *witness32) DeviceList35(ctx context.Context)([]string,map[string]string,error){
 if v,ok:=w.raw.(interface{DeviceList35(context.Context)([]string,map[string]string,error)});ok{return v.DeviceList35(ctx)}
 keys,e:=w.Backend.List(ctx,"devices/");return keys,nil,e
}
func(w *witness32) Unchanged35(ctx context.Context,k,t string)(bool,error){
 if v,ok:=w.raw.(interface{Unchanged35(context.Context,string,string)(bool,error)});ok{return v.Unchanged35(ctx,k,t)};return false,nil
}
func(w *witness32) Reused35(k,t string){w.mu.Lock();defer w.mu.Unlock();w.tags[k]=t}
