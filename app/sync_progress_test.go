package main

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestInkSync28ProgressPrivacyAndCounters(t *testing.T) {
	var s syncSchedule
	ctx, finish := s.beginTransfer(context.Background(), "webdav")
	secret := "secret123"
	syncProgressStage(ctx, "笔记正文", "https://private:secret123@fixture.test/aaa")
	syncProgressHTTP(ctx, "笔记正文", secret, 403, 8*time.Millisecond, -1, 33, secret)
	first := s.progress(true)
	if first.Stage != "同步传输" || first.File != "" || first.History[0].Code != "other" || first.History[0].Method != "HTTP" {
		t.Fatal("untrusted stages/paths must not be logged", first)
	}
	encoded, e := json.Marshal(first)
	if e != nil || strings.Contains(string(encoded), secret) || strings.Contains(string(encoded), "笔记正文") || strings.Contains(string(encoded), "fixture.test") {
		t.Fatal("credentials in progress", e)
	}
	file := "asset-" + strings.Repeat("a", 64) + ".pdf"
	syncProgressStage(ctx, "上传附件原件", file)
	syncProgressTotal(ctx, 4, 4000)
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for n := 0; n < 100; n++ {
				syncProgressBytes(ctx, true, 10)
				syncProgressBytes(ctx, false, 15)
				syncProgressHTTP(ctx, "上传后回读", "GET", 200, 12*time.Millisecond, 15, 15, "")
				if n%5 == 0 {
					_ = s.progress(false)
				}
			}
			syncProgressFileDone(ctx, file, 1000)
		}()
	}
	wg.Wait()
	syncProgressRetry(ctx, file, 1)
	syncProgressHTTP(ctx, "上传后回读", "GET", 200, 123*time.Millisecond, 1000, 413, "unexpected_eof")
	if light := s.progress(false); len(light.History) > 0 || !light.Running || light.Up != 4000 || light.Down != 6000 || light.Verified != 4000 || light.Files != 4 || light.Done != 4 || light.Retry != 1 || light.Retries != 1 || light.UpRate <= 0 || light.DownRate <= 0 || light.File != file {
		t.Fatal("wrong concurrent counters", light)
	}
	finish()
	final := s.progress(true)
	if final.Running || final.Events != 200 || len(final.History) != 200 {
		t.Fatal("history not bounded")
	}
	last := final.History[len(final.History)-1]
	if last.Status != 200 || last.Expected != 1000 || last.Actual != 413 || last.Elapsed != 123 || last.Code != "unexpected_eof" || last.Method != "GET" || last.Stage != "上传后回读" {
		t.Fatal("incomplete receipt", last)
	}
	final.History[0].Code = "mutated"
	if s.progress(true).History[0].Code == "mutated" {
		t.Fatal("diagnostics leaked a mutable reference")
	}
	if s.progress(false).UpRate != final.UpRate {
		t.Fatal("completed speed drifted after timer stopped")
	}
}

func TestInkSync28UnknownNoteSize(t *testing.T) {
	var s syncSchedule
	ctx, finish := s.beginTransfer(context.Background(), "webdav")
	defer finish()
	syncProgressTotal(ctx, 2, 0)
	syncProgressFileDone(ctx, "", 150)
	if p := s.progress(false); p.Bytes != 0 || p.Verified != 150 {
		t.Fatal("invented unknown total", p)
	}
	syncProgressFileDone(ctx, "", 53)
	if p := s.progress(false); p.Bytes != 203 || p.Verified != 203 {
		t.Fatal("final known size was not measured", p)
	}
}

func TestInkSync28RetryFollowsCurrentFile(t *testing.T) {
	meter := newSyncMeter(false)
	ctx := meter.context(context.Background())
	file := "asset-" + strings.Repeat("b", 64) + ".png"
	other := "note-" + strings.Repeat("c", 64) + ".json"
	syncProgressRetry(ctx, file, 1)
	syncProgressRetry(ctx, other, 0)
	syncProgressStage(ctx, "上传后回读", file)
	if p := meter.snapshot(false); p.Retry != 1 || p.Retries != 1 || p.File != file {
		t.Fatal("retry attributed to the wrong parallel transfer", p)
	}
	syncProgressStage(ctx, "上传笔记修订", other)
	if p := meter.snapshot(false); p.Retry != 0 || p.Retries != 1 || p.File != other {
		t.Fatal("new file inherited another file's retry", p)
	}
}
