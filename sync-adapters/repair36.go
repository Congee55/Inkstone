// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"bytes"
	"context"
	c "inkstone/synccore"
	"io"
	"strings"
)

// The callback is bound to this authenticated operation, never to a pooled
// connection. Setup, migration, vault metadata and unguarded writes are excluded.
type repairKey36 struct{}

func WithDAVRepair36(ctx context.Context, check func(context.Context) error) context.Context {
	return context.WithValue(ctx, repairKey36{}, check)
}
func repairable36(ctx context.Context, key string, expected *string) func(context.Context) error {
	guard, _ := ctx.Value(repairKey36{}).(func(context.Context) error)
	if expected == nil || !strings.HasPrefix(key, "objects/") && !strings.HasPrefix(key, "devices/") {
		return nil
	}
	return guard
}
func replayBody36(r io.Reader, size int64) (io.Reader, func() io.Reader, error) {
	switch x := r.(type) {
	case *bytes.Reader:
		y := *x
		return r, func() io.Reader { z := y; return &z }, nil
	case *strings.Reader:
		y := *x
		return r, func() io.Reader { z := y; return &z }, nil
	}
	// This provider already caps each object size. Independent readers remain
	// safe if an HTTP transport finishes reading its first request asynchronously.
	b, err := io.ReadAll(io.LimitReader(r, size+1))
	if err != nil {
		return nil, nil, err
	}
	if int64(len(b)) != size {
		return nil, nil, c.ErrIntegrity
	}
	return bytes.NewReader(b), func() io.Reader { return bytes.NewReader(b) }, nil
}
