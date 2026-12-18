package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// An on-demand audit, never part of the normal note loading path. It scans
// references in history and trash as well as live documents. It never removes,
// rewrites, normalizes, moves or quarantines any files. It is not a GC oracle.
type vaultHealth struct {
	ReadOnly       bool         `json:"readOnly"`
	Source         string       `json:"source"`
	Issues         []vaultIssue `json:"issues"`
	NoteBytes      int64        `json:"noteBytes"`
	AssetBytes     int64        `json:"assetBytes"`
	HistoryBytes   int64        `json:"historyBytes"`
	NoteCount      int          `json:"noteCount"`
	AssetCount     int          `json:"assetCount"`
	AssetReads     int64        `json:"assetReads"`
	AssetReadBytes int64        `json:"assetReadBytes"`
	VerifiedBytes  int64        `json:"verifiedBytes"`
	IndexMS        float64      `json:"indexMs"`
	WriteMS        float64      `json:"writeMs"`
	ScanMS         float64      `json:"scanMs"`
}
type assetCheck struct {
	id      string
	history bool
	size    int64
}

// Only IDs, never a path supplied by JSON, are used to open assets.
func collectVaultRefs(b []byte) ([]assetCheck, int64, error) {
	var obj struct {
		Doc      json.RawMessage `json:"doc"`
		Versions json.RawMessage `json:"versions"`
	}
	if err := json.Unmarshal(b, &obj); err != nil {
		return nil, 0, errBadDocument
	}
	var refs []assetCheck
	var walk func(any, bool) error
	walk = func(x any, history bool) error {
		switch y := x.(type) {
		case []any:
			for _, child := range y {
				if err := walk(child, history); err != nil {
					return err
				}
			}
		case map[string]any:
			if y["type"] == "image" || y["type"] == "attachment" {
				attrs, ok := y["attrs"].(map[string]any)
				if !ok {
					return errBadDocument
				}
				id, _ := attrs["assetId"].(string)
				legacy, _ := attrs[diskRef].(string)
				if id != "" && legacy != "" {
					return errBadDocument
				}
				if legacy != "" {
					id = legacy
				}
				if !validAsset.MatchString(id) {
					return errBadDocument
				}
				ref := assetCheck{id: id, history: history, size: -1}
				if size, ok := attrs["size"].(float64); ok {
					if size < 0 || size > maxAssetSize || float64(int64(size)) != size {
						return errBadDocument
					}
					ref.size = int64(size)
				}
				refs = append(refs, ref)
			}
			for k, v := range y {
				if k == "attrs" {
					continue
				}
				if err := walk(v, history); err != nil {
					return err
				}
			}
		}
		return nil
	}
	var doc any
	if json.Unmarshal(obj.Doc, &doc) != nil || walk(doc, false) != nil {
		return refs, 0, errBadDocument
	}
	var n int64
	if len(obj.Versions) > 0 {
		var versions []any
		if json.Unmarshal(obj.Versions, &versions) != nil || walk(versions, true) != nil {
			return refs, 0, errBadDocument
		}
		n = int64(len(obj.Versions))
	}
	return refs, n, nil
}

func checkJournalAssets(root string, b []byte) error {
	refs, _, err := collectVaultRefs(b)
	if err != nil {
		return err
	}
	seen := make(map[string]int64)
	for _, r := range refs {
		n, ok := seen[r.id]
		if !ok {
			raw, e := readChecked(filepath.Join(root, attachmentDir, r.id), maxAssetSize)
			if e != nil || vaultHash(raw) != r.id[:64] {
				return errBadJournal
			}
			n = int64(len(raw))
			seen[r.id] = n
		}
		if r.size >= 0 && r.size != n {
			return errBadJournal
		}
	}
	return nil
}

func (s *vaultStore) health() (vaultHealth, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	started := time.Now()
	out := vaultHealth{IndexMS: s.indexMS, WriteMS: s.writeMS, AssetReads: s.assetReads.Load(), AssetReadBytes: s.assetReadBytes.Load(), Source: "disk"}
	// This is not an alternative way to write pending data: no invocation of
	// s.index(), s.replay() or indexWarm while auditing.
	if s.readOnly == "" {
		if err := s.checkRoot(); err != nil {
			s.rescue("identity", vaultMarker, "库标识或目录结构损坏，已停止写入。")
		}
	}
	if _, err := os.Lstat(filepath.Join(s.root, vaultJournal)); !os.IsNotExist(err) {
		raw, e := readChecked(filepath.Join(s.root, vaultJournal), maxNoteSize)
		if _, e2 := decodeJournal(raw); e != nil || e2 != nil {
			s.rescue("journal", vaultJournal, "未提交日志损坏。检查过程未重放。")
		} else {
			s.addIssue(vaultIssue{Code: "pending", Path: vaultJournal, Message: "有待恢复的提交记录；只读检查未重放。"})
		}
	}
	ids, err := s.noteIDs()
	if err != nil {
		return out, err
	}
	meta, _, e := s.state()
	if e != nil || meta == nil && len(ids) > 0 {
		s.rescue("metadata", vaultState, "库编号或元数据异常，只读保全现有文件。")
	} else if s.known && s.observed.MetaHash != optionalHash(meta) && s.readOnly == "" {
		s.rescue("conflict", vaultState, "磁盘状态与当前已加载版本不同。")
	}
	type location struct {
		id      string
		history bool
		size    int64
	}
	links := map[string][]location{}
	for _, id := range ids {
		b, err := s.diskNote(id)
		if err != nil || b == nil {
			s.noteFault(id, "note", "文档缺失、格式异常或版本不兼容。")
			continue
		}
		if h, ok := s.observed.Hashes[id]; ok && h != vaultHash(b) {
			s.noteFault(id, "conflict", "文件修改时间或内容指纹已发生变化。")
		}
		out.NoteCount++
		out.NoteBytes += int64(len(b))
		refs, n, e := collectVaultRefs(b)
		out.HistoryBytes += n
		if e != nil {
			s.noteFault(id, "reference", "正文或历史中存在无效的附件引用。")
		}
		for _, r := range refs {
			links[r.id] = append(links[r.id], location{id, r.history, r.size})
		}
	}
	dir := filepath.Join(s.root, attachmentDir)
	var entries []os.DirEntry
	if err := guardDir(dir); err == nil {
		entries, err = os.ReadDir(dir)
		if err != nil {
			return out, err
		}
	} else {
		s.addIssue(vaultIssue{Code: "asset-dir", Path: attachmentDir, Message: "无法读取原件目录。"})
	}
	for _, entry := range entries {
		if id := entry.Name(); validAsset.MatchString(id) {
			if _, ok := links[id]; !ok {
				links[id] = nil
			}
		}
	}
	for id, owners := range links {
		raw, e := readChecked(filepath.Join(dir, id), maxAssetSize)
		status := ""
		if e != nil {
			status = "原件缺失、过大或无法读取"
		} else {
			out.AssetCount++
			out.AssetBytes += int64(len(raw))
			out.VerifiedBytes += int64(len(raw))
			if vaultHash(raw) != strings.SplitN(id, ".", 2)[0] {
				status = "原件 SHA-256 校验失败"
			}
		}
		if len(owners) == 0 && status != "" {
			owners = []location{{size: -1}}
		}
		for _, loc := range owners {
			problem := status
			if problem == "" && loc.size >= 0 && loc.size != int64(len(raw)) {
				problem = "原件与引用长度不符"
			}
			if problem == "" {
				continue
			}
			kind := "asset"
			if loc.history {
				kind = "history-asset"
				problem = "历史版本：" + problem
			}
			s.addIssue(vaultIssue{Code: kind, Path: attachmentDir + "/" + id, AssetID: id, NoteID: loc.id, Message: problem + "。未改写任何文件。"})
		}
	}
	out.Issues = s.issues()
	out.ReadOnly = s.readOnly != ""
	if out.ReadOnly {
		out.Source = "rescue"
	}
	out.ScanMS = float64(time.Since(started).Microseconds()) / 1e3
	return out, nil
}
