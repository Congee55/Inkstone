package main

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var deltaTreeKey = regexp.MustCompile(`^(manifest\.json|note-[a-f0-9]{64}\.json|asset-[a-f0-9]{64}\.[a-z0-9]{2,6}|view-[a-z0-9_-]{1,80}\.md|\.gitignore)$`)

const deltaIgnore = "# 这是只读差异副本；提交层另有独立包含清单。\n.inkstone/\n.inkstone-*\n*.bin.tmp\n*.db*\n*.log\n*.key\n*.token\nsync-*-v1.bin\nhistory/\ncache/\ncredentials/\n"

type deltaGit struct {
	repo      localInkGit
	files     map[string]string
	head, msg string
}

func openDeltaGit(dir, vault, message, commit string) (*deltaGit, error) {
	if !cleanNoteID(vault) {
		return nil, errDeltaInvalid
	}
	// Never add v2 commits to the old versions.git history or another vault.
	root := filepath.Join(dir, "git-v2-"+vault)
	if e := checkedPath(root); e != nil {
		return nil, e
	}
	repo, e := openInkGit(root)
	if e != nil {
		return nil, e
	}
	if e = guardDir(repo.path); e != nil {
		return nil, e
	}
	head, e := repo.head()
	if e != nil {
		return nil, e
	}
	g := &deltaGit{repo: repo, head: head, msg: message, files: map[string]string{}}
	if commit != "" {
		if !gitObjectID.MatchString(commit) {
			return nil, errDeltaInvalid
		}
		entries, e := repo.list()
		if e != nil {
			return nil, e
		}
		found := false
		for _, v := range entries.Commits {
			if v.ID == commit {
				found = true
				break
			}
		}
		if !found {
			return nil, errors.New("请选择当前库最近的本机 Git 版本。")
		}
		g.head = commit
	}
	if g.head == "" {
		return g, nil
	}
	c, e := repo.readCommit(g.head)
	if e != nil {
		return nil, e
	}
	body, e := repo.readObject(c.tree, "tree", 32<<20)
	if e != nil {
		return nil, e
	}
	prev := ""
	for len(body) > 0 {
		pos := bytes.IndexByte(body, 0)
		if pos < 8 || len(body) < pos+21 || string(body[:7]) != "100644 " {
			return nil, errDeltaInvalid
		}
		name := string(body[7:pos])
		if !deltaTreeKey.MatchString(name) || name <= prev {
			return nil, errDeltaInvalid
		}
		g.files[name] = hex.EncodeToString(body[pos+1 : pos+21])
		prev = name
		body = body[pos+21:]
	}
	if g.files[deltaName] == "" {
		return nil, errDeltaInvalid
	}
	return g, nil
}
func (g *deltaGit) get(name string, limit int64) ([]byte, string, bool, error) {
	if !deltaTreeKey.MatchString(name) {
		return nil, "", false, errDeltaInvalid
	}
	id := g.files[name]
	if id == "" {
		return nil, "", true, nil
	}
	b, e := g.repo.readObject(id, "blob", limit)
	return b, g.head, false, e
}

// Git stores loose local objects; the mere presence of a tree entry does not
// guarantee that its blob still exists or still hashes to the recorded ID.
// Verify the recovered head before either reusing it or appending a commit.
func (g *deltaGit) verifyReferences(ctx context.Context, m deltaManifest) error {
	bad := errors.New("本机 Git 版本中的对象缺失或校验失败。未改写分支，请从备份恢复版本库。")
	checked := map[string]bool{}
	verify := func(name, want string, limit int64) error {
		if e := ctx.Err(); e != nil {
			return e
		}
		if checked[name] {
			return nil
		}
		b, _, missing, e := g.get(name, limit)
		if e != nil || missing || want != "" && syncSHA256(b) != want {
			return bad
		}
		checked[name] = true
		return nil
	}
	if e := verify(".gitignore", "", 1<<20); e != nil {
		return e
	}
	for id, n := range m.Notes {
		if e := verify(deltaMD(id), "", 6*deltaNoteLimit+1024); e != nil {
			return e
		}
		if n.Deleted {
			continue
		}
		if e := verify(deltaFile(n.Hash), n.Hash, deltaNoteLimit); e != nil {
			return e
		}
		for _, a := range n.Assets {
			if e := verify(deltaAsset(a), a[:64], maxAssetSize); e != nil {
				return e
			}
		}
	}
	return nil
}
func (g *deltaGit) put(name string, raw []byte) (bool, error) {
	if !deltaTreeKey.MatchString(name) {
		return false, errDeltaInvalid
	}
	id, e := g.repo.writeObject("blob", raw)
	if e != nil {
		return false, e
	}
	check, e := g.repo.readObject(id, "blob", int64(len(raw)))
	if e != nil || !bytes.Equal(check, raw) {
		return false, errDeltaInvalid
	}
	old := g.files[name]
	g.files[name] = id
	return old != id, nil
}
func (g *deltaGit) publish(b []byte, version string) (string, error) {
	if version != g.head {
		return "", errDeltaConflict
	}
	m, e := decodeDelta(b)
	if e != nil {
		return "", e
	}
	if _, e = g.put(".gitignore", []byte(deltaIgnore)); e != nil {
		return "", e
	}
	if _, e = g.put(deltaName, b); e != nil {
		return "", e
	}
	// Only current references are carried into the new tree. Older objects stay
	// reachable through their historical commit, never through today's manifest.
	allowed := map[string]bool{".gitignore": true, deltaName: true}
	for id, x := range m.Notes {
		allowed[deltaMD(id)] = true
		if !x.Deleted {
			allowed[deltaFile(x.Hash)] = true
		}
		for _, a := range x.Assets {
			allowed[deltaAsset(a)] = true
		}
	}
	buf := bytes.Buffer{}
	for _, name := range deltaKeys(allowed) {
		oid, err := hex.DecodeString(g.files[name])
		if err != nil || len(oid) != 20 {
			return "", errDeltaInvalid
		}
		buf.WriteString("100644 " + name + "\x00")
		buf.Write(oid)
	}
	tree, e := g.repo.writeObject("tree", buf.Bytes())
	if e != nil {
		return "", e
	}
	if check, e := g.repo.readObject(tree, "tree", 32<<20); e != nil || !bytes.Equal(check, buf.Bytes()) {
		return "", errDeltaInvalid
	}
	ref := filepath.Join(g.repo.path, "refs", "heads", "main")
	f, e := os.OpenFile(ref+".lock", os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if e != nil {
		return "", errors.New("本机 Git 分支正由其他任务写入，请稍后重试。")
	}
	defer os.Remove(ref + ".lock")
	defer f.Close()
	head, e := g.repo.head()
	if e != nil || head != version {
		return "", errDeltaConflict
	}
	prefix := "tree " + tree + "\n"
	if head != "" {
		prefix += "parent " + head + "\n"
	}
	who := fmt.Sprintf("Inkstone Notes <inkstone@localhost> %d +0000", time.Now().Unix())
	msg := cleanInkGitMessage(g.msg)
	if strings.TrimSpace(g.msg) == "" {
		msg = "砚记 · 提交每篇笔记及所需附件"
	}
	oid, e := g.repo.writeObject("commit", []byte(prefix+"author "+who+"\ncommitter "+who+"\n\n"+msg+"\n"))
	if e != nil {
		return "", e
	}
	if next, e := g.repo.readCommit(oid); e != nil || next.parent != head || next.tree != tree {
		return "", errDeltaInvalid
	}
	if _, e = f.WriteString(oid + "\n"); e == nil {
		e = f.Sync()
	}
	if closeErr := f.Close(); e == nil {
		e = closeErr
	}
	if e == nil {
		e = os.Rename(ref+".lock", ref)
	}
	if e != nil {
		return "", e
	}
	if check, e := g.repo.head(); e != nil || check != oid {
		return "", errors.New("本机 Git 新引用未通过回读，请刷新版本列表。")
	}
	g.head = oid
	return oid, nil
}
