package main

import (
	"context"
	"strings"
	"sync"
	"time"
)

// The host keeps one short-lived transfer snapshot. Nothing here is written to
// disk or sent to a provider. Never record a URL, account, header, body, local
// path, note title, or error text from an HTTP server.
type syncProgressKey struct{}
type syncRequestRecord struct {
	At       int64  `json:"at"`
	Stage    string `json:"stage"`
	Method   string `json:"method"`
	Status   int    `json:"status"`
	Elapsed  int64  `json:"elapsedMs"`
	Expected int64  `json:"expected"`
	Actual   int64  `json:"actual"`
	Code     string `json:"code"`
}
type syncProgressSnapshot struct {
	Streams   []syncStreamView    `json:"streams,omitempty"`
	Events    int                 `json:"events"`
	Provider  string              `json:"provider"`
	Stage     string              `json:"stage"`
	File      string              `json:"file"`
	Files     int                 `json:"files"`
	Done      int                 `json:"done"`
	Bytes     int64               `json:"bytes"`
	Verified  int64               `json:"verified"`
	Up        int64               `json:"up"`
	Down      int64               `json:"down"`
	UpRate    int64               `json:"upRate"`
	DownRate  int64               `json:"downRate"`
	Retry     int                 `json:"retry"`
	Retries   int                 `json:"retries"`
	Running   bool                `json:"running"`
	Scheduled bool                `json:"scheduled"`
	History   []syncRequestRecord `json:"history,omitempty"`
}
type syncMeter struct {
	mu         sync.Mutex
	state      syncProgressSnapshot
	start, end time.Time
	attempts   map[string]int
	streams    map[*deltaHTTPTrace]syncStreamView
}

func newSyncMeter(scheduled bool) *syncMeter {
	return &syncMeter{state: syncProgressSnapshot{Running: true, Scheduled: scheduled, Stage: "准备同步"}, start: time.Now()}
}
func (m *syncMeter) context(ctx context.Context) context.Context {
	return context.WithValue(ctx, syncProgressKey{}, m)
}
func contextSyncMeter(ctx context.Context) *syncMeter {
	m, _ := ctx.Value(syncProgressKey{}).(*syncMeter)
	return m
}
func (m *syncMeter) finish() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.end = time.Now()
	m.state.Running = false
}
func (m *syncMeter) snapshot(diagnostics bool) syncProgressSnapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	state := m.state
	for _, v := range m.streams {
		state.Streams = append(state.Streams, v)
	}
	if len(state.Streams) == 2 && state.Streams[0].File > state.Streams[1].File {
		state.Streams[0], state.Streams[1] = state.Streams[1], state.Streams[0]
	}
	state.Events = len(state.History)
	if diagnostics {
		state.History = append([]syncRequestRecord(nil), state.History...)
	} else {
		state.History = nil
	}
	until := m.end
	if until.IsZero() {
		until = time.Now()
	}
	// On Windows start and finish may land on the same timer tick. A 1 ms
	// minimum sampling window bounds instantaneous rates without hiding bytes
	// already counted by a short transfer or changing the final snapshot.
	elapsed := max(time.Millisecond, until.Sub(m.start)).Seconds()
	state.UpRate = int64(float64(state.Up) / elapsed)
	state.DownRate = int64(float64(state.Down) / elapsed)
	return state
}

// Stages are locally authored labels. A free-form error or an endpoint is
// rejected, not logged. Object identifiers are for live UI only, not history.
func syncDiagnosticLabels(stage, code string) (string, string) {
	// This is a deliberately closed vocabulary. A provider response, even a
	// short alphanumeric token or a note title, cannot become a log entry.
	switch stage {
	case "断点续读附件", "读取增量清单", "读取笔记修订", "读取附件原件", "检查已有对象", "核验已引用对象", "上传笔记修订", "上传附件原件",
		"上传后回读", "复核残缺对象", "修复未引用对象", "复核远端清单", "提交增量清单", "确认增量清单", "检查条件写入", "创建同步目录",
		"核对本机笔记库", "保存合并基线", "读取远端清单", "核对本机附件", "下载缺少的附件", "复核本机修订", "提交并校验清单",
		"保存本机基线", "校验复用对象", "验证条件写入", "传输并核验对象", "读取同步对象", "上传同步对象":
	default:
		stage = "同步传输"
	}
	switch code {
	case "proxy", "proxy_auth", "proxy_timeout", "proxy_config":
	case "read_idle", "upload_idle", "range_invalid", "range_unsupported", "", "missing", "http_status", "conflict", "cancelled", "task_timeout", "connect_timeout", "header_timeout", "upload_timeout", "read_timeout", "dns", "tls", "network", "unexpected_eof", "read_interrupted", "content_length", "too_large", "sha256", "unverified", "invalid", "local_file", "missing_etag", "encoding":
	default:
		code = "other"
	}
	return stage, code
}

func syncDisplayObject(file string) string {
	// Only protocol object names, never URLs, free text or local paths.
	switch file {
	case "manifest.json", "conditions.json":
		return file
	}
	if id, ok := strings.CutPrefix(file, "asset-"); ok && validAsset.MatchString(id) {
		return file
	}
	if name, ok := strings.CutPrefix(file, "note-"); ok && strings.HasSuffix(name, ".json") && deltaHash(strings.TrimSuffix(name, ".json")) {
		return file
	}
	if name, ok := strings.CutPrefix(file, "view-"); ok && strings.HasSuffix(name, ".md") && cleanNoteID(strings.TrimSuffix(name, ".md")) {
		return file
	}
	return ""
}
func syncProgressStage(ctx context.Context, stage, file string) {
	if m := contextSyncMeter(ctx); m != nil {
		m.mu.Lock()
		defer m.mu.Unlock()
		m.state.Stage, _ = syncDiagnosticLabels(stage, "")
		m.state.File = syncDisplayObject(file)
		// Two workers may interleave a backoff and a new transfer. The current
		// retry is always for the displayed object, not the last worker to wake.
		m.state.Retry = m.attempts[m.state.File]
	}
}
func syncProgressTotal(ctx context.Context, files int, bytes int64) {
	if m := contextSyncMeter(ctx); m != nil && files >= 0 && bytes >= 0 {
		m.mu.Lock()
		defer m.mu.Unlock()
		m.state.Files = m.state.Done + files
		m.state.Bytes = bytes
		if bytes > 0 || files == 0 {
			m.state.Bytes += m.state.Verified
		}
	}
}
func syncProgressFileDone(ctx context.Context, file string, size int64) {
	if m := contextSyncMeter(ctx); m != nil {
		m.mu.Lock()
		defer m.mu.Unlock()
		m.state.Done++
		if size > 0 {
			m.state.Verified += size
		}
		if m.state.Bytes == 0 && m.state.Files > 0 && m.state.Done == m.state.Files {
			m.state.Bytes = m.state.Verified
		}
		if m.state.File == "" {
			m.state.File = syncDisplayObject(file)
		}
	}
}
func syncProgressBytes(ctx context.Context, upload bool, count int64) {
	if m := contextSyncMeter(ctx); m != nil && count > 0 {
		m.mu.Lock()
		defer m.mu.Unlock()
		if upload {
			m.state.Up += count
		} else {
			m.state.Down += count
		}
	}
}
func syncProgressRetry(ctx context.Context, file string, retry int) {
	if m := contextSyncMeter(ctx); m != nil && retry >= 0 {
		m.mu.Lock()
		defer m.mu.Unlock()
		m.state.File = syncDisplayObject(file)
		m.state.Retry = retry
		if retry > 0 {
			if m.attempts == nil {
				m.attempts = make(map[string]int)
			}
			m.attempts[m.state.File] = retry
			m.state.Retries++
		} else {
			delete(m.attempts, m.state.File)
		}
	}
}
func syncProgressHTTP(ctx context.Context, stage, method string, status int, elapsed time.Duration, expected, actual int64, code string) {
	if m := contextSyncMeter(ctx); m != nil {
		switch method {
		case "GET", "PUT", "MKCOL", "HEAD", "POST", "PROPFIND", "OPTIONS", "PATCH", "MOVE", "COPY", "LOCK", "UNLOCK", "DELETE":
		default:
			method = "HTTP"
		}
		stage, code = syncDiagnosticLabels(stage, code)
		record := syncRequestRecord{time.Now().UnixMilli(), stage, method, status, elapsed.Milliseconds(), expected, actual, code}
		m.mu.Lock()
		defer m.mu.Unlock()
		const maxEvents = 200
		if len(m.state.History) == maxEvents {
			copy(m.state.History, m.state.History[1:])
			m.state.History = m.state.History[:maxEvents-1]
		}
		m.state.History = append(m.state.History, record)
	}
}

// Access to the latest native transfer is independent of the manual lease,
// allowing diagnostics and cancellation during a scheduled background run.
func (s *syncSchedule) progress(withHistory bool) *syncProgressSnapshot {
	s.mu.Lock()
	meter := s.meter
	s.mu.Unlock()
	if meter == nil {
		return nil
	}
	state := meter.snapshot(withHistory)
	return &state
}
func (s *syncSchedule) beginTransfer(ctx context.Context, provider string) (context.Context, func()) {
	meter := newSyncMeter(false)
	switch provider {
	case "webdav", "s3", "git", "github", "gitee":
		meter.state.Provider = provider
	}
	s.mu.Lock()
	s.meter = meter
	s.mu.Unlock()
	return meter.context(ctx), meter.finish
}

// Active bytes are not verified bytes. Display both concurrent streams; never
// attribute one file’s bytes to the name last selected by a different worker.
type syncStreamView struct {
	File    string `json:"file"`
	Stage   string `json:"stage"`
	Length  int64  `json:"length"`
	Current int64  `json:"current"`
	Resumed int64  `json:"resumed"`
}

func syncStreamProgress(ctx context.Context, t *deltaHTTPTrace, n int64) {
	m := contextSyncMeter(ctx)
	if m == nil || ctx.Err() != nil || n <= 0 || n > t.full {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if ctx.Err() != nil || !m.state.Running {
		return
	}
	if m.streams == nil {
		m.streams = make(map[*deltaHTTPTrace]syncStreamView)
	}
	v, ok := m.streams[t]
	if !ok {
		file := syncDisplayObject(t.asset)
		if file == "" || !strings.HasPrefix(file, "asset-") || len(m.streams) >= deltaObjectWorkers {
			return
		}
		phase, _ := syncDiagnosticLabels(t.phase, "")
		v = syncStreamView{File: file, Stage: phase, Length: t.full, Resumed: t.offset}
	}
	v.Current = n
	m.streams[t] = v
}
func syncStreamEnd(ctx context.Context, t *deltaHTTPTrace) {
	if m := contextSyncMeter(ctx); m != nil {
		m.mu.Lock()
		delete(m.streams, t)
		m.mu.Unlock()
	}
}
