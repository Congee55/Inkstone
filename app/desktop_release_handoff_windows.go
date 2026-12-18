//go:build windows

package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows"
	feed "inkstone/shell/updatefeed"
)

const finishUpdateArg = "--inkstone-finish-verified-update"
const helperBasename = "InkstoneUpdateHelper.exe"

type updateTransfer struct {
	Parent uint32
	File   releaseFile
}

func updateProfile() (string, error) {
	base, e := os.UserCacheDir()
	return filepath.Join(base, "InkstoneNote"), e
}

func updateStage(root, path string) bool {
	parent := filepath.Dir(path)
	return filepath.IsAbs(path) && strings.EqualFold(filepath.Dir(parent), filepath.Join(root, "Updates")) &&
		strings.HasPrefix(filepath.Base(parent), "release-") && guardDir(parent) == nil
}

// This helper is a copy of the already-running local program, not code
// received from a publisher or executable arguments from the renderer. It
// must acknowledge preparation before the old window closes and must wait
// for the old process image to be released before running the installer.
func armVerifiedUpdate(f releaseFile) error {
	fail := errors.New("无法确认更新助手启动。")
	root, e := updateProfile()
	if e != nil || !updateStage(root, f.Setup) || len(f.Manifest) == 0 || len(f.Manifest) > feed.MaxManifest {
		return fail
	}
	exe, e := os.Executable()
	if e != nil || desktopUpdateEditionAt(exe) != "installed" {
		return fail
	}
	raw, e := readChecked(exe, feed.MaxSize)
	if e != nil {
		return fail
	}
	helper := filepath.Join(filepath.Dir(f.Setup), helperBasename)
	out, e := os.OpenFile(helper, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if e != nil {
		return fail
	}
	if _, e = out.Write(raw); errors.Join(e, out.Sync(), out.Close()) != nil {
		os.Remove(helper)
		return fail
	}
	cmd := exec.Command(helper, finishUpdateArg)
	cmd.Dir = filepath.Dir(helper)
	// No UNC/renderer command line. Only a small private handshake over
	// inherited anonymous stdio, and the child validates the signed package.
	in, e := cmd.StdinPipe()
	if e != nil {
		os.Remove(helper)
		return fail
	}
	defer in.Close()
	stdout, e := cmd.StdoutPipe()
	if e != nil {
		os.Remove(helper)
		return fail
	}
	if e = cmd.Start(); e != nil {
		os.Remove(helper)
		return fail
	}
	abort := func() error {
		in.Close()
		cmd.Process.Kill()
		cmd.Wait()
		if guardFile(helper, false) == nil {
			os.Remove(helper)
		}
		return fail
	}
	ack := make(chan bool, 1)
	go func() {
		if json.NewEncoder(in).Encode(updateTransfer{windows.GetCurrentProcessId(), f}) != nil {
			ack <- false
			return
		}
		b := make([]byte, 1)
		_, e := io.ReadFull(stdout, b)
		ack <- e == nil && b[0] == 1
	}()
	select {
	case ready := <-ack:
		if !ready {
			return abort()
		}
	case <-time.After(4 * time.Second):
		return abort()
	}
	// Save has been durably acknowledged. No future unrelated exit can
	// authorize this child; it receives an explicit one-shot commit byte.
	if _, e = in.Write([]byte{2}); e != nil {
		return abort()
	}
	in.Close()
	go cmd.Wait()
	return nil
}

func finishVerifiedUpdate() {
	// Only the isolated, purpose-built copy may enter this path.
	if windows.SetDefaultDllDirectories(windows.LOAD_LIBRARY_SEARCH_SYSTEM32) != nil {
		return
	}
	root, e := updateProfile()
	helper, e2 := os.Executable()
	if e != nil || e2 != nil || !updateStage(root, helper) || filepath.Base(helper) != helperBasename {
		return
	}
	r := bufio.NewReaderSize(os.Stdin, feed.MaxManifest*2+4096)
	raw, e := r.ReadSlice('\n')
	var q updateTransfer
	if e != nil || json.Unmarshal(raw, &q) != nil || q.Parent == 0 || q.Parent == windows.GetCurrentProcessId() {
		return
	}
	f := q.File
	if !updateStage(root, f.Setup) || !strings.EqualFold(filepath.Dir(f.Setup), filepath.Dir(helper)) || !strings.EqualFold(filepath.Dir(f.ZIP), filepath.Dir(helper)) {
		return
	}
	parent, e := windows.OpenProcess(windows.SYNCHRONIZE|windows.PROCESS_QUERY_LIMITED_INFORMATION, false, q.Parent)
	if e != nil {
		return
	}
	defer windows.CloseHandle(parent)
	var path [32768]uint16
	size := uint32(len(path))
	if windows.QueryFullProcessImageName(parent, 0, &path[0], &size) != nil {
		return
	}
	origin := windows.UTF16ToString(path[:size])
	if desktopUpdateEditionAt(origin) != "installed" {
		return
	}
	s := releaseService{officialOnly: true, root: root, open: windowsAIKeyCodec(false)}
	p, e := s.read()
	if e != nil || p.Source.URL == "" {
		return
	}
	verified, e := feed.Verify([]byte(f.Manifest), p.Source, time.Now())
	if e != nil || f.Version != verified.Version || f.Expires != verified.Expires || (p.Highest.Version != verified.Version || p.Highest.Setup != verified.Setup || p.Highest.Portable != verified.Portable || p.Highest.Prerelease != verified.Prerelease || p.Highest.Issued > verified.Issued) || verified.Prerelease && !p.Preview && p.GitHub {
		return
	}
	zip, setup, asset := verified.Package(true)
	if f.SHA != asset.ProgramSHA || filepath.Base(f.Setup) != setup || filepath.Base(f.ZIP) != zip {
		return
	}
	current, valid := feed.Number(appVersion)
	next, ok := feed.Number(f.Version)
	if !valid || !ok || next <= current || guardFile(f.Setup, false) != nil || guardFile(f.ZIP, false) != nil {
		return
	}
	if _, e = os.Stdout.Write([]byte{1}); e != nil {
		return
	}
	commit, e := r.ReadByte()
	if e != nil || commit != 2 {
		return
	}
	// No time-based attempt while the old executable is still mapped.
	state, e := windows.WaitForSingleObject(parent, 30*1000)
	if e != nil || state != windows.WAIT_OBJECT_0 {
		display("旧版未正常退出，已停止安装。请保存后在砚记中重试。")
		return
	}
	handoff := releaseHandoff{approved: f}
	e = handoff.runApproved(func(p releaseFile) (func() error, error) { return startQuietSetup(p, origin) },
		func(v string) error { return restartInstalledUpdate(origin, v) })
	if e == nil {
		return
	}
	// Reopen only a completely validated old installation, and never while
	// setup may still be writing. Otherwise leave a clear Start-menu fallback.
	if !desktopSetupActive() && restartInstalledUpdate(origin, appVersion) == nil {
		display("没有确认更新成功。已重新打开原版本。\n\n" + e.Error())
	} else {
		display(e.Error() + "\n\n确认安装程序退出后，可从开始菜单打开砚记，或在 GitHub 发布页手动重试。")
	}
}
