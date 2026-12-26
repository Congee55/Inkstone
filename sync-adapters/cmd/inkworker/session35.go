// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"inkstone/syncadapters/client"
	"io"
	"time"
)

// Private anonymous pipes only. No listener or replay; bounded frame and deadline.
func session35(root string, in io.Reader, out io.Writer) {
	r := bufio.NewReaderSize(in, 32<<10)
	for {
		var raw []byte
		for {
			frag, e := r.ReadSlice('\n')
			if len(raw)+len(frag) > 20<<20 {
				return
			}
			raw = append(raw, frag...)
			if e == nil {
				break
			}
			if e != bufio.ErrBufferFull {
				return
			}
		}
		var q client.Request
		if json.Unmarshal(raw, &q) != nil || q.Target != nil || q.Rollback != nil || q.BackupID != "" || (q.Provider != "webdav" && q.Provider != "s3") {
			return
		}
		switch q.Op {
		case "scan", "read", "get", "has", "put", "put-batch", "commit":
		default:
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
		v := client.Run(ctx, root, q)
		cancel()
		data, e := json.Marshal(v)
		if e != nil || len(data) > 20<<20 {
			return
		}
		var header [4]byte
		binary.BigEndian.PutUint32(header[:], uint32(len(data)))
		if _, e = out.Write(header[:]); e != nil {
			return
		}
		if _, e = out.Write(data); e != nil {
			return
		}
	}
}
