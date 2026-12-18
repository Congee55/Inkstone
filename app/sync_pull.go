package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// checkInkProbe reads one byte even if a server ignores Range. A successful
// probe is NOT a snapshot validation or an assurance of write permission.
func checkInkProbe(resp *http.Response) (inkSyncReply, error) {
	if resp.StatusCode == http.StatusPartialContent {
		total, ok := strings.CutPrefix(strings.ToLower(resp.Header.Get("Content-Range")), "bytes 0-0/")
		if !ok {
			return inkSyncReply{}, errors.New("服务返回的字节范围不匹配。请检查 WebDAV 或对象存储地址。")
		}
		if total != "*" {
			size, err := strconv.ParseInt(total, 10, 64)
			if err != nil || size < 1 {
				return inkSyncReply{}, errors.New("远端文件大小无效。")
			}
			if size > maxSyncSnapshot {
				return inkSyncReply{}, errors.New("远端快照超过 48 MiB。")
			}
		}
	}
	var b [1]byte
	if _, err := io.ReadFull(resp.Body, b[:]); err != nil {
		if errors.Is(err, io.EOF) {
			return inkSyncReply{}, errors.New("远端文件为空，不是有效的砚记快照。")
		}
		return inkSyncReply{}, errors.New("未能在时限内读取远端文件，请检查网络或稍后重试。")
	}
	if b[0] == '<' {
		return inkSyncReply{}, errors.New("远端返回了网页或 XML，请检查是否误填了登录页、分享页或目录地址。")
	}
	tag := resp.Header.Get("ETag")
	if !validETag(tag) || len(resp.Header.Values("ETag")) != 1 {
		tag = ""
	}
	return inkSyncReply{Info: "连接成功，可读取目标文件。拉取时再验证快照内容；未测试写入。", ReadBytes: 1, Revision: tag}, nil
}

// The renderer holds at most one previously validated JSON string. Keep only
// a short-lived opaque handle here, so a 304 does not need a second copy or
// another 48 MiB IPC transfer. Never serve cached content offline. The auth
// digest never leaves this process and covers the effective credential.
type inkCachedSnapshot struct {
	scope        [32]byte
	etag, ticket string
}
type inkPullCache struct {
	mu     sync.Mutex
	entry  inkCachedSnapshot
	expiry *time.Timer
}

func inkPullScope(q inkSyncRequest, endpoint string) [32]byte {
	b, _ := json.Marshal([]string{q.Provider, endpoint, q.Username, q.Password, q.Region, q.AccessKey, q.SecretKey, q.SessionToken, q.Token, q.Branch})
	defer clear(b)
	return sha256.Sum256(b)
}

func (c *inkPullCache) lookup(q inkSyncRequest, endpoint string) inkCachedSnapshot {
	if c == nil {
		return inkCachedSnapshot{}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entry.ticket == "" || q.CacheTicket != c.entry.ticket || c.entry.scope != inkPullScope(q, endpoint) {
		return inkCachedSnapshot{}
	}
	return c.entry
}

func (c *inkPullCache) save(q inkSyncRequest, endpoint, etag string) string {
	if c == nil || !validETag(etag) {
		return ""
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.expiry != nil {
		c.expiry.Stop()
	}
	c.entry = inkCachedSnapshot{scope: inkPullScope(q, endpoint), etag: etag, ticket: rand.Text()}
	var timer *time.Timer
	timer = time.AfterFunc(10*time.Minute, func() {
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.expiry == timer {
			c.entry = inkCachedSnapshot{}
			c.expiry = nil
		}
	})
	c.expiry = timer
	return c.entry.ticket
}

func (c *inkPullCache) clear() {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.expiry != nil {
		c.expiry.Stop()
		c.expiry = nil
	}
	c.entry = inkCachedSnapshot{}
}
