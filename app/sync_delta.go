package main

// Sync v2 is a closed projection, not "marshal the vault, then delete keys".
// All writes are content-addressed except the last, conditional manifest.
// Notes, attachments and local history stay in their original vault files.
import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"
)

const (
	deltaName        = "manifest.json"
	deltaProtocol    = "inkstone-delta"
	deltaLimit       = 8 << 20
	deltaNoteLimit   = 48 << 20 // individual note transfer only, never a whole-vault snapshot
	deltaReviewLimit = 48 << 20
)

type deltaEntry struct {
	Hash     string   `json:"hash,omitempty"`
	Assets   []string `json:"assets,omitempty"`
	Deleted  bool     `json:"deleted,omitempty"`
	Created  int64    `json:"created,omitempty"`
	Updated  int64    `json:"updated,omitempty"`
	Revision uint64   `json:"revision,omitempty"`
}

func (x deltaEntry) same(y deltaEntry) bool {
	return x.Deleted == y.Deleted && x.Hash == y.Hash && slices.Equal(x.Assets, y.Assets)
}

type deltaManifest struct {
	Kind       string                `json:"kind"`
	Version    int                   `json:"version"`
	Vault      string                `json:"vaultId"`
	Generation uint64                `json:"generation"`
	Folders    []string              `json:"folders"`
	Notes      map[string]deltaEntry `json:"notes"`
}
type deltaBody struct {
	ID     string         `json:"id"`
	Title  string         `json:"title"`
	Folder string         `json:"folder"`
	Tags   []string       `json:"tags"`
	Doc    map[string]any `json:"doc"`
	Star   bool           `json:"star"`
	Schema int            `json:"schemaVersion"`
}
type deltaNote struct {
	deltaBody
	Created  int64  `json:"created"`
	Updated  int64  `json:"updated"`
	Revision uint64 `json:"revision"`
	Trash    bool   `json:"trash"`
}
type deltaRow struct {
	Mode string     `json:"mode"`
	ID   string     `json:"id"`
	Note *deltaNote `json:"note,omitempty"`
}
type deltaReport struct {
	Breakdown  *deltaBreakdown `json:"breakdown,omitempty"`
	Ticket     string          `json:"ticket,omitempty"`
	Rows       []deltaRow      `json:"rows,omitempty"`
	Folders    []string        `json:"folders,omitempty"`
	NoteCount  int             `json:"noteCount"`
	TrashCount int             `json:"trashCount"`
	Notes      int             `json:"notes"`
	Assets     int             `json:"assets"`
	Bytes      int64           `json:"bytes"`
}
type deltaDisk struct {
	data                    deltaManifest
	route, stamp, workspace string
	raw                     map[string][]byte
	sizes                   map[string]int64
	sourceHashes            map[string]string
}

// Interactive approvals are short-lived and bound to
// the effective credentials, unlike the durable target-specific sync base.
// Never persist an authorization digest or put it in a renderer reply.
type deltaApproval struct {
	auth                   [32]byte
	stamp, ticket, message string
	until                  time.Time
}
type deltaPreview struct {
	auth                                          [32]byte
	scope, stamp, ticket, digest, commit, version string
	manifest                                      deltaManifest
	rows                                          []deltaRow
	until, ackUntil                               time.Time
	ready                                         bool
}
type deltaService struct {
	mu       sync.Mutex
	store    *vaultStore
	dir      string
	client   *http.Client
	preview  *deltaPreview
	prepared *deltaApproval
}

func (d *deltaService) forgetAuthorization() {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.preview = nil
	d.prepared = nil
}

type deltaBackend interface {
	// empty bytes are valid for zero-length files; missing must be explicit
	get(name string, limit int64) (raw []byte, version string, missing bool, err error)
	// If the object is already present, verify bytes before resuming.
	put(name string, raw []byte) (uploaded bool, err error)
	publish(raw []byte, version string) (commit string, err error)
}

var errDeltaInvalid = errors.New("增量清单、文件或附件校验失败。未确认新版本，请检查远端内容。")
var errDeltaConflict = errors.New("远端版本已改变或与本机基线不同。请先拉取并确认合并，未强制覆盖。")
var errDeltaChanged = errors.New("笔记库、目标或预览已改变，请重新拉取或准备上传。")
var errDeltaBlocked = errors.New("本机笔记、附件、待处理写入或库身份未通过检查。请先在库健康检查中处理异常。")

func deltaKeys[T any](items map[string]T) []string {
	keys := make([]string, 0, len(items))
	for key := range items {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}
func deltaJSON(v any) []byte       { b, _ := json.Marshal(v); return b }
func deltaCode() string            { var b [16]byte; _, _ = rand.Read(b[:]); return hex.EncodeToString(b[:]) }
func deltaDigest(value any) string { return syncSHA256(deltaJSON(value)) }
func deltaHash(s string) bool {
	if len(s) != 64 {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil && s == strings.ToLower(s)
}
func deltaFile(hash string) string { return "note-" + hash + ".json" }
func deltaAsset(id string) string  { return "asset-" + id }
func deltaMD(id string) string     { return "view-" + id + ".md" }
func deltaFoldersValid(list []string) bool {
	if len(list) > 5000 {
		return false
	}
	seen := map[string]bool{}
	for _, f := range list {
		if f == "" || utf8.RuneCountInString(f) > 512 || strings.ContainsAny(f, "\x00\r\n") || seen[f] {
			return false
		}
		seen[f] = true
	}
	return true
}
func decodeDelta(b []byte) (m deltaManifest, err error) {
	bad := func() (deltaManifest, error) { return deltaManifest{}, errDeltaInvalid }
	if len(b) == 0 || len(b) > deltaLimit || !utf8.Valid(b) {
		return bad()
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	if d.Decode(&m) != nil || m.Kind != deltaProtocol || m.Version != 2 || !cleanNoteID(m.Vault) || m.Generation == 0 || m.Generation > 1<<53 || m.Notes == nil || len(m.Notes) > 50000 || !deltaFoldersValid(m.Folders) || !bytes.Equal(deltaJSON(m), b) {
		return bad()
	}
	for id, x := range m.Notes {
		if !cleanNoteID(id) {
			return bad()
		}
		if x.Deleted {
			if x.Hash != "" || len(x.Assets) > 0 || x.Created != 0 || x.Updated != 0 || x.Revision != 0 {
				return bad()
			}
		} else {
			if !deltaHash(x.Hash) || x.Created < 0 || x.Updated < 0 || x.Revision > 1<<53 {
				return bad()
			}
			for i, a := range x.Assets {
				if !validAsset.MatchString(a) || i > 0 && x.Assets[i-1] >= a {
					return bad()
				}
			}
		}
	}
	return m, nil
}

// Only valid editor keys can become remote bytes. Local history, paths,
// provider details, UI preferences and journal data are never projected.
var deltaAllowedAttr = func() map[string]bool {
	m := map[string]bool{}
	for _, k := range strings.Fields("id targetId label blockId type checked level start textAlign language title collapsed wrap rowspan colspan colwidth background color backgroundColor fontFamily fontSize href target rel class src alt width height crop imageAlign assetId mime size data name open linkId noteId alias") {
		m[k] = true
	}
	return m
}()

func deltaContent(n deltaBody) ([]byte, []string, error) {
	return deltaContentWithSizes(n, nil)
}
func deltaContentWithSizes(n deltaBody, sizes map[string]int64) ([]byte, []string, error) {
	return deltaDocument(n, sizes, true)
}

// Receive validates the exact signed-by-hash wire shape. Projection uses the
// same validation, but omits the optional default height so ordinary code
// blocks remain consumable by peers that predate the preference.
func deltaDocument(n deltaBody, sizes map[string]int64, project bool) ([]byte, []string, error) {
	if n.Schema < 1 || n.Schema > 2 || !cleanNoteID(n.ID) || n.Doc["type"] != "doc" || utf8.RuneCountInString(n.Title) > 1024 || utf8.RuneCountInString(n.Folder) > 512 || len(n.Tags) > 500 {
		return nil, nil, errDeltaInvalid
	}
	refs := map[string]bool{}
	var walk func(map[string]any, int) error
	walk = func(node map[string]any, depth int) error {
		kind, ok := node["type"].(string)
		if !ok || kind == "" || depth > 100 {
			return errDeltaInvalid
		}
		if kind == "inlineMath" || kind == "blockMath" {
			a, _ := node["attrs"].(map[string]any)
			source, ok := a["latex"].(string)
			if !ok || len(a) != 1 || len(source) > 131072 || node["content"] != nil {
				return errDeltaInvalid
			}
		}
		for k, v := range node {
			switch k {
			case "type", "text":
				if _, ok := v.(string); !ok {
					return errDeltaInvalid
				}
			case "content", "marks":
				a, ok := v.([]any)
				if !ok {
					return errDeltaInvalid
				}
				for _, c := range a {
					child, ok := c.(map[string]any)
					if !ok {
						return errDeltaInvalid
					}
					if err := walk(child, depth+1); err != nil {
						return err
					}
				}
			case "attrs":
				attrs, ok := v.(map[string]any)
				if !ok {
					return errDeltaInvalid
				}
				for key, value := range attrs {
					if key == "proseAlign" || key == "cellVAlign" {
						if !validAlignment40(kind, key, value) {
							return errDeltaInvalid
						}
						continue
					}
					if key == "rowHeight" || key == "tableScale" {
						if !validTableDimension(kind, key, value) {
							return errDeltaInvalid
						}
						continue
					}
					if key == "latex" {
						if kind != "inlineMath" && kind != "blockMath" {
							return errDeltaInvalid
						}
						continue
					}
					if key == "maxRows" {
						rows, number := value.(float64)
						if kind != "codeBlock" || !number || rows < 0 || rows > 35 || rows != float64(int(rows)) {
							return errDeltaInvalid
						}
						continue
					}
					// Current Tiptap emits align even when a table cell is
					// unstyled (null), including in the bundled starter notes.
					if key == "align" {
						if (kind != "tableHeader" && kind != "tableCell") || (value != nil && value != "left" && value != "center" && value != "right") {
							return errDeltaInvalid
						}
						continue
					}
					if !deltaAllowedAttr[key] {
						return errors.New("文档含未识别属性，已停止同步以免误传私有数据。")
					}
					switch t := value.(type) {
					case nil, string, bool, float64:
					case []any:
						if key != "colwidth" {
							return errDeltaInvalid
						}
						for _, width := range t {
							if width != nil {
								if _, ok := width.(float64); !ok {
									return errDeltaInvalid
								}
							}
						}
					default:
						return errDeltaInvalid
					}
					if (key == "data" || key == "src") && value != nil && value != "" {
						return errors.New("笔记仍包含旧版内嵌附件。请先完成引用迁移，未传输。")
					}
				}
			default:
				return errDeltaInvalid
			}
		}
		if kind == "attachment" || kind == "image" {
			a, _ := node["attrs"].(map[string]any)
			id, _ := a["assetId"].(string)
			if !validAsset.MatchString(id) || checkRefMetadata(a, kind == "image") != nil {
				return errors.New("有图片或附件尚未完成引用迁移。未上传不完整的笔记。")
			}
			if sizes != nil {
				// checkRefMetadata has already checked integer type and range.
				size := int64(a["size"].(float64))
				if prior, ok := sizes[id]; ok && prior != size {
					return errDeltaInvalid
				}
				sizes[id] = size
			}
			refs[id] = true
		}
		return nil
	}
	if err := walk(n.Doc, 0); err != nil {
		return nil, nil, err
	}
	if project {
		n.Doc = deltaWithoutDefaultCodeRows(n.Doc)
	}
	b := deltaJSON(n)
	if len(b) == 0 || len(b) > deltaNoteLimit {
		return nil, nil, errors.New("单篇同步正文过大，未上传；可改用 ZIP 备份。")
	}
	return b, deltaKeys(refs), nil
}

// Copy only changed ancestors: hashing must not rewrite a cached note, a
// pull-preview object, a historical snapshot or the user's saved bytes.
// Alignment is an optional presentation enum, never an arbitrary input string.
func validAlignment40(kind, key string, value any) bool {
	v, ok := value.(string)
	switch key {
	case "proseAlign":
		return (kind == "paragraph" || kind == "heading") && (value == nil || ok && (v == "left" || v == "center" || v == "right" || v == "justify"))
	case "cellVAlign":
		return (kind == "tableHeader" || kind == "tableCell") && (value == nil || ok && (v == "top" || v == "middle" || v == "bottom"))
	}
	return false
}

func validTableDimension(kind, key string, value any) bool {
	lo, hi := 24., 512.
	if key == "tableScale" && kind == "table" {
		lo, hi = 50, 200
	} else if key != "rowHeight" || kind != "tableRow" {
		return false
	}
	if value == nil {
		return true
	}
	v, ok := value.(float64)
	return ok && v >= lo && v <= hi && float64(int(v)) == v
}
func deltaWithoutDefaultCodeRows(node map[string]any) map[string]any {
	out, _ := deltaCleanCodeRows(node)
	return out
}

func deltaCleanCodeRows(node map[string]any) (map[string]any, bool) {
	out := node
	changed := false
	edit := func() map[string]any {
		if !changed {
			out = make(map[string]any, len(node))
			for k, v := range node {
				out[k] = v
			}
			changed = true
		}
		return out
	}
	if kind, _ := node["type"].(string); kind == "codeBlock" {
		if attrs, ok := node["attrs"].(map[string]any); ok && attrs["maxRows"] == float64(0) {
			next := make(map[string]any, len(attrs)-1)
			for k, v := range attrs {
				if k != "maxRows" {
					next[k] = v
				}
			}
			edit()["attrs"] = next
		}
	}
	if kind, _ := node["type"].(string); kind == "table" || kind == "tableRow" {
		key := "rowHeight"
		if kind == "table" {
			key = "tableScale"
		}
		if attrs, ok := node["attrs"].(map[string]any); ok {
			if val, exists := attrs[key]; exists && (val == nil || (key == "tableScale" && val == float64(100))) {
				next := make(map[string]any, len(attrs)-1)
				for k, v := range attrs {
					if k != key {
						next[k] = v
					}
				}
				edit()["attrs"] = next
			}
		}
	}
	for _, key := range []string{"content", "marks"} {
		children, ok := node[key].([]any)
		if !ok {
			continue
		}
		var next []any
		for i, c := range children {
			if ch, ok := c.(map[string]any); ok {
				if clean, altered := deltaCleanCodeRows(ch); altered {
					if next == nil {
						next = append([]any(nil), children...)
					}
					next[i] = clean
				}
			}
		}
		if next != nil {
			edit()[key] = next
		}
	}
	return out, changed
}

func deltaReadDisk(s *vaultStore, id string) (deltaDisk, error) {
	return deltaReadDiskContext(context.Background(), s, id)
}
func deltaReadDiskContext(ctx context.Context, s *vaultStore, id string) (deltaDisk, error) {
	return deltaProjectDisk(ctx, s, id, nil)
}

// A pre-commit pass still reopens, validates and hashes every on-disk note.
// Reuse canonical JSON only when those bytes are identical in the identical
// workspace within this job. No persistent cache, no timestamps as proof.
func deltaProjectDisk(ctx context.Context, s *vaultStore, id string, previous *deltaDisk) (deltaDisk, error) {
	var disk deltaDisk
	if s == nil || !cleanNoteID(id) {
		return disk, errDeltaBlocked
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.checkSyncReady() != nil {
		return disk, errDeltaBlocked
	}
	raw, err := readChecked(filepath.Join(s.root, vaultState), maxStateSize)
	var header struct {
		VaultID   string   `json:"vaultId"`
		Folders   []string `json:"folders"`
		Migrating bool     `json:"inkstoneMigrating"`
	}
	if err != nil || json.Unmarshal(raw, &header) != nil || header.VaultID != id || header.Migrating || !deltaFoldersValid(header.Folders) {
		return disk, errDeltaBlocked
	}
	disk.data = deltaManifest{Kind: deltaProtocol, Version: 2, Vault: id, Folders: header.Folders, Notes: map[string]deltaEntry{}}
	disk.route = id + "|" + s.cacheID()
	disk.workspace = syncSHA256([]byte(disk.route + "|" + s.root))
	disk.raw = map[string][]byte{}
	disk.sizes = map[string]int64{}
	disk.sourceHashes = map[string]string{}
	list, err := os.ReadDir(filepath.Join(s.root, noteDir))
	if err != nil {
		return disk, errDeltaBlocked
	}
	for _, item := range list {
		if e := ctx.Err(); e != nil {
			return disk, e
		}
		if !strings.HasSuffix(item.Name(), ".json") {
			continue
		}
		key := strings.TrimSuffix(item.Name(), ".json")
		if !cleanNoteID(key) {
			return disk, errDeltaBlocked
		}
		data, err := s.readNoteBytes(key)
		if err != nil {
			return disk, errDeltaBlocked
		}
		hashOnDisk := s.observed.Hashes[key]
		disk.sourceHashes[key] = hashOnDisk
		if previous != nil && previous.workspace == disk.workspace && hashOnDisk != "" && previous.sourceHashes[key] == hashOnDisk {
			entry, ok := previous.data.Notes[key]
			if !ok {
				return disk, errDeltaBlocked
			}
			if !entry.Deleted {
				body := previous.raw[entry.Hash]
				if len(body) == 0 || syncSHA256(body) != entry.Hash {
					return disk, errDeltaBlocked
				}
				disk.raw[entry.Hash] = body
				for _, aid := range entry.Assets {
					size, ok := previous.sizes[aid]
					existing, seen := disk.sizes[aid]
					if !ok || seen && existing != size {
						return disk, errDeltaBlocked
					}
					disk.sizes[aid] = size
				}
			}
			disk.data.Notes[key] = entry
			continue
		}
		data, err = s.materializeNote(data)
		var n deltaNote
		if err != nil || json.Unmarshal(data, &n) != nil || n.ID != key || n.Doc["type"] != "doc" || n.Schema > 2 {
			return disk, errDeltaBlocked
		}
		if n.Trash {
			disk.data.Notes[key] = deltaEntry{Deleted: true}
			continue
		}
		if n.Schema == 0 {
			n.Schema = 2
		}
		if n.Tags == nil {
			n.Tags = []string{}
		}
		projected, assets, err := deltaContentWithSizes(n.deltaBody, disk.sizes)
		if err != nil {
			return disk, err
		}
		hash := syncSHA256(projected)
		disk.raw[hash] = projected
		disk.data.Notes[key] = deltaEntry{Hash: hash, Assets: assets, Updated: n.Updated, Created: n.Created, Revision: n.Revision}
	}
	for aid, size := range disk.sizes {
		if e := ctx.Err(); e != nil {
			return disk, e
		}
		file := filepath.Join(s.root, attachmentDir, aid)
		if guardFile(file, false) != nil {
			return disk, errDeltaBlocked
		}
		stat, e := os.Stat(file)
		if e != nil || stat.Size() != size || size > maxAssetSize {
			return disk, errDeltaBlocked
		}
	}
	// A vanished file is not a local deletion. This also holds before the
	// very first publish, when no remote manifest can protect against it.
	for key, observed := range s.observed.Hashes {
		if _, present := disk.data.Notes[key]; !present && observed != "" {
			return disk, errDeltaBlocked
		}
	}
	if len(disk.data.Notes) == 0 || len(disk.data.Notes) > 50000 || len(deltaJSON(disk.data)) > deltaLimit {
		return disk, errDeltaBlocked
	}
	disk.stamp = deltaDigest(disk.data)
	return disk, nil
}
func (d *deltaService) assetLocked(disk deltaDisk, id string, write bool, data []byte) ([]byte, error) {
	s := d.store
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.checkSyncReady() != nil || !disk.activeIn(s) || !validAsset.MatchString(id) {
		return nil, errDeltaBlocked
	}
	if write {
		if syncSHA256(data) != id[:64] || s.putAsset(id, data) != nil {
			return nil, errDeltaBlocked
		}
		return nil, nil
	}
	return s.readAsset(id)
}
func (d *deltaService) basePath(scope string) string {
	return filepath.Join(d.dir, "sync-base-v2-"+scope+".json")
}
func (d *deltaService) base(scope string) (deltaManifest, error) {
	b, err := readChecked(d.basePath(scope), deltaLimit)
	if os.IsNotExist(err) {
		return deltaManifest{}, nil
	}
	if err == nil {
		if m, e := decodeDelta(b); e == nil {
			return m, nil
		}
	}
	return deltaManifest{}, errors.New("本机增量同步基线损坏。未上传或合并，请备份后改用新目标。")
}
func (d *deltaService) accept(scope string, m deltaManifest) error {
	b := deltaJSON(m)
	if _, err := decodeDelta(b); err != nil {
		return err
	}
	if saveAtomic(d.basePath(scope), b) != nil {
		return errors.New("已处理变更但保存本机基线失败，请重新拉取，不要重复上传。")
	}
	if saved, e := readChecked(d.basePath(scope), deltaLimit); e != nil || !bytes.Equal(saved, b) {
		return errors.New("本机同步基线未能读回核对，请先拉取检查，不要重复上传。")
	}
	d.clearIntent(scope)
	return nil
}
func deltaScope(disk deltaDisk, q inkSyncRequest) (string, error) {
	if q.Provider == "git" {
		return syncSHA256([]byte("git|" + disk.route)), nil
	}
	target, err := syncProfileIdentity(q)
	if err != nil {
		return "", err
	}
	return syncSHA256(append([]byte(disk.route+"|"), deltaJSON(target)...)), nil
}
func (d *deltaService) run(ctx context.Context, q inkSyncRequest) (out inkSyncReply, err error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	start := time.Now()
	accepted := false
	defer func() {
		out.ElapsedMS = max(1, time.Since(start).Milliseconds())
		// A late cancel cannot undo a verified commit.
		if accepted {
			return
		}
		if errors.Is(ctx.Err(), context.Canceled) {
			err = errors.New("已取消后续同步。如正在提交，请先重新拉取核对结果。")
		} else if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			err = syncTemporary{errors.New("已到同步任务的总时限，后续操作已停止。如正在提交，请先拉取核对结果。")}
		}
	}()
	// Consume the upload approval on the first attempt, including network
	// errors or cancellation. A new preview supersedes all previous ones.
	approved := d.prepared
	if q.Action == "delta-push" || q.Action == "delta-pull" || q.Action == "delta-prepare" {
		d.prepared = nil
		d.preview = nil
	}
	if e := ctx.Err(); e != nil {
		return out, e
	}
	if q.Provider == "gitee" {
		return out, errors.New("Gitee 未验证多文件原子提交，仅支持显式的旧版快照读取。")
	}
	if q.Action == "delta-check" {
		if q.Provider == "github" {
			g, e := openDeltaHub(ctx, d.client, q)
			if e != nil {
				return out, e
			}
			out.Branch = g.g.branch
			out.Info = "GitHub 私有仓库和分支可读取。未上传。"
			return out, nil
		}
		return checkDeltaObject(ctx, d.client, q)
	}
	syncProgressStage(ctx, "核对本机笔记库", "")
	disk, err := deltaReadDiskContext(ctx, d.store, q.VaultID)
	if err != nil {
		return out, err
	}
	automatic := q.Action == "delta-auto"
	if (automatic || q.Bidirectional) && (q.autoWorkspace == "" || q.autoWorkspace != disk.workspace) {
		return out, errSyncScheduleWorkspace
	}
	key, err := deltaScope(disk, q)
	if err != nil {
		return out, err
	}
	// A user-initiated vault move preserves its cache ID and durable base.
	// Never let an in-flight review ticket follow it to the new directory.
	auth := inkPullScope(q, key+"|"+disk.workspace)
	report := &deltaReport{}
	out.Delta = report
	current := d.preview
	if q.Action == "delta-ack" || q.Action == "delta-ready" {
		if current == nil || current.commit != q.Commit || current.auth != auth || current.scope != key || current.ticket != q.DeltaTicket || !current.validAt(q.Action, time.Now()) {
			return out, errDeltaChanged
		}
		if q.Action == "delta-ack" {
			if !current.ready {
				return out, errDeltaChanged
			}
			for _, row := range current.rows {
				if row.Mode == "keep" {
					continue
				}
				n := row.Note
				if row.Mode == "trash" {
					if !disk.data.Notes[row.ID].Deleted {
						return out, errDeltaChanged
					}
					continue
				}
				if n == nil {
					return out, errDeltaChanged
				}
				b, _, e := deltaContent(n.deltaBody)
				if e != nil || disk.data.Notes[n.ID].Hash != syncSHA256(b) {
					return out, errors.New("合并后重读的笔记内容与预览不符。未确认基线，请检查内容后重新拉取。")
				}
			}
			if current.commit == "" {
				syncProgressStage(ctx, "保存合并基线", deltaName)
				err = d.acceptHead(key, current.manifest, current.version)
				accepted = err == nil
			}
			d.preview = nil
			return out, err
		}
		current.ready = false
		if disk.stamp != current.stamp {
			return out, errDeltaChanged
		}
	}
	if q.Action == "delta-prepare" {
		for _, entry := range disk.data.Notes {
			if entry.Deleted {
				report.TrashCount++
			} else {
				report.NoteCount++
			}
		}
		for _, payload := range disk.raw {
			report.Bytes += int64(len(payload))
		}
		for _, size := range disk.sizes {
			report.Bytes += size
		}
		report.Assets = len(disk.sizes)
		if q.Provider == "webdav" || q.Provider == "s3" {
			base, readErr := d.base(key)
			if readErr != nil {
				return out, readErr
			}
			report.Breakdown = deltaPreviewSizes(disk, base)
		}
		report.Ticket = deltaCode()
		d.prepared = &deltaApproval{auth: auth, stamp: disk.stamp, ticket: report.Ticket, message: deltaDigest(q.Message), until: time.Now().Add(15 * time.Minute)}
		return out, nil
	}
	if q.Action == "delta-push" && (approved == nil || approved.auth != auth || approved.ticket != q.DeltaTicket || approved.stamp != disk.stamp || approved.message != deltaDigest(q.Message) || time.Now().After(approved.until)) {
		return out, errDeltaChanged
	}
	if q.Action != "delta-pull" && q.Action != "delta-ready" && q.Action != "delta-push" && !automatic && q.Action != "delta-log" {
		return out, errors.New("不支持的增量操作。")
	}
	base := deltaManifest{}
	if automatic {
		base, err = d.base(key)
		if err != nil {
			return out, err
		}
		if base.Vault == "" {
			return out, errSyncScheduleBase
		}
	}
	var remote deltaBackend
	if q.Provider == "git" {
		g, e := openDeltaGit(d.dir, disk.data.Vault, q.Message, q.Commit)
		if e != nil {
			return out, e
		}
		out.Path = g.repo.path
		if q.Action == "delta-log" {
			if g.head == "" {
				m, e := d.base(key)
				if e != nil {
					return out, e
				}
				if m.Vault != "" {
					return out, errors.New("本机 Git 分支已丢失，请先检查或恢复版本库。")
				}
			}
			rows, e := g.history32(ctx, disk.data.Vault, q.Commit)
			out.Commits = rows
			return out, e
		}
		remote = g
	} else if q.Provider == "github" {
		h, e := openDeltaHub(ctx, d.client, q)
		if e != nil {
			return out, e
		}
		out.Branch = h.g.branch
		remote = h
	} else {
		o, e := openDeltaObject(ctx, d.client, q)
		if e != nil {
			return out, e
		}
		// A proxy or DAV mount can change during an active session. Never
		// reuse a previous job's proof of conditional-write support.
		remote = o
	}
	syncProgressStage(ctx, "读取远端清单", deltaName)
	if q.Action == "delta-ready" {
		manifest, verifiedVersion, missing, e := remote.get(deltaName, deltaLimit)
		if e != nil {
			return out, e
		}
		if missing || syncSHA256(manifest) != current.digest || verifiedVersion != current.version {
			return out, errDeltaConflict
		}
		assets := map[string]int64{}
		for _, row := range current.rows {
			if row.Note != nil && len(current.manifest.Notes[row.ID].Assets) > 0 {
				if _, _, e := deltaContentWithSizes(row.Note.deltaBody, assets); e != nil {
					return out, e
				}
			}
		}
		var expected int64
		for _, n := range assets {
			expected += n
		}
		syncProgressTotal(ctx, len(assets), expected)
		var count, downloaded atomic.Int64
		e = deltaParallel(ctx, deltaKeys(assets), deltaWorkerCount(remote), func(work context.Context, id string) error {
			name := deltaAsset(id)
			syncProgressStage(work, "核对本机附件", name)
			path, e := d.deltaAssetPath(disk, id)
			if e != nil {
				return e
			}
			if _, e = os.Lstat(path); e == nil {
				if e = d.verifyLocalDeltaAsset(work, disk, id, assets[id]); e != nil {
					return e
				}
				syncProgressFileDone(work, name, assets[id])
				return nil
			} else if !os.IsNotExist(e) {
				return errDeltaBlocked
			}
			syncProgressStage(work, "下载缺少的附件", name)
			data, _, missing, e := scopedDeltaBackend(work, remote).get(name, assets[id])
			if e != nil {
				return e
			}
			if missing || int64(len(data)) != assets[id] || syncSHA256(data) != id[:64] {
				return fmt.Errorf("远端附件缺失，或长度、SHA-256 与清单不一致：%w", errDeltaInvalid)
			}
			if work.Err() != nil {
				return work.Err()
			}
			if _, e = d.assetLocked(disk, id, true, data); e != nil {
				return e
			}
			count.Add(1)
			downloaded.Add(int64(len(data)))
			syncProgressFileDone(work, name, int64(len(data)))
			return nil
		})
		if e != nil {
			return out, e
		}
		report.Assets = int(count.Load())
		report.Bytes = downloaded.Load()
		// A long download can race a second device's publish. Revalidate the
		// manifest (or pinned GitHub head) before allowing a local merge.
		if len(assets) > 0 || q.Bidirectional {
			switch r := remote.(type) {
			case *deltaHub:
				if e := r.g.verifyPrivate(r.requireDefault); e != nil {
					return out, e
				}
				if r.g.branchHead != r.head {
					return out, errDeltaConflict
				}
			case *deltaObject:
				b, _, missing, e := r.get(deltaName, deltaLimit)
				if e != nil {
					return out, e
				}
				if missing || syncSHA256(b) != current.digest {
					return out, errDeltaConflict
				}
			}
		}
		again, e := deltaProjectDisk(ctx, d.store, q.VaultID, &disk)
		if e != nil || again.stamp != disk.stamp || again.workspace != disk.workspace {
			return out, errDeltaChanged
		}
		if ctx.Err() != nil {
			return out, ctx.Err()
		}
		// The 15-minute preview ticket was checked before any network I/O.
		// A long, verified fetch may outlast it. Give only this exact operation
		// a brief, local ACK window; this never extends a new ready/fetch request.
		current.ackUntil = time.Now().Add(2 * time.Minute)
		current.ready = true
		return out, nil
	}
	if !automatic {
		base, err = d.base(key)
		if err != nil {
			return out, err
		}
		if q.Bidirectional && (base.Vault == "" || !d.hasAcceptedHead(key, base)) {
			return out, errSyncScheduleBase
		}
	}
	raw, version, missing, e := remote.get(deltaName, deltaLimit)
	if e != nil {
		return out, e
	}
	var prior deltaManifest
	if missing && base.Vault != "" {
		return out, errors.New("已同步过的清单或 Git 分支无法找到。为保护已有历史，未重新初始化；请核对目标、权限或恢复原版本。")
	}
	if !missing {
		prior, e = decodeDelta(raw)
		if e != nil {
			return out, fmt.Errorf("远端增量清单内容无法校验，请核对应用目录中的 manifest.json：%w", e)
		}
		if q.Provider == "git" && prior.Vault != disk.data.Vault {
			return out, errDeltaConflict
		}
		if (q.Provider != "git" || q.Action == "delta-push") && base.Vault != "" && (prior.Vault != base.Vault || prior.Generation < base.Generation || prior.Generation == base.Generation && deltaDigest(prior) != deltaDigest(base)) {
			return out, errDeltaConflict
		}
	}
	if q.Action == "delta-pull" {
		d.preview = nil
		if missing {
			out.Missing = true
			out.Info = "目标尚无 v2 清单。如需迁移旧快照，请单独选择旧版只读入口。"
			return out, nil
		}
		if q.Provider != "git" {
			for id := range base.Notes {
				if _, ok := prior.Notes[id]; !ok {
					return out, errors.New("远端清单丢失笔记且无删除标记，已拒绝合并。")
				}
			}
		}
		report.Folders = prior.Folders
		report.Rows, e = deltaMerge(ctx, disk, base, prior, remote, q.Provider == "git", report)
		if e != nil {
			return out, e
		}
		if q.Bidirectional {
			if base.Vault == "" || version == "" {
				return out, errSyncScheduleBase
			}
			for _, row := range report.Rows {
				if row.Mode != "add" && row.Mode != "replace" {
					return out, errors.New("有冲突或删除需要核对。未自动应用，请打开同步设置。")
				}
			}
			if len(report.Rows) == 0 && bytes.Equal(deltaJSON(base), raw) {
				out.Unchanged = true
				out.Info = "远端没有新版本。"
				return out, nil
			}
		}
		report.Ticket = deltaCode()
		d.preview = &deltaPreview{auth: auth, scope: key, stamp: disk.stamp, ticket: report.Ticket, digest: syncSHA256(raw), version: version, manifest: prior, rows: report.Rows, commit: q.Commit, until: time.Now().Add(15 * time.Minute)}
		out.Revision = version
		out.Info = fmt.Sprintf("已读取 %d 篇变更。确认合并时才取回缺少的附件。", report.Notes)
		if version == "" {
			out.Info += " 未返回强 ETag，仅可读取。"
		}
		return out, nil
	}
	if (q.Provider == "webdav" || q.Provider == "s3") && !missing && version == "" {
		return out, errors.New("远端清单缺少强 ETag。" + deltaReadOnly)
	}
	obj, objectStore := remote.(*deltaObject)
	recoverCommit := false
	if q.Provider != "git" && !missing && (base.Vault == "" || !bytes.Equal(deltaJSON(base), raw)) {
		// A lost publication response can make our own exact, previously
		// approved manifest look like another device's change. Recognition
		// NEVER issues a write and never runs on the automatic path.
		if !objectStore || q.Action != "delta-push" || !d.matchesIntent(key, disk, base, raw) {
			return out, errDeltaConflict
		}
		recoverCommit = true
	}
	if q.Provider == "git" && q.Commit != "" {
		return out, errDeltaChanged
	}
	if automatic {
		// An automatic operation never initializes a destination, acknowledges
		// somebody else's changes, or silently propagates destructive changes.
		if missing || version == "" || !bytes.Equal(deltaJSON(base), raw) {
			return out, errDeltaConflict
		}
		if e := d.checkAcceptedHead(key, base, version); e != nil {
			return out, e
		}
		if e := automaticDeletes(disk.data, base); e != nil {
			return out, e
		}

	}
	if g, ok := remote.(*deltaGit); ok && !missing {
		if e := g.verifyReferences(ctx, prior); e != nil {
			return out, e
		}
	}
	// A reused local original is checked even on a metadata-only no-op.
	// Disk hashing is streamed; never load a prior 32 MiB asset into RAM.
	checked := make(map[string]bool)
	for _, entry := range prior.Notes {
		for _, id := range entry.Assets {
			size, local := disk.sizes[id]
			if !local || checked[id] {
				continue
			}
			if ctx.Err() != nil {
				return out, ctx.Err()
			}
			syncProgressStage(ctx, "核对本机附件", deltaAsset(id))
			if e := d.verifyLocalDeltaAsset(ctx, disk, id, size); e != nil {
				return out, e
			}
			checked[id] = true
		}
	}
	projection := disk
	if automatic {
		projection.data.Folders = autoNoteFolders(disk, prior)
	}
	next, changed, e := projectDelta(projection, prior)
	if e != nil {
		return out, e
	}
	if recoverCommit && changed {
		return out, errDeltaConflict
	}
	if !changed && !recoverCommit {
		if q.Action == "delta-push" && version != "" && bytes.Equal(deltaJSON(base), raw) {
			if e = d.acceptHead(key, prior, version); e != nil {
				return out, e
			}
		}
		out.Unchanged = true
		out.Info = "没有内容变动。未上传对象或生成提交。"
		return out, nil
	}
	if objectStore && q.Action == "delta-push" && !recoverCommit {
		obj.repairCheck = allowDeltaRepair(disk, prior)
	}
	encoded := deltaJSON(next)
	if _, e := decodeDelta(encoded); e != nil {
		return out, e
	}
	if e := d.stageDelta(ctx, disk, next, prior, remote, report, q.Provider == "git" || q.Provider == "github"); e != nil {
		return out, e
	}
	// Verify the current remote head again, then check for local edits.
	// Neither check replaces the actual strong conditional manifest PUT.
	if objectStore {
		if !recoverCommit {
			// Also required on a tombstone/folder-only update with no PUT jobs.
			if e := obj.ensureWritable(); e != nil {
				return out, e
			}
		}
		if e := recheckDeltaHead(obj, raw, version, missing); e != nil {
			return out, e
		}
	}
	syncProgressStage(ctx, "复核本机修订", "")
	again, e := deltaProjectDisk(ctx, d.store, q.VaultID, &disk)
	if e != nil {
		return out, e
	}
	if again.workspace != disk.workspace {
		if automatic {
			return out, errSyncScheduleWorkspace
		}
		return out, errDeltaChanged
	}
	if again.stamp != disk.stamp {
		if automatic {
			// Distinguish an edit to retry from a deletion to hold, including
			// an unsynced note first created and then removed during staging.
			if e = automaticDeletes(again.data, base); e != nil {
				return out, e
			}
			if e = automaticDeletes(again.data, disk.data); e != nil {
				return out, e
			}
			return out, errSyncScheduleEditing
		}
		return out, errDeltaChanged
	}
	if ctx.Err() != nil {
		return out, ctx.Err()
	}
	var commit string
	if !recoverCommit {
		if objectStore {
			if e = d.recordIntent(key, disk, base, encoded); e != nil {
				return out, e
			}
			if ctx.Err() != nil {
				return out, ctx.Err()
			}
		}
		syncProgressStage(ctx, "提交并校验清单", deltaName)
		commit, e = remote.publish(encoded, version)
		if e != nil {
			// A definite CAS rejection is not an ambiguous success.
			if objectStore && errors.Is(e, errDeltaConflict) {
				d.clearIntent(key)
			}
			return out, e
		}
		report.Bytes += int64(len(encoded))
	}
	if ctx.Err() != nil {
		return out, ctx.Err()
	}
	syncProgressStage(ctx, "保存本机基线", deltaName)
	verifiedVersion := commit
	if objectStore {
		verifiedVersion = obj.publishedTag
	}
	if recoverCommit {
		verifiedVersion = version
	}
	if e = d.acceptHead(key, next, verifiedVersion); e != nil {
		return out, e
	}
	accepted = true
	if automatic {
		// A save can finish while the conditional remote commit is awaiting
		// its response. That commit contains only the previous saved state.
		// Record a new deletion as a durable pause, not a successful next tick.
		latest, checkErr := deltaProjectDisk(ctx, d.store, q.VaultID, &again)
		if checkErr != nil {
			return out, fmt.Errorf("上一次保存版本已提交，但未完成本机复核：%w", checkErr)
		}
		if latest.workspace != again.workspace {
			return out, errSyncScheduleWorkspace
		}
		if checkErr = automaticDeletes(latest.data, again.data); checkErr != nil {
			return out, fmt.Errorf("上一份已保存快照已提交，之后的本机删除没有上传：%w", checkErr)
		}
	}
	syncProgressFileDone(ctx, deltaName, int64(len(encoded)))
	d.preview = nil
	if recoverCommit {
		out.Unchanged = true
		out.Info = "已重新核验上次发布的清单、笔记和附件，恢复本机基线。未重复上传。"
		return out, nil
	}
	out.Commit = commit
	out.Info = fmt.Sprintf("已提交 %d 篇修订、%d 份新附件及清单（内容 %d 字节）。", report.Notes, report.Assets, report.Bytes)
	return out, nil
}

type deltaUpload struct {
	name, asset, hash string
	view, deleted     bool
	size              int64
}

func (d *deltaService) stageDelta(ctx context.Context, disk deltaDisk, next, prior deltaManifest, remote deltaBackend, report *deltaReport, isGit bool) error {
	obj, httpStorage := remote.(*deltaObject)
	// The former code seeded a "sent" set from the last manifest. That
	// silently published broken references if a previously verified object
	// had since disappeared or been truncated. Reused HTTP objects can be
	// *read and verified*, never overwritten. Verify each unique key once.
	old := make(map[string]bool)
	for _, entry := range prior.Notes {
		for _, id := range entry.Assets {
			old[id] = true
		}
	}
	seen := make(map[string]bool)
	var checks, jobs []deltaUpload
	totalBytes := int64(len(deltaJSON(next)))
	add := func(j deltaUpload, reused bool) {
		if reused {
			if !httpStorage {
				return
			}
			checks = append(checks, j)
		} else {
			jobs = append(jobs, j)
		}
		totalBytes += j.size
	}
	for _, id := range deltaKeys(next.Notes) {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		n := next.Notes[id]
		same := n.same(prior.Notes[id])
		if same && !httpStorage {
			continue
		}
		if !n.Deleted {
			for _, aid := range n.Assets {
				if seen[aid] {
					continue
				}
				size, known := disk.sizes[aid]
				if !known || !validAsset.MatchString(aid) {
					return errDeltaBlocked
				}
				seen[aid] = true
				add(deltaUpload{name: deltaAsset(aid), asset: aid, hash: aid[:64], size: size}, old[aid])
			}
			payload, ok := disk.raw[n.Hash]
			if !ok || len(payload) == 0 || syncSHA256(payload) != n.Hash {
				return errDeltaBlocked
			}
			add(deltaUpload{name: deltaFile(n.Hash), hash: n.Hash, size: int64(len(payload))}, same)
		}
		if isGit && !same {
			add(deltaUpload{name: deltaMD(id), hash: n.Hash, view: true, deleted: n.Deleted, size: int64(len(deltaMarkdown(disk.raw[n.Hash], n.Deleted)))}, false)
		}
	}
	// Start the longest files first so two slow originals can make progress
	// together. Dependencies are still checked after staging, never before.
	if httpStorage {
		larger := func(a, b deltaUpload) int {
			if a.size > b.size {
				return -1
			}
			if a.size < b.size {
				return 1
			}
			return 0
		}
		slices.SortStableFunc(jobs, larger)
		slices.SortStableFunc(checks, larger)
	}
	syncProgressTotal(ctx, len(checks)+len(jobs)+1, totalBytes)
	if httpStorage && len(jobs) > 0 {
		// One isolated capability probe, never triggered by read-only visits.
		syncProgressStage(ctx, "验证条件写入", "conditions.json")
		if err := obj.ensureWritable(); err != nil {
			return err
		}
	}
	var notes, assets, total atomic.Int64
	e := deltaParallel(ctx, jobs, deltaWorkerCount(remote), func(work context.Context, j deltaUpload) error {
		if work.Err() != nil {
			return work.Err()
		}
		backend := scopedDeltaBackend(work, remote)
		syncProgressStage(work, "传输并核验对象", j.name)
		var wrote bool
		var e error
		if o, ok := backend.(*deltaObject); ok && j.asset != "" {
			// No []byte copy of an attachment on WebDAV/S3. Each attempt
			// reopens and verifies the guarded local original.
			path, err := d.deltaAssetPath(disk, j.asset)
			if err != nil {
				return err
			}
			wrote, e = o.putFile(j.name, path, j.size, j.hash)
		} else {
			raw := disk.raw[j.hash]
			if j.asset != "" {
				raw, e = d.assetLocked(disk, j.asset, false, nil)
				if e != nil || int64(len(raw)) != j.size {
					return errDeltaBlocked
				}
			}
			if j.view {
				raw = deltaMarkdown(raw, j.deleted)
			}
			if work.Err() != nil {
				return work.Err()
			}
			wrote, e = backend.put(j.name, raw)
		}
		if e != nil {
			return e
		}
		if wrote || j.view {
			total.Add(j.size)
			if j.asset != "" {
				assets.Add(1)
			} else if !j.view {
				notes.Add(1)
			}
		}
		syncProgressFileDone(work, j.name, j.size)
		return nil
	})
	report.Notes = int(notes.Load())
	report.Assets = int(assets.Load())
	report.Bytes = total.Load()
	if e != nil {
		return e
	}
	// Validate shared dependencies *after* staging new revisions. Performing
	// this earlier missed a resource removed during a long upload. On receipt
	// recovery every object is a dependency; this path issues no PUT or MKCOL.
	if len(checks) > 0 {
		e := deltaParallel(ctx, checks, deltaWorkerCount(remote), func(work context.Context, j deltaUpload) error {
			syncProgressStage(work, "校验复用对象", j.name)
			o := scopedDeltaBackend(work, remote).(*deltaObject)
			if err := o.verifyExisting(j.name, j.size, j.hash); err != nil {
				return err
			}
			syncProgressFileDone(work, j.name, j.size)
			return nil
		})
		if e != nil {
			return e
		}
	}
	return nil
}

func deltaMerge(ctx context.Context, disk deltaDisk, base, remote deltaManifest, backend deltaBackend, restore bool, report *deltaReport) ([]deltaRow, error) {
	var rows []deltaRow
	var reads []int
	for _, id := range deltaKeys(remote.Notes) {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		r := remote.Notes[id]
		l, exists := disk.data.Notes[id]
		before, known := base.Notes[id]
		if r.same(l) || (!restore && known && r.same(before) && exists) {
			continue
		}
		mode := "add"
		if r.Deleted {
			if restore || !exists || l.Deleted {
				continue
			}
			if known && l.same(before) {
				mode = "trash"
			} else {
				mode = "keep"
			}
			rows = append(rows, deltaRow{Mode: mode, ID: id})
			continue
		}
		if exists {
			if !restore && known && l.same(before) {
				mode = "replace"
			} else {
				mode = "copy"
			}
		}
		reads = append(reads, len(rows))
		rows = append(rows, deltaRow{Mode: mode, ID: id})
	}
	syncProgressTotal(ctx, len(reads), 0) // v2 has hashes but not note lengths.
	var size atomic.Int64
	e := deltaParallel(ctx, reads, deltaWorkerCount(backend), func(work context.Context, i int) error {
		row := &rows[i]
		r := remote.Notes[row.ID]
		syncProgressStage(work, "读取笔记修订", deltaFile(r.Hash))
		b, _, missing, e := scopedDeltaBackend(work, backend).get(deltaFile(r.Hash), deltaNoteLimit)
		if e != nil {
			return e
		}
		if missing || syncSHA256(b) != r.Hash {
			return fmt.Errorf("远端笔记修订缺失或 SHA-256 不匹配：%w", errDeltaInvalid)
		}
		if size.Add(int64(len(b))) > deltaReviewLimit {
			return errors.New("变更正文总量超过本次安全预览上限，请使用已核验的 ZIP 迁移。")
		}
		var body deltaBody
		if json.Unmarshal(b, &body) != nil || row.ID != body.ID {
			return fmt.Errorf("远端笔记正文不是可识别的格式：%w", errDeltaInvalid)
		}
		normalized, ids, e := deltaDocument(body, nil, false)
		if e != nil {
			return e
		}
		if !bytes.Equal(normalized, b) || !slices.Equal(ids, r.Assets) {
			return fmt.Errorf("远端笔记格式或附件引用与增量清单不一致：%w", errDeltaInvalid)
		}
		syncProgressFileDone(work, deltaFile(r.Hash), int64(len(b)))
		if row.Mode == "copy" {
			// Stable conflict IDs avoid duplicate copies after interruption.
			body.ID = syncSHA256([]byte("conflict|" + disk.data.Vault + "|" + remote.Vault + "|" + row.ID + "|" + r.Hash))[:32]
			deltaCopyIdentity(body.Doc, row.ID, body.ID)
			if restore {
				body.Title = body.Title + "（Git 恢复）"
			} else {
				body.Title = body.Title + "（同步冲突）"
			}
			if copyEntry, ok := disk.data.Notes[body.ID]; ok {
				v, _, e := deltaContent(body)
				if e == nil && copyEntry.Hash == syncSHA256(v) {
					row.Mode = ""
					return nil
				}
				return errors.New("已存在的冲突副本被编辑过，未覆盖。请先另存副本并解决冲突。")
			}
		}
		row.Note = &deltaNote{deltaBody: body, Created: r.Created, Updated: r.Updated, Revision: r.Revision}
		return nil
	})
	if e != nil {
		return nil, e
	}
	report.Notes += len(reads)
	report.Bytes += size.Load()
	return slices.DeleteFunc(rows, func(r deltaRow) bool { return r.Mode == "" }), nil
}

// Stable IDs preserve retry idempotence. A new independent copy must not
// point back to the original note when a mark was a self-reference.
func deltaCopyIdentity(node map[string]any, source, target string) {
	if attrs, ok := node["attrs"].(map[string]any); ok {
		if b, ok := attrs["blockId"].(string); ok && b != "" {
			attrs["blockId"] = "b-" + deltaDigest([]string{target, b})[:32]
		}
		if node["type"] == "wikiTarget" && attrs["targetId"] == source {
			attrs["targetId"] = target
		}
	}
	for _, key := range []string{"content", "marks"} {
		items, _ := node[key].([]any)
		for _, raw := range items {
			child, _ := raw.(map[string]any)
			deltaCopyIdentity(child, source, target)
		}
	}
}
func deltaMarkdown(b []byte, deleted bool) []byte {
	if deleted {
		return []byte("<!-- 已移入回收站。以 manifest.json 为准。 -->\n")
	}
	var n deltaBody
	if json.Unmarshal(b, &n) != nil {
		return nil
	}
	var md strings.Builder
	// Escape raw HTML and avoid activating links to external or local data.
	clean := func(s string) string {
		return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", "[", "\\[", "]", "\\]", "\\", "\\\\").Replace(s)
	}
	md.WriteString("<!-- 只读差异视图；请勿在此文件编辑 -->\n# " + clean(n.Title) + "\n\n")
	var walk func(any)
	walk = func(v any) {
		switch x := v.(type) {
		case []any:
			for _, child := range x {
				walk(child)
			}
		case map[string]any:
			kind, _ := x["type"].(string)
			attrs, _ := x["attrs"].(map[string]any)
			if t, ok := x["text"].(string); ok {
				md.WriteString(clean(t))
			}
			if kind == "image" || kind == "attachment" {
				id, _ := attrs["assetId"].(string)
				md.WriteString("[本地资源](" + deltaAsset(id) + ")\n")
			}
			if kind == "taskItem" {
				if attrs["checked"] == true {
					md.WriteString("- [x] ")
				} else {
					md.WriteString("- [ ] ")
				}
			}
			walk(x["content"])
			switch kind {
			case "paragraph", "heading", "codeBlock", "hardBreak", "tableRow":
				md.WriteString("\n")
			}
		}
	}
	walk(n.Doc)
	return []byte(md.String())
}
