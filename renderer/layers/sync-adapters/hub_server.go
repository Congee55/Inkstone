// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	c "inkstone/synccore"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

type HubServer struct {
	mu      sync.Mutex
	access  map[string]Grant
	acl     string
	cursor  string
	changed chan struct{}
	store   *Folder
	lock    *os.File
}

func hubRandom() string           { var b [32]byte; rand.Read(b[:]); return hex.EncodeToString(b[:]) }
func grantID(token string) string { v := sha256.Sum256([]byte(token)); return hex.EncodeToString(v[:]) }
func InitHub(dir string) (string, error) {
	if err := os.Mkdir(dir, 0700); err != nil {
		return "", err
	}
	for _, child := range []string{"store", "state"} {
		if e := os.Mkdir(filepath.Join(dir, child), 0700); e != nil {
			return "", e
		}
	}
	token := hubRandom()
	id := grantID(token)
	data, _ := json.Marshal(map[string]Grant{id: {ID: id, Owner: true}})
	if e := os.WriteFile(filepath.Join(dir, "access.json"), data, 0600); e != nil {
		return "", e
	}
	return token, nil
}
func OpenHub(dir string) (*HubServer, error) {
	lock, e := os.OpenFile(filepath.Join(dir, "state", "server.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if e != nil {
		return nil, e
	}
	ok := false
	defer func() {
		if !ok {
			lock.Close()
		}
	}()
	if e = lockFile(lock); e != nil {
		return nil, e
	}
	h := &HubServer{acl: filepath.Join(dir, "access.json"), changed: make(chan struct{}), cursor: hubRandom(), lock: lock}
	data, e := os.ReadFile(h.acl)
	if e != nil {
		return nil, e
	}
	if json.Unmarshal(data, &h.access) != nil || len(h.access) == 0 {
		return nil, c.ErrIntegrity
	}
	owners := 0
	for id, a := range h.access {
		if !hubToken.MatchString(id) || id != a.ID {
			return nil, c.ErrIntegrity
		}
		if a.Owner && !a.Revoked {
			owners++
		}
	}
	if owners != 1 {
		return nil, c.ErrIntegrity
	}
	h.store, e = NewFolder(filepath.Join(dir, "store"), filepath.Join(dir, "state"))
	if e != nil {
		return nil, e
	}
	ok = true
	return h, nil
}
func (h *HubServer) Close() error { return errors.Join(h.store.Close(), h.lock.Close()) }
func (h *HubServer) signal() {
	close(h.changed)
	h.changed = make(chan struct{})
	h.cursor = hubRandom()
}
func (h *HubServer) save(grant Grant, replaced ...string) error {
	next := make(map[string]Grant, len(h.access)+1)
	for k, g := range h.access {
		next[k] = g
	}
	for _, id := range replaced {
		delete(next, id)
	}
	next[grant.ID] = grant
	f, e := os.CreateTemp(filepath.Dir(h.acl), "access-*")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	if e = errors.Join(json.NewEncoder(f).Encode(next), f.Sync(), f.Close()); e != nil {
		return e
	}
	if e = os.Rename(f.Name(), h.acl); e != nil {
		return e
	}
	h.access = next
	h.signal()
	return nil
}

var pairedDeviceID = regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")

func (h *HubServer) admin(w http.ResponseWriter, r *http.Request) {
	var event HubEvent
	switch {
	case r.Method == "GET" && r.URL.Path == "/v1/access":
	case r.Method == "POST" && strings.HasPrefix(r.URL.Path, "/v1/access-device/"):
		// Never hand the owner's reusable token to a paired phone. Fix the newly issued capability to the expected device before returning it.
		device := strings.TrimPrefix(r.URL.Path, "/v1/access-device/")
		if !pairedDeviceID.MatchString(device) {
			w.WriteHeader(400)
			return
		}
		activeCount := 0
		for _, grant := range h.access {
			if !grant.Revoked {
				activeCount++
				if grant.Device == device {
					w.WriteHeader(409)
					return
				}
			}
		}
		if activeCount >= 512 || len(h.access) >= 8192 {
			w.WriteHeader(409)
			return
		}
		event.Secret = hubRandom()
		if h.save(Grant{ID: grantID(event.Secret), Device: device}) != nil {
			w.WriteHeader(500)
			return
		}
	case r.Method == "POST" && r.URL.Path == "/v1/access":
		if len(h.access) >= 512 {
			w.WriteHeader(409)
			return
		}
		event.Secret = hubRandom()
		if h.save(Grant{ID: grantID(event.Secret)}) != nil {
			w.WriteHeader(500)
			return
		}
	case r.Method == "POST" && strings.HasPrefix(r.URL.Path, "/v1/access/"):
		old := strings.TrimPrefix(r.URL.Path, "/v1/access/")
		prior, ok := h.access[old]
		if !ok || !prior.Revoked || prior.Owner {
			w.WriteHeader(403)
			return
		}
		for _, a := range h.access {
			if prior.Device != "" && a.Device == prior.Device && !a.Revoked {
				w.WriteHeader(409)
				return
			}
		}
		event.Secret = hubRandom()
		if h.save(Grant{ID: grantID(event.Secret), Device: prior.Device}, old) != nil {
			w.WriteHeader(500)
			return
		}
	case r.Method == "DELETE" && strings.HasPrefix(r.URL.Path, "/v1/access/"):
		id := strings.TrimPrefix(r.URL.Path, "/v1/access/")
		g, ok := h.access[id]
		if !ok || g.Owner {
			w.WriteHeader(403)
			return
		}
		g.Revoked = true
		if h.save(g) != nil {
			w.WriteHeader(500)
			return
		}
	default:
		w.WriteHeader(405)
		return
	}
	for _, g := range h.access {
		event.Grants = append(event.Grants, g)
	}
	slices.SortFunc(event.Grants, func(a, b Grant) int { return strings.Compare(a.ID, b.ID) })
	json.NewEncoder(w).Encode(event)
}

var hubKey = regexp.MustCompile("^((devices|previews)/[a-f0-9-]{36}[.]json|objects/[0-9a-f]{64}|meta/(vault|backup)[.]json|checks/[0-9a-f-]{36}/probes/[a-z0-9]+)$")

func (h *HubServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if r.TLS == nil || r.URL.RawPath != "" || r.Header.Get("Origin") != "" || !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
		w.WriteHeader(403)
		return
	}
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !hubToken.MatchString(token) {
		w.WriteHeader(403)
		return
	}
	id := grantID(token)
	h.mu.Lock()
	defer h.mu.Unlock()
	g, ok := h.access[id]
	if !ok || g.Revoked {
		w.WriteHeader(403)
		return
	}
	ctx := r.Context()
	switch {
	case r.URL.Path == "/v1/changes" && r.Method == "GET":
		if r.URL.Query().Get("after") == h.cursor {
			changed := h.changed
			h.mu.Unlock()
			select {
			case <-ctx.Done():
			case <-changed:
			case <-time.After(1500 * time.Millisecond):
			}
			h.mu.Lock()
			if current, ok := h.access[id]; !ok || current.Revoked {
				w.WriteHeader(403)
				return
			}
		}
		json.NewEncoder(w).Encode(HubEvent{Cursor: h.cursor})
		return
	case strings.HasPrefix(r.URL.Path, "/v1/access"):
		if !g.Owner {
			w.WriteHeader(403)
			return
		}
		h.admin(w, r)
		return
	case r.URL.Path == "/v1/list" && r.Method == "GET":
		prefix := r.URL.Query().Get("prefix")
		result, e := h.store.List(ctx, prefix)
		if e != nil {
			w.WriteHeader(400)
			return
		}
		json.NewEncoder(w).Encode(result)
		return
	}
	k := strings.TrimPrefix(r.URL.Path, "/v1/data/")
	if k == r.URL.Path || !hubKey.MatchString(k) {
		w.WriteHeader(404)
		return
	}
	if r.Method == "GET" {
		f, info, e := h.store.Get(ctx, k)
		if errors.Is(e, c.ErrNotFound) {
			w.WriteHeader(404)
			return
		}
		if e != nil {
			w.WriteHeader(500)
			return
		}
		defer f.Close()
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Length", strconv.FormatInt(info.Size, 10))
		w.Header().Set("ETag", `"`+info.Validator+`"`)
		h.mu.Unlock()
		defer h.mu.Lock()
		io.Copy(w, f)
		return
	}
	if r.Method != "PUT" || r.ContentLength < 0 || r.ContentLength > 32<<20 {
		w.WriteHeader(400)
		return
	}
	etag := r.Header.Get("If-Match")
	v := ""
	if etag != "" {
		v = strings.Trim(etag, `"`)
		if !hubToken.MatchString(v) || etag != `"`+v+`"` || r.Header.Get("If-None-Match") != "" {
			w.WriteHeader(400)
			return
		}
	} else if r.Header.Get("If-None-Match") != "*" {
		w.WriteHeader(428)
		return
	}
	if strings.HasPrefix(k, "meta/") && !g.Owner {
		w.WriteHeader(403)
		return
	}
	if v != "" && (strings.HasPrefix(k, "objects/") || strings.HasPrefix(k, "meta/")) {
		w.WriteHeader(412)
		return
	}
	h.mu.Unlock()
	payload, e := io.ReadAll(io.LimitReader(r.Body, r.ContentLength+1))
	h.mu.Lock()
	if e != nil || int64(len(payload)) != r.ContentLength {
		w.WriteHeader(400)
		return
	}
	g, ok = h.access[id]
	if !ok || g.Revoked {
		w.WriteHeader(403)
		return
	}
	manifest := strings.HasPrefix(k, "devices/")
	hint := strings.HasPrefix(k, "previews/")
	if manifest || hint || strings.HasPrefix(k, "catalog32/") {
		_, name, _ := strings.Cut(k, "/")
		device := strings.TrimSuffix(name, ".json")
		bootstrap := false
		if manifest && g.Owner && v == "" {
			f, _, err := h.store.Get(ctx, "meta/vault.json")
			if err == nil {
				f.Close()
			} else if errors.Is(err, c.ErrNotFound) {
				bootstrap = true
			} else {
				w.WriteHeader(500)
				return
			}
		}
		if !bootstrap {
			if g.Device == "" {
				if v != "" {
					w.WriteHeader(403)
					return
				}
				for _, other := range h.access {
					if other.Device == device {
						w.WriteHeader(403)
						return
					}
				}
				if f, _, err := h.store.Get(ctx, k); err == nil {
					f.Close()
					w.WriteHeader(412)
					return
				} else if !errors.Is(err, c.ErrNotFound) {
					w.WriteHeader(500)
					return
				}
				// Reserve the previously absent path before publishing any bytes.
				g.Device = device
				if h.save(g) != nil {
					w.WriteHeader(500)
					return
				}
			}
			if device != g.Device {
				w.WriteHeader(403)
				return
			}
		}
	}
	info, e := h.store.Put(ctx, k, bytes.NewReader(payload), r.ContentLength, &v)
	if errors.Is(e, c.ErrPrecondition) {
		w.WriteHeader(412)
		return
	}
	if e != nil {
		w.WriteHeader(500)
		return
	}
	if hint || manifest || k == "meta/vault.json" {
		h.signal()
	}
	w.Header().Set("ETag", `"`+info.Validator+`"`)
	w.WriteHeader(200)
}
