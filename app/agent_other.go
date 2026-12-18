//go:build !windows

package main

import (
	"errors"
	"os/exec"
)

// Linux integration tests use the same genuine signed-off release and APIs.
// The Windows product adds a kill-on-close Job Object in agent_windows.go.
func agentStartProcess(cmd *exec.Cmd) (func(), error) {
	if cmd.Start() != nil {
		return nil, errors.New("无法启动已校验的 OpenCode")
	}
	return func() { _ = cmd.Process.Kill() }, nil
}
