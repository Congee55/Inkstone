package main

import (
	"bytes"
	"compress/zlib"
	"crypto/sha1" // Git's default object format; not used for authentication.
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

var gitSyncMu sync.Mutex
var gitObjectID = regexp.MustCompile("^[0-9a-f]{40}$")

const gitVaultTreePrefix = "100644 vault.json\x00"

type localInkGit struct{ path string }

func openInkGit(appRoot string) (localInkGit, error) {
	g := localInkGit{filepath.Join(appRoot, "versions.git")}
	if err := os.MkdirAll(appRoot, 0700); err != nil {
		return g, err
	}
	for _, dir := range []string{g.path, filepath.Join(g.path, "objects"), filepath.Join(g.path, "refs"), filepath.Join(g.path, "refs", "heads")} {
		if err := requireInkDir(dir); err != nil {
			return g, err
		}
	}
	for _, item := range []struct{ name, content string }{
		{"HEAD", "ref: refs/heads/main\n"},
		{"config", "[core]\n\trepositoryformatversion = 0\n\tbare = true\n"},
	} {
		f := filepath.Join(g.path, item.name)
		if _, err := regularInkFile(f); os.IsNotExist(err) {
			if err := inkWriteExclusive(f, []byte(item.content)); err != nil && !os.IsExist(err) {
				return g, err
			}
		} else if err != nil {
			return g, err
		}
	}
	head, err := inkReadFile(filepath.Join(g.path, "HEAD"), 256)
	if err != nil || string(head) != "ref: refs/heads/main\n" {
		return g, errors.New("本地版本库 HEAD 与预期不符。")
	}
	return g, nil
}

func requireInkDir(dir string) error {
	f, err := os.Lstat(dir)
	if os.IsNotExist(err) {
		if err := os.Mkdir(dir, 0700); err != nil && !os.IsExist(err) {
			return err
		}
		f, err = os.Lstat(dir)
	}
	if err != nil {
		return err
	}
	if !f.IsDir() || f.Mode()&os.ModeSymlink != 0 {
		return errors.New("版本库路径不是普通文件夹。")
	}
	return nil
}

func regularInkFile(name string) (os.FileInfo, error) {
	f, err := os.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !f.Mode().IsRegular() {
		return nil, errors.New("版本库路径不是普通文件。")
	}
	return f, nil
}

func inkReadFile(name string, limit int64) ([]byte, error) {
	info, err := regularInkFile(name)
	if err != nil {
		return nil, err
	}
	if info.Size() > limit {
		return nil, errors.New("版本库文件超过安全读取限制。")
	}
	f, err := os.Open(name)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return inkReadLimit(f, limit)
}

func inkReadLimit(r io.Reader, max int64) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r, max+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > max {
		return nil, errors.New("版本库文件超过安全读取限制。")
	}
	return b, nil
}

func inkWriteExclusive(name string, content []byte) error {
	f, err := os.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, writeErr := f.Write(content)
	if writeErr == nil {
		writeErr = f.Sync()
	}
	if err := f.Close(); writeErr == nil {
		writeErr = err
	}
	if writeErr != nil {
		_ = os.Remove(name)
	}
	return writeErr
}

func gitObjectHash(prefix, data []byte) string {
	h := sha1.New()
	_, _ = h.Write(prefix)
	_, _ = h.Write(data)
	return hex.EncodeToString(h.Sum(nil))
}

func (g localInkGit) writeObject(kind string, data []byte) (string, error) {
	header := fmt.Appendf(nil, "%s %d\x00", kind, len(data))
	id := gitObjectHash(header, data)
	dir := filepath.Join(g.path, "objects", id[:2])
	if err := requireInkDir(dir); err != nil {
		return "", err
	}
	fname := filepath.Join(dir, id[2:])
	if _, err := regularInkFile(fname); err == nil {
		return id, nil
	} else if !os.IsNotExist(err) {
		return "", err
	}
	f, err := os.CreateTemp(dir, "ink-object-")
	if err != nil {
		return "", err
	}
	defer os.Remove(f.Name())
	z := zlib.NewWriter(f)
	_, err = z.Write(header)
	if err == nil {
		_, err = z.Write(data)
	}
	if closeErr := z.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return "", err
	}
	return id, os.Rename(f.Name(), fname)
}

func (g localInkGit) readObject(id, kind string, max int64) ([]byte, error) {
	if !gitObjectID.MatchString(id) {
		return nil, errors.New("版本对象的 ID 无效。")
	}
	dir := filepath.Join(g.path, "objects", id[:2])
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil, errors.New("找不到版本对象。请勿对砚记版本库手动执行 git gc。")
	}
	compressed, err := inkReadFile(filepath.Join(dir, id[2:]), max+(1<<20))
	if err != nil {
		return nil, err
	}
	z, err := zlib.NewReader(bytes.NewReader(compressed))
	if err != nil {
		return nil, err
	}
	b, err := inkReadLimit(z, max+96)
	_ = z.Close()
	if err != nil {
		return nil, err
	}
	i := bytes.IndexByte(b, 0)
	if i <= 0 || i > 96 {
		return nil, errors.New("版本数据损坏。")
	}
	size := len(b) - i - 1
	if int64(size) > max || string(b[:i]) != fmt.Sprintf("%s %d", kind, size) ||
		gitObjectHash(b[:i+1], b[i+1:]) != id {
		return nil, errors.New("版本数据损坏或没有通过校验。")
	}
	return b[i+1:], nil
}

func (g localInkGit) head() (string, error) {
	data, err := inkReadFile(filepath.Join(g.path, "refs", "heads", "main"), 256)
	if os.IsNotExist(err) {
		if _, packedErr := os.Lstat(filepath.Join(g.path, "packed-refs")); !os.IsNotExist(packedErr) {
			return "", errors.New("发现 Git 已压缩版本库。请保留砚记使用的独立版本库，不要手动 gc 或打包引用。")
		}
		return "", nil
	}
	if err != nil {
		return "", err
	}
	s := strings.TrimSpace(string(data))
	if !gitObjectID.MatchString(s) {
		return "", errors.New("版本库引用无效。")
	}
	return s, nil
}

type gitInkParsed struct {
	tree, parent string
	meta         inkSyncCommit
}

func (g localInkGit) readCommit(id string) (gitInkParsed, error) {
	b, err := g.readObject(id, "commit", 16<<10)
	if err != nil {
		return gitInkParsed{}, err
	}
	h, msg, ok := strings.Cut(string(b), "\n\n")
	if !ok {
		return gitInkParsed{}, errors.New("版本信息损坏。")
	}
	p := gitInkParsed{meta: inkSyncCommit{ID: id, Message: strings.TrimSpace(msg)}}
	for _, line := range strings.Split(h, "\n") {
		switch {
		case strings.HasPrefix(line, "tree "):
			p.tree = strings.TrimPrefix(line, "tree ")
		case strings.HasPrefix(line, "parent "):
			if p.parent != "" {
				return p, errors.New("砚记版本库不支持外部合并提交。")
			}
			p.parent = strings.TrimPrefix(line, "parent ")
		case strings.HasPrefix(line, "committer "):
			f := strings.Fields(line)
			if len(f) >= 4 {
				secs, _ := strconv.ParseInt(f[len(f)-2], 10, 64)
				p.meta.At = secs * 1000
			}
		}
	}
	if !gitObjectID.MatchString(p.tree) || p.parent != "" && !gitObjectID.MatchString(p.parent) {
		return p, errors.New("版本树或上一个版本 ID 无效。")
	}
	return p, nil
}

func cleanInkGitMessage(msg string) string {
	msg = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, msg)
	msg = strings.Join(strings.Fields(msg), " ")
	if msg == "" {
		return "保存砚记笔记库快照"
	}
	if utf8.RuneCountInString(msg) > 160 {
		msg = string([]rune(msg)[:160])
	}
	return msg
}

func (g localInkGit) save(snapshot, message string, now time.Time) (inkSyncReply, error) {
	if err := validateSyncSnapshot(snapshot); err != nil {
		return inkSyncReply{}, err
	}
	// Remove the export timestamp so a new checkpoint is only written when
	// note data changes. Indent the JSON for external read-only Git review.
	var rawSnapshot map[string]json.RawMessage
	if err := json.Unmarshal([]byte(snapshot), &rawSnapshot); err != nil {
		return inkSyncReply{}, err
	}
	delete(rawSnapshot, "exportedAt")
	pretty, err := json.MarshalIndent(rawSnapshot, "", "  ")
	if err != nil {
		return inkSyncReply{}, err
	}
	if len(pretty) > maxSyncSnapshot {
		pretty, err = json.Marshal(rawSnapshot)
		if err != nil {
			return inkSyncReply{}, err
		}
	}
	blob, err := g.writeObject("blob", pretty)
	if err != nil {
		return inkSyncReply{}, err
	}
	raw, _ := hex.DecodeString(blob)
	tree, err := g.writeObject("tree", append([]byte(gitVaultTreePrefix), raw...))
	if err != nil {
		return inkSyncReply{}, err
	}

	ref := filepath.Join(g.path, "refs", "heads", "main")
	lockPath := ref + ".lock"
	lock, err := os.OpenFile(lockPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return inkSyncReply{}, errors.New("本地 Git 版本库正被写入，或上次异常退出留下锁文件。")
	}
	defer os.Remove(lockPath)
	defer lock.Close()
	parent, err := g.head()
	if err != nil {
		return inkSyncReply{}, err
	}
	prefix := "tree " + tree + "\n"
	if parent != "" {
		p, err := g.readCommit(parent)
		if err != nil {
			return inkSyncReply{}, err
		}
		if p.tree == tree {
			return inkSyncReply{Commit: parent, Unchanged: true}, nil
		}
		prefix += "parent " + parent + "\n"
	}
	who := fmt.Sprintf("Inkstone Notes <inkstone@localhost> %d +0000", now.Unix())
	body := prefix + "author " + who + "\ncommitter " + who + "\n\n" + cleanInkGitMessage(message) + "\n"
	commit, err := g.writeObject("commit", []byte(body))
	if err != nil {
		return inkSyncReply{}, err
	}
	if _, err = lock.WriteString(commit + "\n"); err != nil {
		return inkSyncReply{}, err
	}
	if err = lock.Sync(); err != nil {
		return inkSyncReply{}, err
	}
	if err = lock.Close(); err != nil {
		return inkSyncReply{}, err
	}
	if err = os.Rename(lockPath, ref); err != nil {
		return inkSyncReply{}, err
	}
	return inkSyncReply{Commit: commit}, nil
}

func (g localInkGit) get(commit string) (inkSyncReply, error) {
	p, err := g.readCommit(commit)
	if err != nil {
		return inkSyncReply{}, err
	}
	tree, err := g.readObject(p.tree, "tree", 1000)
	if err != nil {
		return inkSyncReply{}, err
	}
	if !bytes.HasPrefix(tree, []byte(gitVaultTreePrefix)) || len(tree) != len(gitVaultTreePrefix)+20 {
		return inkSyncReply{}, errors.New("版本中未找到有效的笔记库快照。")
	}
	v, err := g.readObject(hex.EncodeToString(tree[len(gitVaultTreePrefix):]), "blob", maxSyncSnapshot)
	if err != nil {
		return inkSyncReply{}, err
	}
	s := string(v)
	if err := validateSyncSnapshot(s); err != nil {
		return inkSyncReply{}, err
	}
	return inkSyncReply{Snapshot: s, Commit: commit}, nil
}

func (g localInkGit) list() (inkSyncReply, error) {
	id, err := g.head()
	if err != nil {
		return inkSyncReply{}, err
	}
	out := make([]inkSyncCommit, 0, 50)
	for id != "" && len(out) < cap(out) {
		p, err := g.readCommit(id)
		if err != nil {
			return inkSyncReply{}, err
		}
		out = append(out, p.meta)
		id = p.parent
	}
	return inkSyncReply{Commits: out}, nil
}

func runInkGit(appRoot string, q inkSyncRequest) (reply inkSyncReply, err error) {
	gitSyncMu.Lock()
	defer gitSyncMu.Unlock()
	g, err := openInkGit(appRoot)
	if err != nil {
		return reply, err
	}
	switch q.Action {
	case "git-save":
		reply, err = g.save(q.Snapshot, q.Message, time.Now())
	case "git-log":
		reply, err = g.list()
	case "git-read":
		reply, err = g.get(q.Commit)
	default:
		err = errors.New("不支持此版本管理操作。")
	}
	reply.Path = g.path
	return reply, err
}
