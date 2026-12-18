//go:build save_fixture

package main

// Opt-in only. Compiled by tests/save-native-e2e.mjs and never linked into
// the app. This test transport operates on one fresh t.TempDir vault and has
// no listener, network, path argument, secret or arbitrary command interface.

import (
	"bufio"
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"testing"
)

func TestSaveRendererFixture(t *testing.T) {
	if os.Getenv("INKSTONE_SAVE_FIXTURE") != "synthetic" {
		t.Skip("use tests/save-native-e2e.mjs")
	}
	store, _ := tempVault(t)
	b := &assetBridge{}
	var release func()
	defer func() {
		if release != nil {
			release()
		}
	}()
	input := bufio.NewScanner(os.Stdin)
	input.Buffer(make([]byte, 4096), 4<<20)
	output := json.NewEncoder(os.Stdout)
	for input.Scan() {
		var q struct {
			Name  string
			Key   int
			Value json.RawMessage
		}
		if err := json.Unmarshal(input.Bytes(), &q); err != nil {
			t.Fatal(err)
		}
		if q.Name == "stop" {
			return
		}
		run := func() (any, error) {
			var id string
			_ = json.Unmarshal(q.Value, &id)
			switch q.Name {
			case "inkVaultIndex":
				return store.index()
			case "inkVaultInfo":
				return store.info(id)
			case "inkVaultClearTrash":
				var req trashRequest
				if err := json.Unmarshal(q.Value, &req); err != nil {
					return nil, err
				}
				return store.clearTrash(req)
			case "inkVaultWrite":
				var patch vaultPatch
				if err := json.Unmarshal(q.Value, &patch); err != nil {
					return nil, err
				}
				return store.writeVerified(patch)
			case "inkVaultReadRefs":
				store.mu.Lock()
				defer store.mu.Unlock()
				raw, err := store.readNoteBytes(id)
				if err != nil {
					return nil, err
				}
				return store.materializeNote(raw)
			case "inkVaultAsset":
				var req assetRequest
				if err := json.Unmarshal(q.Value, &req); err != nil {
					return nil, err
				}
				return b.call(store, req)
			case "inkVaultFingerprint":
				return store.fingerprint(id)
			case "inkVaultObservedHashes":
				return maps.Clone(store.observed.Hashes), nil
			case "inkVaultHealth":
				return store.health()
			case "hold":
				if release != nil {
					return nil, errors.New("already held")
				}
				other := reopenFaultVault(t, store)
				var e error
				release, e = other.writer()
				return true, e
			case "release":
				if release == nil {
					return nil, errors.New("not held")
				}
				release()
				release = nil
				return true, nil
			case "reopen":
				store = reopenFaultVault(t, store)
				b = &assetBridge{}
				return true, nil
			case "breakJournal":
				putFault(t, store, vaultJournal, []byte("{broken"))
				return true, nil
			case "corrupt", "external", "raw":
				if !cleanNoteID(id) {
					return nil, errBadDocument
				}
				name := filepath.Join(noteDir, id+".json")
				data := rawFault(t, store, name)
				if q.Name == "raw" {
					return string(data), nil
				}
				if q.Name == "corrupt" {
					putFault(t, store, name, []byte("{bad"))
					return true, nil
				}
				var doc map[string]any
				if err := json.Unmarshal(data, &doc); err != nil {
					return nil, err
				}
				doc["title"] = "第二个编辑器"
				raw, err := json.Marshal(doc)
				if err != nil {
					return nil, err
				}
				putFault(t, store, name, raw)
				return true, nil
			}
			return nil, errors.New("unsupported fixture request")
		}
		value, err := run()
		msg := ""
		if err != nil {
			msg = err.Error()
		}
		if e := output.Encode(map[string]any{"key": q.Key, "value": value, "error": msg}); e != nil {
			t.Fatal(e)
		}
	}
	if err := input.Err(); err != nil {
		t.Fatal(err)
	}
}
