package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"time"
)

// A 60 s transfer deadline is unsuitable for a multi-MiB attachment on a
// slow connection. Keep it as the NO-PROGRESS limit and retain independent,
// finite per-stream and task limits. Only content transfers get this budget;
// probes, manifest operations, connection/TLS and response headers keep their
// shorter limits. A user's cancel or any earlier parent deadline always wins.
const (
	deltaStreamCap       = 50 * time.Minute
	deltaTransferTaskCap = 75 * time.Minute
)

var errDeltaIdle = errors.New("同步流长时间无进展")

func deltaJobBudget(action, provider string) time.Duration {
	if action == "schedule-run" || (provider == "webdav" || provider == "s3") &&
		(action == "delta-push" || action == "delta-ready" || action == "delta-auto") {
		return deltaTransferTaskCap
	}
	if strings.HasPrefix(action, "delta-") {
		return 10 * time.Minute
	}
	return 85 * time.Second
}

type deltaWatch struct {
	start time.Time
	last  atomic.Int64
}

func (t *deltaHTTPTrace) touch() {
	if t.watch != nil {
		t.watch.last.Store(int64(time.Since(t.watch.start)))
	}
}

func (t *deltaHTTPTrace) timedContext(parent context.Context, idle time.Duration, length int64) (context.Context, context.CancelFunc) {
	if length <= 0 || length > maxAssetSize || idle <= 0 {
		return context.WithTimeout(parent, idle)
	}
	// Size-based allowance at a floor of 512 bytes/second; capped even if a
	// broken server drip-feeds the stream. Workers share the shorter job budget.
	budget := min(deltaStreamCap, idle+time.Duration((length+511)/512)*time.Second)
	deadline, stop := context.WithTimeout(parent, budget)
	ctx, cancel := context.WithCancelCause(deadline)
	w := &deltaWatch{start: time.Now()}
	t.watch = w
	go func() {
		timer := time.NewTimer(idle)
		defer timer.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-timer.C:
				remaining := idle - (time.Since(w.start) - time.Duration(w.last.Load()))
				if remaining <= 0 {
					cancel(errDeltaIdle)
					return
				}
				timer.Reset(remaining)
			}
		}
	}()
	return ctx, func() { cancel(nil); stop() }
}

// Range reassembly is confined to one fetch, one credential scope and one
// known immutable object. A tag only pins a representation, never proves a
// content digest. The complete SHA-256 must still match the expected ID.
func validDeltaSuffix(r *http.Response, tag string, offset, total int64) bool {
	if offset <= 0 || total <= offset || !validETag(tag) || deltaStrongTag(r) != tag || r.ContentLength != total-offset {
		return false
	}
	v := r.Header.Values("Content-Range")
	return len(v) == 1 && v[0] == fmt.Sprintf("bytes %d-%d/%d", offset, total-1, total)
}

func (p *deltaPreview) validAt(action string, now time.Time) bool {
	return !now.After(p.until) || (action == "delta-ack" && p.ready && !now.After(p.ackUntil))
}

// Counts are based only on local canonical v2 bytes. This is not a promise
// about traffic: the destination is contacted only once the user approves.
type deltaBreakdown struct {
	NotesBytes   int64 `json:"noteBytes"`
	AssetsBytes  int64 `json:"assetBytes"`
	PDFBytes     int64 `json:"pdfBytes"`
	PDFs         int   `json:"pdfs"`
	Base         bool  `json:"base"`
	ChangedNotes int   `json:"changedNotes"`
	AddedAssets  int   `json:"addedAssets"`
	Candidate    int64 `json:"candidateBytes"`
}

func deltaPreviewSizes(disk deltaDisk, base deltaManifest) *deltaBreakdown {
	v := &deltaBreakdown{Base: base.Vault != ""}
	known := make(map[string]bool)
	for _, entry := range base.Notes {
		known[entry.Hash] = true
		for _, id := range entry.Assets {
			known[id] = true
		}
	}
	for h, raw := range disk.raw {
		n := int64(len(raw))
		v.NotesBytes += n
		if !known[h] {
			v.ChangedNotes++
			v.Candidate += n
		}
	}
	for id, n := range disk.sizes {
		v.AssetsBytes += n
		if strings.HasSuffix(id, ".pdf") {
			v.PDFs++
			v.PDFBytes += n
		}
		if !known[id] {
			v.AddedAssets++
			v.Candidate += n
		}
	}
	return v
}
