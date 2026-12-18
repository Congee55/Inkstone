package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// Everything is isolated, including the managed cache and PATH. Never launch
// the candidate, read an actual user credential or contact the release server.
func TestAgentQuietStatus(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "XDG_CACHE_HOME", "PATH"} {
		t.Setenv(name, root)
	}
	q := &agentJobs{}
	defer q.close()
	input := agentTestInput("agent")
	input.Action = "status"
	input.UseStored = true
	if err := input.prepare(); err != nil || input.Endpoint != "" || input.Key != "" || input.UseStored || input.Model != "" || input.Prompt != "" || len(input.Tools) != 0 {
		t.Fatal("status retained model data or tool grants", err)
	}
	probe := func(path string) agentPoll {
		t.Helper()
		ticket := q.start(agentRequest{Action: "status", Path: path})
		if ticket.Error != "" || ticket.ID == "" {
			t.Fatal("status ticket:", ticket.Error)
		}
		result := agentAwait(t, q, ticket.ID, nil)
		if result.State != "error" || result.Version != "" || result.Error == "" || result.Call != nil {
			t.Fatalf("unexpected result: %+v", result)
		}
		return result
	}
	if got := probe(""); got.ErrorCode != "not-installed" {
		t.Fatalf("missing binary: %+v", got)
	}
	if got := probe(filepath.Join(root, "bad.exe")); got.ErrorCode != "" {
		t.Fatal("bad custom path mistaken for a missing installation")
	}
	name := "opencode"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	path := filepath.Join(root, name)
	if err := os.WriteFile(path, []byte("invalid test binary"), 0700); err != nil {
		t.Fatal(err)
	}
	if got := probe(""); got.ErrorCode != "" || got.Path != path || !strings.Contains(got.Error, "SHA-256") {
		t.Fatalf("invalid binary was not distinguished: %+v", got)
	}
	if runtime.GOOS != "windows" {
		via := filepath.Join(root, "link")
		if err := os.Symlink(root, via); err != nil {
			t.Fatal(err)
		}
		if agentLocalFile(filepath.Join(via, name)) {
			t.Fatal("followed a linked path")
		}
	}
}

func TestAgentQuietStatusDoesNotTakeRunSlot(t *testing.T) {
	j := agentFixture(t, "ask")
	j.in.Action = "status"
	q := &agentJobs{jobs: map[string]*agentJob{"pinned-probe": j}}
	defer q.close()
	for _, action := range []string{"status", "install", "check"} {
		if ticket := q.start(agentRequest{Action: action}); ticket.Error == "" {
			t.Fatal("accepted simultaneous maintenance", action)
		}
	}
	input := agentTestInput("ask")
	input.Path = filepath.Join(t.TempDir(), "missing.exe")
	ticket := q.start(input)
	if ticket.ID == "" || ticket.Error != "" {
		t.Fatal("background inspection blocked the user", ticket.Error)
	}
	if got := agentAwait(t, q, ticket.ID, nil); got.State != "error" || got.ErrorCode != "" {
		t.Fatal("unexpected task result")
	}
	if got := q.poll("pinned-probe"); got.State != "running" {
		t.Fatal("coexisting task cancelled inspection")
	}
}
