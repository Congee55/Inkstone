package main

import (
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
)

// A renderer can request a picker, never supply paths. Only files returned by
// that picker are exposed, in small chunks and only for a short-lived ticket.
const (
	assetChunkSize  = 192 * 1024
	assetImageLimit = 15 << 20
	assetFileLimit  = 64 << 20
	assetBatchLimit = 80 << 20
)

type assetEntry struct {
	Name string `json:"name"`
	Size int    `json:"size"`
	data []byte
}
type assetResult struct {
	State string       `json:"state"`
	Error string       `json:"error,omitempty"`
	Files []assetEntry `json:"files,omitempty"`
}

func assetPaths(buf []uint16) ([]string, error) {
	// OPENFILENAMEW + OFN_EXPLORER: single absolute file or directory
	// followed by individual leaf names. Both formats are double-NUL terminated.
	var parts []string
	start := 0
	for i, c := range buf {
		if c != 0 {
			continue
		}
		if start == i {
			if len(parts) == 0 {
				break
			}
			if len(parts) == 1 {
				return parts, nil
			}
			files := make([]string, 0, len(parts)-1)
			for _, name := range parts[1:] {
				if name == "." || name == ".." || strings.ContainsAny(name, `/\:`) {
					return nil, errors.New("所选文件名无效")
				}
				files = append(files, filepath.Join(parts[0], name))
			}
			return files, nil
		}
		parts = append(parts, string(utf16.Decode(buf[start:i])))
		if len(parts) > 11 {
			return nil, errors.New("一次最多插入 10 个附件")
		}
		start = i + 1
	}
	return nil, errors.New("无法读取选择结果，请重试")
}

func readSelectedAsset(path string, limit int64) (assetEntry, error) {
	var entry assetEntry
	file, err := os.Open(path)
	if err != nil {
		return entry, errors.New("无法打开文件。请检查读取权限，或先将云端文件下载到本机。")
	}
	defer file.Close()
	st, err := file.Stat()
	if err != nil || !st.Mode().IsRegular() {
		return entry, errors.New("请选择普通文件。")
	}
	if st.Size() > limit {
		return entry, fmt.Errorf("单个文件不能超过 %d MB。", limit>>20)
	}
	b, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil || int64(len(b)) != st.Size() {
		return entry, errors.New("文件读取不完整或已发生改变。请重新选择。")
	}
	return assetEntry{Name: filepath.Base(path), Size: len(b), data: b}, nil
}

func gatherAssets(kind string, paths []string) assetResult {
	fail := func(reason string) assetResult { return assetResult{State: "error", Error: reason} }
	if len(paths) == 0 {
		return assetResult{State: "cancelled"}
	}
	limit := int64(assetFileLimit)
	switch kind {
	case "image":
		if len(paths) != 1 {
			return fail("一次请选择一张图片。")
		}
		limit = assetImageLimit
	case "attachment":
		if len(paths) > 10 {
			return fail("一次最多插入 10 个附件。")
		}
	default:
		return fail("文件类型无效。")
	}
	out := assetResult{State: "ready"}
	total := 0
	for _, path := range paths {
		file, err := readSelectedAsset(path, limit)
		if err != nil {
			return fail(filepath.Base(path) + "：" + err.Error())
		}
		total += file.Size
		if total > assetBatchLimit {
			return fail("一次最多插入 80 MB 附件。")
		}
		out.Files = append(out.Files, file)
	}
	return out
}

type assetPicker struct {
	mu     sync.Mutex
	ticket string
	result assetResult
}

func (p *assetPicker) start(kind string, dispatch func(func()), choose func(string) ([]string, error)) (string, error) {
	if kind != "image" && kind != "attachment" {
		return "", errors.New("未知的插入类型")
	}
	ticket := rand.Text()
	p.mu.Lock()
	if p.ticket != "" {
		p.mu.Unlock()
		return "", errors.New("上一个选择窗口尚未关闭。请稍后重试。")
	}
	p.ticket = ticket
	p.result = assetResult{State: "pending"}
	p.mu.Unlock()
	// Never enter a modal loop synchronously from the WebView2 event callback.
	// Dispatch runs on the shell's STA after the current callback has returned.
	dispatch(func() {
		paths, err := choose(kind)
		if err != nil {
			p.finish(ticket, assetResult{State: "error", Error: err.Error()})
			return
		}
		if len(paths) == 0 {
			p.finish(ticket, assetResult{State: "cancelled"})
			return
		}
		go func() { p.finish(ticket, gatherAssets(kind, paths)) }()
	})
	return ticket, nil
}
func (p *assetPicker) finish(ticket string, res assetResult) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.ticket != ticket {
		return
	}
	p.result = res
	time.AfterFunc(2*time.Minute, func() { p.release(ticket) })
}
func (p *assetPicker) info(ticket string) (assetResult, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if ticket == "" || ticket != p.ticket {
		return assetResult{}, errors.New("选择已过期，请重新选择文件。")
	}
	return p.result, nil
}
func (p *assetPicker) chunk(ticket string, index, offset int) ([]byte, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if ticket == "" || ticket != p.ticket || p.result.State != "ready" || index < 0 || index >= len(p.result.Files) {
		return nil, errors.New("文件已失效，请重试。")
	}
	data := p.result.Files[index].data
	if offset < 0 || offset >= len(data) || offset%assetChunkSize != 0 {
		return nil, errors.New("文件分段位置无效。")
	}
	return data[offset:min(offset+assetChunkSize, len(data))], nil
}
func (p *assetPicker) release(ticket string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.ticket != ticket {
		return
	}
	p.ticket = ""
	p.result = assetResult{}
}
