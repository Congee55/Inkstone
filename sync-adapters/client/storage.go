package client

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"encoding/hex"
	c "inkstone/synccore"
	"io"
	"strings"
)

type prefix struct {
	c.Backend
	p string
}

func (b prefix) Get(ctx context.Context, k string) (io.ReadCloser, c.ObjectInfo, error) {
	return b.Backend.Get(ctx, b.p+k)
}
func (b prefix) Put(ctx context.Context, k string, r io.Reader, n int64, t *string) (c.ObjectInfo, error) {
	return b.Backend.Put(ctx, b.p+k, r, n, t)
}
func (b prefix) List(ctx context.Context, k string) ([]string, error) {
	l, e := b.Backend.List(ctx, b.p+k)
	for i, key := range l {
		if !strings.HasPrefix(key, b.p) {
			return nil, c.ErrIntegrity
		}
		l[i] = strings.TrimPrefix(key, b.p)
	}
	return l, e
}

type envelope struct {
	c.Backend
	aead  cipher.AEAD
	vault string
}

func sealed(b c.Backend, vault, key string) (c.Backend, error) {
	k, err := hex.DecodeString(key)
	if err != nil || len(k) != 32 {
		return nil, c.ErrIntegrity
	}
	block, err := aes.NewCipher(k)
	if err != nil {
		return nil, err
	}
	a, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return nil, err
	}
	return envelope{b, a, vault}, nil
}
func (e envelope) aad(k string) []byte { return []byte("inkstone/1/" + e.vault + "/" + k) }
func (e envelope) Get(ctx context.Context, k string) (io.ReadCloser, c.ObjectInfo, error) {
	r, info, err := e.Backend.Get(ctx, k)
	if err != nil {
		return nil, info, err
	}
	defer r.Close()
	a, err := io.ReadAll(io.LimitReader(r, (32<<20)+int64(e.aead.Overhead())+1))
	if err != nil {
		return nil, info, err
	}
	data, err := e.aead.Open(nil, nil, a, e.aad(k))
	if err != nil {
		return nil, info, c.ErrIntegrity
	}
	info.Size = int64(len(data))
	return io.NopCloser(bytes.NewReader(data)), info, nil
}
func (e envelope) Put(ctx context.Context, k string, r io.Reader, n int64, t *string) (c.ObjectInfo, error) {
	if n < 0 || n > 32<<20 {
		return c.ObjectInfo{}, c.ErrIntegrity
	}
	data, err := io.ReadAll(io.LimitReader(r, n+1))
	if err != nil || int64(len(data)) != n {
		return c.ObjectInfo{}, c.ErrIntegrity
	}
	sealed := e.aead.Seal(nil, nil, data, e.aad(k))
	info, err := e.Backend.Put(ctx, k, bytes.NewReader(sealed), int64(len(sealed)), t)
	info.Size = n
	return info, err
}
