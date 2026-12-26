// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	a "inkstone/syncadapters"
	c "inkstone/synccore"
	"sync"
	"time"
)

// Process-local only. Do not persist credentials, authorization decisions or
// signed requests. Each reuse still authenticates a fresh HTTP request.
type pooled35 struct {
	key     [32]byte
	store   c.Backend
	close   func()
	expires time.Time
	timer   *time.Timer
}

var transports35 = struct {
	sync.Mutex
	m map[[32]byte]*pooled35
}{m: make(map[[32]byte]*pooled35)}
var immutable35 = make(chan struct{}, 2)
var bodies35 = make(chan struct{}, 3)

const transportTTL35 = 90 * time.Second

func digest35(v any) [32]byte { data, _ := json.Marshal(v); return sha256.Sum256(data) }
func retire35(slot [32]byte, v *pooled35) {
	if transports35.m[slot] != v {
		return
	}
	delete(transports35.m, slot)
	if v.timer != nil {
		v.timer.Stop()
	}
	v.close()
}
func rawHTTP35(root string, q Request) (c.Backend, func(), error) {
	// Separate credentials and targets even on the same host. A rotation for
	// the same local connection closes *idle* sockets only (never active writes).
	slot := digest35([]string{root, q.Local, q.Vault, q.poolID30, q.Provider, q.lane35})
	key := digest35([]string{q.Provider, q.Endpoint, q.Prefix, q.User, sum([]byte(q.Password)), q.Certificate, sum([]byte(q.Token)), q.Region, sum([]byte(q.Key))})
	transports35.Lock()
	defer transports35.Unlock()
	now := time.Now()
	v := transports35.m[slot]
	if v != nil && (v.key != key || !v.expires.After(now)) {
		retire35(slot, v)
		v = nil
	}
	if v == nil {
		var b c.Backend
		var close func()
		var err error
		if q.Provider == "webdav" {
			var w *a.WebDAV
			w, err = a.NewWebDAV(q.Endpoint, q.User, q.Password)
			if err == nil {
				close = w.Close
				err = w.PinCertificate(q.Certificate)
				b = w
			}
		} else {
			var s *a.S3
			s, err = a.NewS3(q.Endpoint, q.Prefix, q.Region, q.User, q.Password, q.Token)
			if err == nil {
				close = s.Close
				err = s.PinCertificate(q.Certificate)
				b = s
			}
		}
		if err != nil {
			if close != nil {
				close()
			}
			return nil, nil, err
		}
		if len(transports35.m) >= 16 {
			var oldest [32]byte
			var t time.Time
			for k, o := range transports35.m {
				if t.IsZero() || o.expires.Before(t) {
					oldest, t = k, o.expires
				}
			}
			retire35(oldest, transports35.m[oldest])
		}
		v = &pooled35{key: key, store: b, close: close}
		transports35.m[slot] = v
	}
	v.expires = now.Add(transportTTL35)
	if v.timer != nil {
		v.timer.Stop()
	}
	v.timer = time.AfterFunc(transportTTL35, func() {
		transports35.Lock()
		defer transports35.Unlock()
		if !v.expires.After(time.Now()) {
			retire35(slot, v)
		}
	})
	return v.store, func() { transports35.Lock(); defer transports35.Unlock(); retire35(slot, v) }, nil
}

// All operations on one local identity are serialized unless explicitly
// classified read-only. Administrative changes may span targets and remain exclusive.
type gate35 struct {
	slots chan struct{}
	refs  int
}

var gates35 = struct {
	sync.Mutex
	m map[[32]byte]*gate35
}{m: make(map[[32]byte]*gate35)}

func acquire35(ctx context.Context, k [32]byte) (func(), error) {
	gates35.Lock()
	g := gates35.m[k]
	if g == nil {
		g = &gate35{slots: make(chan struct{}, 1)}
		gates35.m[k] = g
	}
	g.refs++
	gates35.Unlock()
	drop := func() {
		gates35.Lock()
		g.refs--
		if g.refs == 0 {
			delete(gates35.m, k)
		}
		gates35.Unlock()
	}
	select {
	case g.slots <- struct{}{}:
		return func() { <-g.slots; drop() }, nil
	case <-ctx.Done():
		drop()
		return nil, ctx.Err()
	}
}
