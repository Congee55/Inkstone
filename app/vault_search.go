package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"

	_ "modernc.org/sqlite"
)

const searchSchema = `
 PRAGMA trusted_schema=OFF;
 PRAGMA journal_mode=MEMORY;
 CREATE TABLE IF NOT EXISTS index_state (kind TEXT PRIMARY KEY, version TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS notes(
  rowid INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, version TEXT NOT NULL, title TEXT NOT NULL, path TEXT NOT NULL,
  updated INTEGER NOT NULL, trash INTEGER NOT NULL, label TEXT NOT NULL, body TEXT NOT NULL);
 CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(data, tokenize='trigram');
 CREATE TABLE IF NOT EXISTS tags(note TEXT NOT NULL, tag TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS tasks(note TEXT NOT NULL, block TEXT NOT NULL, done INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS links(note TEXT NOT NULL, target TEXT NOT NULL, block TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS assets(note TEXT NOT NULL, asset TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS tag_idx ON tags(tag,note);
 CREATE INDEX IF NOT EXISTS tag_note_idx ON tags(note);
 CREATE INDEX IF NOT EXISTS task_idx ON tasks(note);
 CREATE INDEX IF NOT EXISTS link_idx ON links(target,note);
 CREATE INDEX IF NOT EXISTS asset_idx ON assets(asset,note);
`

const indexContentVersion = "2"

func noteIndexVersion(raw []byte) string {
	return fmt.Sprintf("%s:%x", indexContentVersion, sha256.Sum256(raw))
}

type indexRows interface{ QueryRow(string, ...any) *sql.Row }

func completeIndex(q indexRows) bool {
	var version string
	err := q.QueryRow("SELECT version FROM index_state WHERE kind = 'complete'").Scan(&version)
	return err == nil && version == indexContentVersion
}

var errIncompleteIndex = errors.New("检索索引不完整，请重建")

type indexedNode struct {
	Type    string        `json:"type"`
	Text    string        `json:"text"`
	Content []indexedNode `json:"content"`
	Attrs   struct {
		Block    string `json:"blockId"`
		Alt      string `json:"alt"`
		Name     string `json:"name"`
		Asset    string `json:"assetId"`
		DiskFile string `json:"inkstoneDiskFile"`
		Checked  bool   `json:"checked"`
	} `json:"attrs"`
	Marks []struct {
		Type  string `json:"type"`
		Attrs struct {
			Target string `json:"targetId"`
		} `json:"attrs"`
	} `json:"marks"`
}
type indexedNote struct {
	ID      string          `json:"id"`
	Title   string          `json:"title"`
	Folder  string          `json:"folder"`
	Tags    []string        `json:"tags"`
	Updated int64           `json:"updated"`
	Trash   json.RawMessage `json:"trash"`
	Doc     indexedNode     `json:"doc"`
}
type searchHit struct {
	ID      string `json:"id"`
	Excerpt string `json:"excerpt"`
}
type searchResult struct {
	Ready bool        `json:"ready"`
	Hits  []searchHit `json:"hits,omitempty"`
}

type vaultSearch struct {
	queueMu        sync.Mutex
	queued         map[string]struct{}
	mu             sync.Mutex
	dirty          atomic.Int64 // nonzero while writes/refills are pending
	ready          bool
	broken         bool
	warmRetry      []string            // non-nil until a temporarily inaccessible cold index has been fully reconciled
	retryIDs       map[string]struct{} // uncommitted derived rows; protected by mu
	lastIndexError error               // local diagnostics only; never sent to peers.
	started        atomic.Bool
	warmed         chan struct{}
}

var searchRoots sync.Map

func vaultSearchState(root string) *vaultSearch {
	cached, _ := searchRoots.LoadOrStore(root, &vaultSearch{warmed: make(chan struct{})})
	return cached.(*vaultSearch)
}

func indexFile(root string) (string, error) {
	if err := guardDir(root); err != nil {
		return "", err
	}
	dir := filepath.Join(root, ".inkstone")
	if err := os.Mkdir(dir, 0700); err != nil && !os.IsExist(err) {
		return "", err
	}
	if err := guardDir(dir); err != nil {
		return "", err
	}
	p := filepath.Join(dir, "index.db")
	for _, suffix := range []string{"", "-wal", "-shm", "-journal"} {
		if err := guardFile(p+suffix, true); err != nil {
			return "", err
		}
	}
	return p, nil
}
func openSearchDB(root string) (*sql.DB, error) {
	p, err := indexFile(root)
	if err != nil {
		return nil, err
	}
	// Convert drive-qualified Windows path to an RFC 8089 URI without losing
	// an escaped question mark or hash in the directory name.
	path := filepath.ToSlash(p)
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	u := url.URL{Scheme: "file", Path: path}
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(searchSchema); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}
func indexDelete(tx *sql.Tx, id string) error {
	if _, err := tx.Exec("DELETE FROM words WHERE rowid IN(SELECT rowid FROM notes WHERE id=?)", id); err != nil {
		return err
	}
	for _, table := range []string{"tags", "tasks", "links", "assets"} {
		if _, err := tx.Exec("DELETE FROM "+table+" WHERE note=?", id); err != nil {
			return err
		}
	}
	_, err := tx.Exec("DELETE FROM notes WHERE id=?", id)
	return err
}
func indexLower(s string) string {
	return strings.Map(unicode.ToLower, strings.ToValidUTF8(strings.ReplaceAll(s, "\x00", " "), " "))
}
func indexWrite(tx *sql.Tx, id, version string, raw []byte) error {
	var n indexedNote
	if err := json.Unmarshal(raw, &n); err != nil || n.ID != id || n.Doc.Type != "doc" {
		return errors.New("不能索引无效笔记")
	}
	if err := indexDelete(tx, id); err != nil {
		return err
	}
	var body strings.Builder
	taskRows, linkRows, assetRows := make([][]any, 0), make([][]any, 0), make([][]any, 0)
	var visit func(indexedNode, string)
	visit = func(v indexedNode, block string) {
		if v.Attrs.Block != "" {
			block = v.Attrs.Block
		}
		switch v.Type {
		case "text":
			body.WriteString(v.Text)
		case "image":
			body.WriteString(v.Attrs.Alt)
		case "attachment":
			body.WriteString(v.Attrs.Name)
		case "hardBreak":
			body.WriteByte(' ')
		}
		if v.Type == "taskItem" {
			taskRows = append(taskRows, []any{id, block, v.Attrs.Checked})
		}
		for _, m := range v.Marks {
			if m.Type == "wikiTarget" && cleanNoteID(m.Attrs.Target) {
				linkRows = append(linkRows, []any{id, m.Attrs.Target, block})
			}
		}
		for _, asset := range []string{v.Attrs.Asset, v.Attrs.DiskFile} {
			if validAsset.MatchString(asset) {
				assetRows = append(assetRows, []any{id, asset})
				break
			}
		}
		for i, c := range v.Content {
			if i > 0 && v.Type != "paragraph" && v.Type != "heading" && v.Type != "foldTitle" {
				body.WriteByte(' ')
			}
			visit(c, block)
		}
	}
	visit(n.Doc, "")
	noteTitle := strings.TrimSpace(n.Title)
	if noteTitle == "" {
		noteTitle = "无标题笔记"
	}
	text, label := indexLower(strings.Join(strings.Fields(body.String()), " ")), indexLower(strings.Join(n.Tags, " "))
	t := indexLower(noteTitle)
	r, err := tx.Exec("INSERT INTO notes(id,version,title,path,updated,trash,label,body) VALUES(?,?,?,?,?,?,?,?)", id, version, t, n.Folder, n.Updated, !strings.Contains("|null|false|0||", "|"+string(n.Trash)+"|"), label, text)
	if err != nil {
		return err
	}
	row, err := r.LastInsertId()
	if err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT INTO words(rowid,data) VALUES(?,?)", row, t+"\n"+label+"\n"+text); err != nil {
		return err
	}
	for _, tag := range n.Tags {
		if _, err = tx.Exec("INSERT INTO tags(note,tag) VALUES(?,?)", id, indexLower(tag)); err != nil {
			return err
		}
	}
	for _, table := range []struct {
		insert string
		rows   [][]any
	}{
		{"INSERT INTO tasks(note,block,done) VALUES(?,?,?)", taskRows},
		{"INSERT INTO links(note,target,block) VALUES(?,?,?)", linkRows},
		{"INSERT INTO assets(note,asset) VALUES(?,?)", assetRows},
	} {
		for _, row := range table.rows {
			if _, err = tx.Exec(table.insert, row...); err != nil {
				return err
			}
		}
	}
	return nil
}

func saveIndex(root string, work func(*sql.Tx) error) error {
	db, err := openSearchDB(root)
	if err != nil {
		return err
	}
	defer db.Close()
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = work(tx); err != nil {
		return err
	}
	return tx.Commit()
}
func rebuildSearch(root string, ids []string) error {
	return saveIndex(root, func(tx *sql.Tx) error {
		old := make(map[string]string)
		rows, err := tx.Query("SELECT id,version FROM notes")
		if err != nil {
			return err
		}
		for rows.Next() {
			var id, ver string
			if err = rows.Scan(&id, &ver); err != nil {
				rows.Close()
				return err
			}
			old[id] = ver
		}
		if err = rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		for _, id := range ids {
			if !cleanNoteID(id) {
				continue
			}
			path := filepath.Join(root, noteDir, id+".json")
			raw, readErr := indexReadCommitted(path)
			// Do not delete a valid row simply because a concurrent save or
			// an external reader currently holds the file.
			if transientIndexRead(readErr) {
				return readErr
			}
			if readErr != nil || !json.Valid(raw) {
				if err := indexDelete(tx, id); err != nil {
					return err
				}
			} else {
				if got, err := rawNoteID(raw); err != nil || got != id {
					if err := indexDelete(tx, id); err != nil {
						return err
					}
				} else {
					version := noteIndexVersion(raw)
					if version != old[id] {
						if err := indexWrite(tx, id, version, raw); err != nil {
							return err
						}
					}
				}
			}
			delete(old, id)
		}
		for id := range old {
			if err := indexDelete(tx, id); err != nil {
				return err
			}
		}
		_, err = tx.Exec("INSERT OR REPLACE INTO index_state (kind,version) VALUES ('complete',?)", indexContentVersion)
		return err
	})
}
func indexWarm(root string, ids []string) {
	s := vaultSearchState(root)
	if !s.started.CompareAndSwap(false, true) {
		return
	}
	s.dirty.Add(1)
	ids = append([]string(nil), ids...)
	go func() {
		defer s.dirty.Add(-1)
		defer close(s.warmed)
		s.mu.Lock()
		defer s.mu.Unlock()
		for hop := 0; ; hop++ {
			s.lastIndexError = rebuildSearch(root, ids)
			if !transientIndexRead(s.lastIndexError) || hop >= len(searchRecoveryPause) {
				break
			}
			s.mu.Unlock()
			time.Sleep(searchRecoveryPause[hop])
			s.mu.Lock()
		}
		s.ready = s.lastIndexError == nil
		if transientIndexRead(s.lastIndexError) {
			s.warmRetry = append([]string{}, ids...)
		} else {
			s.broken = !s.ready
		}
	}()
}

// A completed note save may atomically replace the previous inode while
// the background index worker is opening it. Retry the fully guarded read,
// not the identity check, so a busy editor need not lose the entire index.
var searchRecoveryPause = [...]time.Duration{80 * time.Millisecond, 240 * time.Millisecond, 720 * time.Millisecond}

func transientIndexRead(err error) bool {
	return err != nil && (errors.Is(err, errVaultChangedDuringOpen) || platformTemporaryIndexRead(err))
}

func indexReadCommitted(path string) ([]byte, error) {
	for attempt := 0; ; attempt++ {
		raw, err := readChecked(path, maxNoteSize)
		if !errors.Is(err, errVaultChangedDuringOpen) || attempt == 7 {
			return raw, err
		}
		time.Sleep(time.Duration(attempt+1) * time.Millisecond)
	}
}

func indexNotesCommitted(root string, notes []json.RawMessage, deleted []string) {
	s := vaultSearchState(root)
	if !s.started.Load() {
		return
	}
	// Track IDs only. Resolve their newest committed bytes under the index lock
	// instead of retaining documents or letting a late worker restore stale rows.
	ids := append([]string(nil), deleted...)
	for _, n := range notes {
		if id, err := rawNoteID(n); err == nil {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return
	}
	// A burst of editor saves often invalidates an in-progress guarded read.
	// Coalesce IDs under a separate lock. No caller on the save path waits for SQL.
	s.queueMu.Lock()
	defer s.queueMu.Unlock()
	start := s.queued == nil
	if start {
		s.queued = make(map[string]struct{})
	}
	for _, id := range ids {
		s.queued[id] = struct{}{}
	}
	if !start {
		return
	}
	s.dirty.Add(1)
	go func() {
		defer s.dirty.Add(-1)
		<-s.warmed
		for {
			time.Sleep(12 * time.Millisecond)
			s.queueMu.Lock()
			if len(s.queued) == 0 {
				s.queued = nil
				s.queueMu.Unlock()
				return
			}
			batch := s.queued
			s.queued = make(map[string]struct{})
			s.queueMu.Unlock()
			// The original committed files stay authoritative. On rollback
			// keep every affected ID, so a later unrelated save can heal both
			// rows. Report "not ready" until the entire transaction verifies.
			for hop := 0; ; hop++ {
				s.mu.Lock()
				if s.broken {
					s.mu.Unlock()
					break
				}
				for id := range s.retryIDs {
					batch[id] = struct{}{}
				}
				var e error
				if s.warmRetry != nil {
					all := make(map[string]bool, len(s.warmRetry)+len(batch))
					for _, id := range s.warmRetry {
						all[id] = true
					}
					for id := range batch {
						all[id] = true
					}
					ids := make([]string, 0, len(all))
					for id := range all {
						ids = append(ids, id)
					}
					e = rebuildSearch(root, ids)
				} else {
					e = updateCommittedIndex(root, batch)
				}
				s.lastIndexError = e
				if e == nil {
					s.retryIDs = nil
					s.warmRetry = nil
					s.ready = true
					s.mu.Unlock()
					break
				}
				s.ready = false
				s.retryIDs = batch
				if errors.Is(e, errIncompleteIndex) {
					s.broken = true
				}
				again := !s.broken && transientIndexRead(e) && hop < len(searchRecoveryPause)
				s.mu.Unlock()
				if !again {
					break
				}
				time.Sleep(searchRecoveryPause[hop])
			}
		}
	}()
}
func updateCommittedIndex(root string, ids map[string]struct{}) error {
	return saveIndex(root, func(tx *sql.Tx) error {
		if !completeIndex(tx) {
			return errIncompleteIndex
		}
		for id := range ids {
			if !cleanNoteID(id) {
				continue
			}
			path := filepath.Join(root, noteDir, id+".json")
			raw, e := indexReadCommitted(path)
			if os.IsNotExist(e) {
				if e = indexDelete(tx, id); e != nil {
					return e
				}
				continue
			}
			if e != nil {
				return e
			}
			if e = indexWrite(tx, id, noteIndexVersion(raw), raw); e != nil {
				return e
			}
		}
		return nil
	})
}
func searchVault(root, term, exclude string, limit int) (searchResult, error) {
	var response searchResult
	term = indexLower(strings.TrimSpace(term))
	if len(term) > 1024 || limit < 1 || limit > 100 || (exclude != "" && !cleanNoteID(exclude)) {
		return response, errors.New("无效的检索参数")
	}
	s := vaultSearchState(root)
	if s.dirty.Load() > 0 {
		return response, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.ready || s.broken || s.dirty.Load() > 0 {
		return response, nil
	}
	p := filepath.Join(root, ".inkstone", "index.db")
	if _, err := os.Lstat(p); os.IsNotExist(err) {
		// A removed derived index is not an authoritative empty result. Never
		// implicitly create an empty database in the query path.
		s.ready = false
		return response, nil
	}
	db, err := openSearchDB(root)
	if err != nil {
		return response, err
	}
	defer db.Close()
	if !completeIndex(db) {
		s.ready = false
		return response, nil
	}
	stmt := `SELECT n.id, substr(n.body,max(instr(n.body,?)-18,1),82)
 FROM notes n WHERE n.trash=0 AND n.id<>? AND
 (instr(n.title,?)>0 OR EXISTS(SELECT 1 FROM tags t WHERE t.note=n.id AND instr(t.tag,?)>0) OR instr(n.body,?)>0)`
	args := []any{term, exclude, term, term, term}
	if len([]rune(term)) >= 3 {
		stmt += ` AND n.rowid IN(SELECT rowid FROM words WHERE words MATCH ?)`
		args = append(args, `"`+strings.ReplaceAll(term, `"`, `""`)+`"`)
	}
	stmt += ` ORDER BY CASE WHEN n.title=? THEN 4 WHEN instr(n.title,?)=1 THEN 3
  WHEN instr(n.title,?)>0 THEN 2 WHEN EXISTS(SELECT 1 FROM tags t WHERE t.note=n.id AND instr(t.tag,?)>0) THEN 1 ELSE 0 END DESC,n.updated DESC,n.id LIMIT ?`
	args = append(args, term, term, term, term, limit)
	ctx, cancel := context.WithTimeout(context.Background(), 2500*time.Millisecond)
	defer cancel()
	rows, err := db.QueryContext(ctx, stmt, args...)
	if err != nil {
		return response, err
	}
	defer rows.Close()
	response.Ready = true
	for rows.Next() {
		var h searchHit
		if err = rows.Scan(&h.ID, &h.Excerpt); err != nil {
			return searchResult{}, err
		}
		response.Hits = append(response.Hits, h)
	}
	if err = rows.Err(); err != nil {
		return searchResult{}, err
	}
	return response, nil
}
