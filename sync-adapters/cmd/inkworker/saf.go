package main

import (
	"bytes"
	"context"
	"encoding/json"
	c "inkstone/synccore"
	"io"
)

// The tree URI stays inside Android. Only protocol object names pass over the
// worker pipe. DocumentsContract has no portable If-Match or atomic replacement.
type safReader struct {
	input  io.Reader
	output io.Writer
}
type response struct {
	Missing bool
	Data    []byte
	Keys    []string
}

func (b safReader) exchange(ctx context.Context, key string) (result response, err error) {
	if err = ctx.Err(); err != nil {
		return
	}
	if err = json.NewEncoder(b.output).Encode(map[string]string{"SAF": key}); err != nil {
		return
	}
	err = json.NewDecoder(io.LimitReader(b.input, 15<<20)).Decode(&result)
	if err == nil && result.Missing {
		err = c.ErrNotFound
	}
	return
}
func (b safReader) List(ctx context.Context, prefix string) ([]string, error) {
	if prefix != "devices/" {
		return nil, c.ErrUnsupported
	}
	r, e := b.exchange(ctx, prefix)
	if e == c.ErrNotFound {
		return []string{}, nil
	}
	if e == nil && r.Keys == nil {
		return nil, c.ErrIntegrity
	}
	return r.Keys, e
}
func (b safReader) Get(ctx context.Context, key string) (io.ReadCloser, c.ObjectInfo, error) {
	r, e := b.exchange(ctx, key)
	if e != nil {
		return nil, c.ObjectInfo{}, e
	}
	return io.NopCloser(bytes.NewReader(r.Data)), c.ObjectInfo{Size: int64(len(r.Data))}, nil
}
func (b safReader) Put(context.Context, string, io.Reader, int64, *string) (c.ObjectInfo, error) {
	return c.ObjectInfo{}, c.ErrUnsupported
}
