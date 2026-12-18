package main

import (
	"crypto/rand"
	"errors"
	"sync"
	"time"
)

// A WebView2 event callback must return before a native picker starts its
// nested message pump. The initial RPC only queues work; a separate RPC,
// gated by the same trusted-page capability, consumes the result once.
// No path or error text is interpolated into JavaScript.
type desktopModalReply struct {
	Ticket string `json:"ticket,omitempty"`
	Value  any    `json:"value"`
}
type desktopModalResult struct {
	value any
	err   error
}
type desktopModals struct {
	mu      sync.Mutex
	active  string
	results map[string]desktopModalResult
}

func (m *desktopModals) submit(deferUI bool, dispatch func(func()), run func() (any, error)) (desktopModalReply, error) {
	if !deferUI {
		value, err := run()
		return desktopModalReply{Value: value}, err
	}
	m.mu.Lock()
	if m.active != "" {
		m.mu.Unlock()
		return desktopModalReply{}, errors.New("请先完成正在进行的文件或目录选择")
	}
	ticket := rand.Text()
	m.active = ticket
	m.mu.Unlock()

	dispatch(func() {
		// The UI thread can receive further host messages during a native dialog.
		// Never hold the gate mutex when entering modal UI.
		value, err := run()
		m.mu.Lock()
		m.active = ""
		if m.results == nil {
			m.results = make(map[string]desktopModalResult)
		}
		m.results[ticket] = desktopModalResult{value, err}
		m.mu.Unlock()
		// Discard abandoned replies, e.g. after the renderer has been reloaded.
		time.AfterFunc(2*time.Minute, func() { m.mu.Lock(); delete(m.results, ticket); m.mu.Unlock() })
	})
	return desktopModalReply{Ticket: ticket}, nil
}
func (m *desktopModals) take(ticket string) (desktopModalReply, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if ticket != "" && ticket == m.active {
		return desktopModalReply{Ticket: ticket}, nil
	}
	r, ok := m.results[ticket]
	if !ok {
		return desktopModalReply{}, errors.New("选择结果已过期，请重新选择")
	}
	delete(m.results, ticket)
	return desktopModalReply{Value: r.value}, r.err
}
