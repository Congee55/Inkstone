//go:build windows

package main

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"

	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
)

// Optional extension: a binding/engine failure must not prevent local notes.
// Bind on the capability-gated WebView, never on the raw host surface.
func registerAgent(app webview.WebView) func() {
	q := &agentJobs{}
	if home, err := os.UserCacheDir(); err == nil {
		q.keys = &aiKeyStore{dir: filepath.Join(home, "InkstoneNote"), protect: windowsAIKeyCodec(true), unprotect: windowsAIKeyCodec(false)}
	}
	// Register the entry point last. If another binding fails, no job can
	// be started without its poll/cancel channel.
	for _, b := range []struct {
		name string
		fn   any
	}{
		{"inkAgentCancel", q.cancel}, {"inkAgentReply", q.reply}, {"inkAgentPoll", q.poll}, {"inkAgentStart", q.start},
	} {
		if err := app.Bind(b.name, b.fn); err != nil {
			q.close()
			break
		}
	}
	// The chooser returns a path after an explicit local selection, never
	// its bytes. The normal run/check path still verifies the exact digest
	// before the executable may be launched. No model tool can call this.
	_ = bindDesktopModal(app, "inkAgentPickExecutable", nil, func(struct{}) (string, error) {
		paths, err := chooseAssetFiles(uintptr(app.Window()), "opencode")
		if err != nil || len(paths) == 0 {
			return "", err
		}
		if len(paths) != 1 || !strings.EqualFold(filepath.Ext(paths[0]), ".exe") {
			return "", errors.New("请选择下载并解压的 OpenCode .exe 文件")
		}
		return agentFind(paths[0])
	})
	return q.close
}

func agentStartProcess(cmd *exec.Cmd) (func(), error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return nil, errors.New("无法创建 Windows 独立作业")
	}
	release := func() { _ = windows.CloseHandle(job) }
	var limit windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	limit.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limit)), uint32(unsafe.Sizeof(limit))); err != nil {
		release()
		return nil, errors.New("无法设置进程退出保护")
	}
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	if cmd.Start() != nil {
		release()
		return nil, errors.New("无法静默启动 OpenCode，请检查系统安全策略")
	}
	h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(cmd.Process.Pid))
	if err == nil {
		err = windows.AssignProcessToJobObject(job, h)
		_ = windows.CloseHandle(h)
	}
	if err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		release()
		return nil, errors.New("无法隔离 OpenCode 子进程，已停止启动")
	}
	return release, nil
}
