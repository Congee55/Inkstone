package main

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

// A path is the default namespace, not the logical vault ID: restoring the
// very same ID to another directory must not pick up unsaved drafts. A user
// move is the one exception: the live writer's IDB lease follows the verified
// copy. Keep aliases in the private profile, not in the source, ZIP or sync.
// Retire the old path into a separate namespace if it is selected later.
const cacheRouteFile = "vault-cache-routes-v2.json"

func cacheRouteFor(root string) string { return vaultHash([]byte(root))[:16] }
func (s *vaultStore) cacheID() string {
	if s.cacheScope != "" {
		return s.cacheScope
	}
	return cacheRouteFor(s.root)
}
func (s *vaultStore) readCacheRoutes() (map[string]string, []byte, error) {
	routes := map[string]string{}
	raw, e := readOptional(filepath.Join(s.configHome, cacheRouteFile), 1<<20)
	if e != nil {
		return nil, nil, e
	}
	if raw == nil {
		return routes, nil, nil
	}
	if json.Unmarshal(raw, &routes) != nil || routes == nil {
		return nil, nil, errors.New("本机缓存映射无效，未加载其他笔记库的草稿")
	}
	used := map[string]bool{}
	for k, v := range routes {
		_, ek := hex.DecodeString(k)
		_, ev := hex.DecodeString(v)
		if ek != nil || ev != nil || len(k) != 16 || len(v) != 16 || used[v] {
			return nil, nil, errors.New("缓存标识不完整或重复，未混用两个笔记库")
		}
		used[v] = true
	}
	return routes, raw, nil
}
func (s *vaultStore) loadCacheRoute() error {
	routes, _, e := s.readCacheRoutes()
	if e == nil {
		s.cacheScope = routes[cacheRouteFor(s.root)]
	}
	return e
}
func (s *vaultStore) routeMove(dest string, location []byte) error {
	routes, before, e := s.readCacheRoutes()
	if e != nil {
		return e
	}
	current, next := cacheRouteFor(s.root), cacheRouteFor(dest)
	if current == next || routes[current] != "" && routes[current] != s.cacheID() || routes[next] != "" {
		return errors.New("待迁目录曾关联其他本机缓存，请换用新的独立目录")
	}
	scope := s.cacheID()
	routes[next] = scope
	routes[current] = cacheRouteFor("retired:" + scope + ":" + current + ":" + next)
	raw, e := json.Marshal(routes)
	if e != nil || len(raw) > 1<<20 {
		return errors.New("缓存映射超出上限，未切换笔记库")
	}
	path := filepath.Join(s.configHome, cacheRouteFile)
	if e := commitFile(path, raw, optionalHash(before), 1<<20); e != nil {
		return e
	}
	if e := saveAtomic(s.config, location); e != nil {
		// Do not overwrite a third-party change to this profile on rollback.
		if before != nil {
			_ = commitFile(path, before, vaultHash(raw), 1<<20)
		} else if b, err := readChecked(path, 1<<20); err == nil && vaultHash(b) == vaultHash(raw) {
			_ = os.Remove(path)
		}
		return e
	}
	s.cacheScope = scope
	return nil
}
