package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Only the user-facing trash dialog may request this operation. In particular,
// the ordinary patch API accepts neither delete flags nor file paths.
type trashTarget struct {
	ID      string  `json:"id"`
	Updated float64 `json:"updated"`
	Deleted float64 `json:"deleted"`
}

type trashRequest struct {
	VaultID   string        `json:"vaultId"`
	Workspace string        `json:"workspace,omitempty"`
	Serial    uint64        `json:"serial"`
	Batches   int           `json:"batches"`
	Targets   []trashTarget `json:"targets"`
}

type trashJournal struct {
	Request trashRequest `json:"request"`
	Hashes  []string     `json:"hashes"`
}

type vaultCommit struct {
	vaultPatch
	Trash     *trashJournal `json:"clearTrash,omitempty"`
	Integrity string        `json:"integrity,omitempty"`
}

type trashIndex struct {
	VaultID string            `json:"vaultId"`
	Serial  uint64            `json:"serial"`
	Current string            `json:"current"`
	Batches []json.RawMessage `json:"folderTrash"`
}

var errTrashChanged = errors.New("回收站或笔记库已变化，请重新打开后核对")

// The opaque root identity pins a human-reviewed plan to this physical
// workspace even if migration preserves the notebook ID and serial.
func (s *vaultStore) trashWorkspace() string {
	return syncSHA256([]byte("inkstone-trash-root|" + s.root))
}

func (s *vaultStore) trashIndex(r trashRequest) ([]byte, trashIndex, error) {
	var idx trashIndex
	if r.Workspace != "" && r.Workspace != s.trashWorkspace() {
		return nil, idx, errTrashChanged
	}
	if !cleanNoteID(r.VaultID) || r.Serial == 0 || r.Serial >= 1<<53-1 || r.Batches < 0 ||
		len(r.Targets) > 50000 || (len(r.Targets) == 0 && r.Batches == 0) {
		return nil, idx, errTrashChanged
	}
	raw, err := readChecked(filepath.Join(s.root, vaultState), maxStateSize)
	if err != nil {
		return nil, idx, err
	}
	if json.Unmarshal(raw, &idx) != nil || idx.VaultID != r.VaultID || !cleanNoteID(idx.Current) {
		return nil, idx, errTrashChanged
	}
	seen := make(map[string]bool, len(r.Targets))
	for _, t := range r.Targets {
		if !cleanNoteID(t.ID) || t.ID == idx.Current || seen[t.ID] {
			return nil, idx, errTrashChanged
		}
		seen[t.ID] = true
	}
	return raw, idx, nil
}

// The original .json disappears from the file index only after a guarded
// rename. No directory traversal, wildcard unlink or blob collection: shared
// attachments can be referenced by other notes, versions and older backups.
func (s *vaultStore) trashPaths(id string) (string, string) {
	dir := filepath.Join(s.root, noteDir)
	return filepath.Join(dir, id+".json"), filepath.Join(dir, ".inkstone-clearing-"+id)
}

func trashHash(path string, want trashTarget) (string, error) {
	raw, err := readChecked(path, maxNoteSize)
	if err != nil {
		return "", err
	}
	var n struct {
		trashTarget
		Trash bool `json:"trash"`
	}
	if json.Unmarshal(raw, &n) != nil || !n.Trash || n.trashTarget != want {
		return "", errTrashChanged
	}
	hash := sha256.Sum256(raw)
	return hex.EncodeToString(hash[:]), nil
}

func (s *vaultStore) prepareTrash(r trashRequest) (*trashJournal, json.RawMessage, error) {
	raw, idx, err := s.trashIndex(r)
	if err != nil {
		return nil, nil, err
	}
	if idx.Serial != r.Serial || len(idx.Batches) != r.Batches {
		return nil, nil, errTrashChanged
	}
	// Keep at least one real active note even if a malformed request purports
	// to be clearing an otherwise empty workspace.
	active, _ := s.trashPaths(idx.Current)
	b, err := readChecked(active, maxNoteSize)
	if err != nil {
		return nil, nil, err
	}
	var live struct {
		ID    string `json:"id"`
		Trash bool   `json:"trash"`
	}
	if json.Unmarshal(b, &live) != nil || live.ID != idx.Current || live.Trash {
		return nil, nil, errTrashChanged
	}
	j := &trashJournal{Request: r}
	remove := make(map[string]bool, len(r.Targets))
	for _, t := range r.Targets {
		original, staged := s.trashPaths(t.ID)
		if _, err := os.Lstat(staged); !os.IsNotExist(err) {
			return nil, nil, errors.New("清理暂存文件已存在，未覆盖任何内容")
		}
		hash, err := trashHash(original, t)
		if err != nil {
			return nil, nil, err
		}
		j.Hashes = append(j.Hashes, hash)
		remove[t.ID] = true
	}
	if r.Workspace != "" {
		entries, err := os.ReadDir(filepath.Join(s.root, noteDir))
		if err != nil {
			return nil, nil, err
		}
		for _, entry := range entries {
			id, ok := strings.CutSuffix(entry.Name(), ".json")
			if !ok || remove[id] {
				continue
			}
			if !cleanNoteID(id) {
				return nil, nil, errTrashChanged
			}
			b, err := readChecked(filepath.Join(s.root, noteDir, entry.Name()), maxNoteSize)
			var marker struct {
				ID    string `json:"id"`
				Trash bool   `json:"trash"`
			}
			if err != nil || json.Unmarshal(b, &marker) != nil || marker.ID != id || marker.Trash {
				return nil, nil, errTrashChanged
			}
		}
	}
	// Derive the new index from disk; the renderer never supplies replacement
	// settings, unrelated note data or an arbitrary list of paths to delete.
	var meta map[string]json.RawMessage
	if err := json.Unmarshal(raw, &meta); err != nil {
		return nil, nil, err
	}
	for _, key := range []string{"tabs", "recent", "noteOrder"} {
		if val, ok := meta[key]; ok {
			var ids []string
			if err := json.Unmarshal(val, &ids); err != nil {
				return nil, nil, err
			}
			kept := make([]string, 0, len(ids))
			for _, id := range ids {
				if !remove[id] {
					kept = append(kept, id)
				}
			}
			meta[key], _ = json.Marshal(kept)
		}
	}
	meta["serial"] = json.RawMessage(strconv.FormatUint(r.Serial+1, 10))
	meta["folderTrash"] = json.RawMessage("[]")
	next, err := json.Marshal(meta)
	if err != nil {
		return nil, nil, err
	}
	return j, next, validateMeta(next)
}

// The atomic state update is the commit point. A crash before it restores
// staged notes; a crash after it finishes removing only verified staged files.
// Both directions can be replayed repeatedly without touching a restored note.
func (s *vaultStore) recoverTrash(j *trashJournal) error {
	r := j.Request
	_, idx, err := s.trashIndex(r)
	if err != nil {
		return err
	}
	committed := idx.Serial == r.Serial+1
	if (!committed && idx.Serial != r.Serial) || len(r.Targets) != len(j.Hashes) ||
		(committed && len(idx.Batches) != 0) || (!committed && len(idx.Batches) != r.Batches) {
		return errTrashChanged
	}
	// Validate every staged target before touching the first one. A later
	// corrupt entry must not produce a partially executed recovery.
	for i, t := range r.Targets {
		if digest, e := hex.DecodeString(j.Hashes[i]); e != nil || len(digest) != sha256.Size {
			return errTrashChanged
		}
		original, staged := s.trashPaths(t.ID)
		if _, e := os.Lstat(staged); os.IsNotExist(e) {
			if !committed {
				if h, err := trashHash(original, t); err != nil || h != j.Hashes[i] {
					return errTrashChanged
				}
			}
			continue
		} else if e != nil {
			return e
		}
		if h, err := trashHash(staged, t); err != nil || h != j.Hashes[i] {
			return errTrashChanged
		}
		if !committed {
			if _, e := os.Lstat(original); !os.IsNotExist(e) {
				return errTrashChanged
			}
		}
	}
	for i, t := range r.Targets {
		original, staged := s.trashPaths(t.ID)
		if _, err := os.Lstat(staged); os.IsNotExist(err) {
			continue
		} else if err != nil {
			return err
		}
		if err := guardFile(staged, false); err != nil {
			return err
		}
		if committed {
			if hash, err := trashHash(staged, t); err != nil || hash != j.Hashes[i] {
				return errors.New("暂存笔记校验失败，未继续永久删除")
			}
			if err := os.Remove(staged); err != nil {
				return err
			}
		} else {
			if _, err := os.Lstat(original); !os.IsNotExist(err) {
				return errors.New("原笔记位置已占用，未覆盖已有文件")
			}
			if err := os.Rename(staged, original); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *vaultStore) clearTrash(r trashRequest) (uint64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	release, err := s.writer()
	if err != nil {
		return 0, err
	}
	defer release()
	if err := s.replay(); err != nil {
		return 0, err
	}
	if err := s.checkSyncReady(); err != nil {
		return 0, err
	}
	j, next, err := s.prepareTrash(r)
	if err != nil {
		return 0, err
	}
	for i, t := range r.Targets {
		if before, seen := s.observed.Hashes[t.ID]; seen && before != j.Hashes[i] {
			return 0, errDiskConflict
		}
	}
	raw, err := encodeCommit(vaultCommit{Trash: j})
	if err != nil || len(raw) > maxNoteSize {
		return 0, errors.New("清理记录超出大小限制")
	}
	if err := commitFile(filepath.Join(s.root, vaultJournal), raw, "", maxNoteSize); err != nil {
		return 0, err
	}
	for i, t := range r.Targets {
		original, staged := s.trashPaths(t.ID)
		if err = guardFile(original, false); err != nil {
			break
		}
		if _, exists := os.Lstat(staged); !os.IsNotExist(exists) {
			err = errTrashChanged
			break
		}
		if err = os.Rename(original, staged); err != nil {
			break
		}
		if hash, e := trashHash(staged, t); e != nil || hash != j.Hashes[i] {
			err = errTrashChanged
			break
		}
	}
	if err == nil {
		err = commitFile(filepath.Join(s.root, vaultState), next, s.observed.MetaHash, maxStateSize)
	}
	if recovery := s.replay(); recovery != nil {
		return 0, errors.Join(err, recovery)
	}
	if err != nil {
		return 0, err
	}
	return r.Serial + 1, nil
}
