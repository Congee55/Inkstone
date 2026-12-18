package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"sync"
	"time"
)

// The WebView2 RPC callback runs on the window thread. Return a short
// ticket immediately so a slow service never freezes typing or local saves.
type aiJob struct {
	cancel context.CancelFunc
	done   chan aiResult
}
type aiJobs struct {
	mu   sync.Mutex
	jobs map[string]*aiJob
}

func (q *aiJobs) start(in aiRequest) aiResult {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.jobs == nil {
		q.jobs = make(map[string]*aiJob)
	}
	if len(q.jobs) >= 4 {
		return aiResult{Error: "已有多个 AI 请求正在进行，请稍后重试"}
	}
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return aiResult{Error: "无法创建模型请求"}
	}
	token := hex.EncodeToString(id[:])
	ctx, cancel := context.WithCancel(context.Background())
	task := &aiJob{cancel: cancel, done: make(chan aiResult, 1)}
	q.jobs[token] = task
	go func() { defer cancel(); task.done <- requestAI(ctx, in) }()
	time.AfterFunc(2*time.Minute, func() { q.cancel(token) })
	return aiResult{Pending: token}
}
func (q *aiJobs) poll(token string) aiResult {
	q.mu.Lock()
	defer q.mu.Unlock()
	job := q.jobs[token]
	if job == nil {
		return aiResult{Error: "请求已取消或过期"}
	}
	select {
	case result := <-job.done:
		delete(q.jobs, token)
		job.cancel()
		return result
	default:
		return aiResult{Pending: token}
	}
}
func (q *aiJobs) cancel(token string) bool {
	q.mu.Lock()
	defer q.mu.Unlock()
	if job := q.jobs[token]; job != nil {
		delete(q.jobs, token)
		job.cancel()
		return true
	}
	return false
}
