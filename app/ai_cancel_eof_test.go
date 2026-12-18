package main

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

// A socket or adapter may return clean EOF as cancellation wins a race
// against the last read. Reproduce this boundary without timing a goroutine.
type aiCancelAtEOF struct {
	*strings.Reader
	cancel context.CancelFunc
}

func (b aiCancelAtEOF) Read(p []byte) (int, error) {
	n, err := b.Reader.Read(p)
	if err == io.EOF {
		b.cancel()
	}
	return n, err
}
func (aiCancelAtEOF) Close() error { return nil }

func TestAICancelAtCleanEOF(t *testing.T) {
	old, previous := http.DefaultTransport, networkManager
	t.Cleanup(func() { http.DefaultTransport, networkManager = old, previous })
	networkManager = NewNetworkManager()
	for _, test := range []struct {
		name, data string
		agent      bool
	}{
		{"partial-stream", aiFixtureSSE1, true},
		{"complete-stream", aiFixtureSSE1 + aiFixtureSSE2, true},
		{"model-list", "{\"data\":[{\"id\":\"fixture\"}]}", false},
	} {
		t.Run(test.name, func(t *testing.T) {
			j := agentFixture(t, "agent")
			ctx, cancel := context.WithCancel(j.ctx)
			defer cancel()
			http.DefaultTransport = aiWebMock(func(r *http.Request) (*http.Response, error) {
				if r.Body != nil {
					_ = r.Body.Close()
				}
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: aiCancelAtEOF{strings.NewReader(test.data), cancel}, Request: r}, nil
			})
			if test.agent {
				j.in.Endpoint = "http://127.0.0.1:1/v1/chat/completions"
				reply := aiTestGateway(j, ctx)
				if reply.Code != http.StatusBadRequest || !strings.Contains(j.modelError, "取消") || strings.Contains(reply.Body.String(), "第一段") || j.out.Tokens != 0 {
					t.Fatalf("cancelled stream: http=%d, diagnostic=%q, tokens=%d", reply.Code, j.modelError, j.out.Tokens)
				}
			} else {
				result := requestAI(ctx, aiRequest{Action: "models", Endpoint: "http://127.0.0.1:1/v1"})
				if result.OK || !strings.Contains(result.Error, "取消") || len(result.Models) > 0 {
					t.Fatalf("cancelled model list: ok=%t, diagnostic=%q", result.OK, result.Error)
				}
			}
			if ctx.Err() != context.Canceled {
				t.Fatal("expected cancellation at EOF")
			}
		})
	}
}
