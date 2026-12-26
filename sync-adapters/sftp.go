// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"context"
	"errors"
	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
	c "inkstone/synccore"
	"io"
	"net"
	"net/url"
	"os"
	"path"
	"strings"
	"time"
)

// SFTP v3 cannot guarantee a compare-and-swap on an existing device head.
// Never translate a successful file rename into a write capability.
type SFTP struct {
	client *sftp.Client
	ssh    *ssh.Client
	root   string
	stop   func() bool
}

func NewSFTP(ctx context.Context, endpoint, user, password, hostKey string) (*SFTP, error) {
	return newSFTPAuth(ctx, endpoint, user, password, hostKey, "")
}
func newSFTPAuth(ctx context.Context, endpoint, user, password, hostKey, key string) (*SFTP, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "sftp" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Path == "" || u.Path == "/" || path.Clean(u.Path) != strings.TrimSuffix(u.Path, "/") || strings.ContainsAny(u.Path, "\\\x00") || user == "" || password == "" && key == "" || len(key) > 65536 || len(password) > 16384 || len(hostKey) != 50 || !strings.HasPrefix(hostKey, "SHA256:") {
		return nil, c.ErrUnsupported
	}
	port := u.Port()
	if port == "" {
		port = "22"
	}
	addr := net.JoinHostPort(u.Hostname(), port)
	var auth ssh.AuthMethod
	if key != "" {
		var signer ssh.Signer
		if password == "" {
			signer, err = ssh.ParsePrivateKey([]byte(key))
		} else {
			signer, err = ssh.ParsePrivateKeyWithPassphrase([]byte(key), []byte(password))
		}
		if err != nil {
			return nil, c.ErrUnconfirmed
		}
		auth = ssh.PublicKeys(signer)
	} else {
		auth = ssh.Password(password)
	}
	config := ssh.ClientConfig{User: user, Auth: []ssh.AuthMethod{auth}, HostKeyCallback: func(_ string, _ net.Addr, key ssh.PublicKey) error {
		if ssh.FingerprintSHA256(key) != hostKey {
			return c.ErrIntegrity
		}
		return nil
	}}
	conn, err := (&net.Dialer{Timeout: 10 * time.Second}).DialContext(ctx, "tcp", addr)
	if err != nil {
		return nil, err
	}
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	complete := false
	defer func() {
		if !complete {
			stop()
			conn.Close()
		}
	}()
	deadline := time.Now().Add(100 * time.Second)
	if d, ok := ctx.Deadline(); ok && d.Before(deadline) {
		deadline = d
	}
	if err = conn.SetDeadline(deadline); err != nil {
		return nil, err
	}
	cc, ch, req, err := ssh.NewClientConn(conn, addr, &config)
	if err != nil {
		return nil, err
	}
	session := ssh.NewClient(cc, ch, req)
	client, err := sftp.NewClient(session)
	if err != nil {
		session.Close()
		return nil, err
	}
	b := &SFTP{client, session, path.Clean(u.Path), stop}
	if _, err = b.checked("", true); err != nil {
		b.Close()
		return nil, err
	}
	complete = true
	return b, nil
}
func (b *SFTP) Close() { b.stop(); b.client.Close(); b.ssh.Close() }
func (b *SFTP) checked(k string, dir bool) (os.FileInfo, error) {
	if k != "" && !validKey(k) {
		return nil, c.ErrIntegrity
	}
	file := path.Join(b.root, k)
	real, err := b.client.RealPath(file)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, c.ErrNotFound
		}
		return nil, err
	}
	if real != file {
		return nil, c.ErrIntegrity
	}
	info, err := b.client.Lstat(file)
	if errors.Is(err, os.ErrNotExist) {
		return nil, c.ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if dir && !info.IsDir() || !dir && !info.Mode().IsRegular() {
		return nil, c.ErrIntegrity
	}
	return info, nil
}
func (b *SFTP) Get(ctx context.Context, key string) (io.ReadCloser, c.ObjectInfo, error) {
	info, err := b.checked(key, false)
	if err != nil {
		return nil, c.ObjectInfo{}, err
	}
	f, err := b.client.Open(path.Join(b.root, key))
	if err != nil {
		return nil, c.ObjectInfo{}, err
	}
	return f, c.ObjectInfo{Size: info.Size()}, nil
}
func (b *SFTP) List(ctx context.Context, prefix string) ([]string, error) {
	if prefix != "devices/" {
		return nil, c.ErrUnsupported
	}
	if _, err := b.checked("devices", true); err != nil {
		if errors.Is(err, c.ErrNotFound) {
			return []string{}, nil
		}
		return nil, err
	}
	entries, err := b.client.ReadDirContext(ctx, path.Join(b.root, "devices"))
	if err != nil {
		return nil, err
	}
	if len(entries) > 1000 {
		return nil, c.ErrIntegrity
	}
	var keys []string
	for _, e := range entries {
		if !e.Mode().IsRegular() || !validSegment(e.Name()) {
			return nil, c.ErrIntegrity
		}
		keys = append(keys, prefix+e.Name())
	}
	return keys, nil
}
func (b *SFTP) Put(context.Context, string, io.Reader, int64, *string) (c.ObjectInfo, error) {
	return c.ObjectInfo{}, c.ErrUnsupported
}
