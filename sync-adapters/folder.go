package syncadapters

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"

	core "inkstone/synccore"
)

var ErrBusy = errors.New("local synchronization object busy")

type Folder struct {
	root  *os.Root
	locks *os.Root
}

func under(base, target string) bool {
	r, e := filepath.Rel(base, target)
	return e == nil && r != ".." && !strings.HasPrefix(r, ".."+string(filepath.Separator)) && !filepath.IsAbs(r)
}

// NewFolder opens an existing user-selected synchronization directory with confined path access.
// stateDir is a local-only private state directory, shared by all instances using the same local root.
// This adapter does not provide cross-machine CAS for a shared writer identity on a third-party
// replica: each device must exclusively own its UUID/head. Windows/Android SAF are not interchangeable.
func NewFolder(folder, stateDir string) (*Folder, error) {
	folder, e := filepath.Abs(folder)
	if e != nil {
		return nil, e
	}
	stateDir, e = filepath.Abs(stateDir)
	if e != nil {
		return nil, e
	}
	folder, e = filepath.EvalSymlinks(folder)
	if e != nil {
		return nil, e
	}
	stateDir, e = filepath.EvalSymlinks(stateDir)
	if e != nil {
		return nil, e
	}
	if under(folder, stateDir) || under(stateDir, folder) {
		return nil, fmt.Errorf("sync data and lock state must use separate trees")
	}
	root, e := os.OpenRoot(folder)
	if e != nil {
		return nil, e
	}
	identity := filepath.Clean(folder)
	if runtime.GOOS == "windows" {
		identity = strings.ToLower(identity)
	}
	lockTag := sha256.Sum256([]byte(identity))
	state, e := os.OpenRoot(stateDir)
	if e != nil {
		root.Close()
		return nil, e
	}
	defer state.Close()
	lockPath := hex.EncodeToString(lockTag[:])
	if e = state.MkdirAll(lockPath, 0700); e != nil {
		root.Close()
		return nil, e
	}
	lockRoot, e := state.OpenRoot(lockPath)
	if e != nil {
		root.Close()
		return nil, e
	}
	return &Folder{root: root, locks: lockRoot}, nil
}
func (f *Folder) Close() error { return errors.Join(f.root.Close(), f.locks.Close()) }

type ctxReader struct {
	ctx context.Context
	r   io.Reader
}

func (c ctxReader) Read(p []byte) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.r.Read(p)
}

// A device manifest can be replaced atomically between Lstat and Open.
// Never use a handle whose identity changed. Retry from the confined root,
// preserving regular-file, size and identity checks on every attempt.
func (f *Folder) openRegular(key string) (*os.File, fs.FileInfo, error) {
	for attempt := 0; attempt < 4; attempt++ {
		in, stat, err := f.openRegularOnce(key)
		if !errors.Is(err, ErrBusy) {
			return in, stat, err
		}
	}
	return nil, nil, ErrBusy
}
func (f *Folder) openRegularOnce(key string) (*os.File, fs.FileInfo, error) {
	if !validKey(key) {
		return nil, nil, fmt.Errorf("invalid synchronization key")
	}
	path := filepath.FromSlash(key)
	before, e := f.root.Lstat(path)
	if errors.Is(e, fs.ErrNotExist) {
		return nil, nil, core.ErrNotFound
	}
	if e != nil {
		return nil, nil, e
	}
	if !before.Mode().IsRegular() {
		return nil, nil, core.ErrIntegrity
	}
	in, e := f.root.Open(path)
	if errors.Is(e, fs.ErrNotExist) {
		return nil, nil, core.ErrNotFound
	}
	if e != nil {
		return nil, nil, e
	}
	stat, e := in.Stat()
	if e != nil {
		in.Close()
		return nil, nil, e
	}
	if !stat.Mode().IsRegular() || stat.Size() > MaxObjectSize {
		in.Close()
		return nil, nil, core.ErrIntegrity
	}
	if !os.SameFile(before, stat) {
		in.Close()
		return nil, nil, ErrBusy
	}
	return in, stat, nil
}
func (f *Folder) Get(ctx context.Context, key string) (io.ReadCloser, core.ObjectInfo, error) {
	in, st, e := f.openRegular(key)
	if e != nil {
		return nil, core.ObjectInfo{}, e
	}
	h := sha256.New()
	n, e := io.Copy(h, io.LimitReader(ctxReader{ctx, in}, st.Size()+1))
	if e != nil || n != st.Size() {
		in.Close()
		if e == nil {
			e = core.ErrIntegrity
		}
		return nil, core.ObjectInfo{}, e
	}
	if _, e = in.Seek(0, io.SeekStart); e != nil {
		in.Close()
		return nil, core.ObjectInfo{}, e
	}
	return in, core.ObjectInfo{Size: n, Validator: hex.EncodeToString(h.Sum(nil))}, nil
}
func (f *Folder) acquire(key string) (func(), error) {
	h := sha256.Sum256([]byte(key))
	name := hex.EncodeToString(h[:])
	out, e := f.locks.OpenFile(name, os.O_RDWR|os.O_CREATE, 0600)
	if e != nil {
		return nil, e
	}
	if e = lockFile(out); e != nil {
		out.Close()
		return nil, e
	}
	// Closing the exclusive OS lock handle releases it even after a crash.
	return func() { _ = out.Close() }, nil
}
func (f *Folder) Put(ctx context.Context, key string, body io.Reader, size int64, expected *string) (core.ObjectInfo, error) {
	var zero core.ObjectInfo
	if !validKey(key) || body == nil || size < 0 || size > MaxObjectSize {
		return zero, fmt.Errorf("invalid synchronization key or byte count")
	}
	if e := ctx.Err(); e != nil {
		return zero, e
	}
	target := filepath.FromSlash(key)
	parent := filepath.Dir(target)
	if e := f.root.MkdirAll(parent, 0700); e != nil {
		return zero, e
	}
	tmp := filepath.Join(parent, ".incoming-"+strings.ToLower(rand.Text()))
	out, e := f.root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if e != nil {
		return zero, e
	}
	defer f.root.Remove(tmp)
	h := sha256.New()
	n, e := io.Copy(io.MultiWriter(out, h), io.LimitReader(ctxReader{ctx, body}, size+1))
	if e == nil && n != size {
		e = core.ErrIntegrity
	}
	if e == nil {
		e = out.Sync()
	}
	e = errors.Join(e, out.Close())
	if e != nil {
		return zero, e
	}
	release, e := f.acquire(key)
	if e != nil {
		return zero, e
	}
	defer release()
	if expected != nil {
		fh, info, e := f.Get(ctx, key)
		if e == nil {
			fh.Close()
		}
		switch {
		case errors.Is(e, core.ErrNotFound):
			if *expected != "" {
				return zero, core.ErrPrecondition
			}
		case e != nil:
			return zero, e
		default:
			if *expected == "" || info.Validator != *expected {
				return zero, core.ErrPrecondition
			}
		}
	}
	if e = ctx.Err(); e != nil {
		return zero, e
	}
	if expected != nil && *expected == "" {
		// Hard-link creation never replaces competing bytes even if a non-cooperating writer appeared.
		if e = f.root.Link(tmp, target); errors.Is(e, fs.ErrExist) {
			return zero, core.ErrPrecondition
		}
	} else {
		e = f.root.Rename(tmp, target)
	}
	if e != nil {
		return zero, e
	}
	return core.ObjectInfo{Size: n, Validator: hex.EncodeToString(h.Sum(nil))}, nil
}
func (f *Folder) removeProbe(ctx context.Context, key, validator string) error {
	if !strings.HasPrefix(key, "probes/") || !validKey(key) || validator == "" {
		return core.ErrUnsupported
	}
	release, e := f.acquire(key)
	if e != nil {
		return e
	}
	defer release()
	fd, info, e := f.Get(ctx, key)
	if errors.Is(e, core.ErrNotFound) {
		return nil
	}
	if e != nil {
		return e
	}
	fd.Close()
	if info.Validator != validator {
		return core.ErrPrecondition
	}
	return f.root.Remove(filepath.FromSlash(key))
}
func (f *Folder) List(ctx context.Context, prefix string) ([]string, error) {
	dir, e := listDir(prefix)
	if e != nil {
		return nil, e
	}
	path := "."
	if dir != "" {
		path = filepath.FromSlash(dir)
	}
	dirs := []string{path}
	out := make([]string, 0)
	for i := 0; i < len(dirs); i++ {
		if e := ctx.Err(); e != nil {
			return nil, e
		}
		if len(dirs) > maxListDirs || len(out) > maxListEntries {
			return nil, fmt.Errorf("directory synchronization traversal exceeds safety limit")
		}
		st, e := f.root.Lstat(dirs[i])
		if errors.Is(e, fs.ErrNotExist) && i == 0 && dir != "" {
			return out, nil
		}
		if e != nil {
			return nil, e
		}
		if !st.IsDir() {
			return nil, core.ErrIntegrity
		}
		d, e := f.root.Open(dirs[i])
		if e != nil {
			return nil, e
		}
		readErr := func() error {
			defer d.Close()
			for {
				if e := ctx.Err(); e != nil {
					return e
				}
				entries, e := d.ReadDir(256)
				for _, entry := range entries {
					if !validSegment(entry.Name()) {
						continue
					}
					joined := filepath.Join(dirs[i], entry.Name())
					if entry.IsDir() {
						dirs = append(dirs, joined)
						continue
					}
					if !entry.Type().IsRegular() {
						return core.ErrIntegrity
					}
					out = append(out, filepath.ToSlash(joined))
				}
				if len(dirs) > maxListDirs || len(out) > maxListEntries {
					return fmt.Errorf("directory synchronization traversal exceeds safety limit")
				}
				if errors.Is(e, io.EOF) {
					return nil
				}
				if e != nil {
					return e
				}
			}
		}()
		if readErr != nil {
			return nil, readErr
		}
	}
	sort.Strings(out)
	return out, nil
}
