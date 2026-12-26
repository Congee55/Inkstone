//go:build windows

package main

import (
	"errors"
	webview "github.com/jchv/go-webview2"
	"os"
)

func registerVaultSearch(app webview.WebView, get func() (*vaultStore, error)) error {
	if err := app.Bind("inkVaultSearch", func(term, exclude string, limit int) (searchResult, error) {
		s, err := get()
		if err != nil {
			return searchResult{}, err
		}
		s.mu.Lock()
		root := s.root
		err = s.checkRoot()
		s.mu.Unlock()
		if err != nil {
			return searchResult{}, err
		}
		response, err := searchVault(root, term, exclude, limit)
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.root != root {
			return searchResult{}, nil
		}
		if err != nil {
			return searchResult{}, errors.New("检索索引暂不可用，笔记原件未改变")
		}
		return response, nil
	}); err != nil {
		return err
	}
	return app.Bind("inkVaultRebuildSearch", func() error {
		s, err := get()
		if err != nil {
			return err
		}
		info, err := s.index()
		if err != nil || info.ReadOnly || len(info.Issues) > 0 {
			return errors.New("请先处理笔记库故障，再重建索引")
		}
		s.mu.Lock()
		root := s.root
		s.mu.Unlock()
		state := vaultSearchState(root)
		state.dirty.Add(1)
		defer state.dirty.Add(-1)
		state.mu.Lock()
		defer state.mu.Unlock()
		p, err := indexFile(root)
		if err != nil {
			return err
		}
		// Acquire the current list only after taking the index lock so an
		// earlier commit cannot be indexed and then dropped by an old snapshot.
		s.mu.Lock()
		if s.root != root || s.readOnly != "" {
			s.mu.Unlock()
			return errors.New("笔记库已切换或进入只读模式")
		}
		ids, listErr := s.noteIDs()
		s.mu.Unlock()
		if listErr != nil {
			return listErr
		}
		state.ready = false
		if err = os.Remove(p); err != nil && !os.IsNotExist(err) {
			return err
		}
		err = rebuildSearch(root, ids)
		state.lastIndexError=err
		if err==nil{state.warmRetry=nil;state.retryIDs=nil}
		state.broken = err != nil
		state.ready = !state.broken
		if err != nil {
			return errors.New("无法重建派生索引，笔记原件未改变")
		}
		return nil
	})
}
