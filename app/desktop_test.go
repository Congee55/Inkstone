package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Never modify any real startup entry, even when these tests run on Windows.
type desktopLoginFixture struct {
	value                            string
	writes                           int
	failRead, failWrite, ignoreWrite bool
}

func (f *desktopLoginFixture) read() (string, error) {
	if f.failRead {
		return "", errors.New("read denied")
	}
	return f.value, nil
}

func (f *desktopLoginFixture) replace(prev, next string) error {
	if f.failWrite || prev != f.value {
		return errors.New("write denied")
	}
	f.writes++
	if !f.ignoreWrite {
		f.value = next
	}
	return nil
}

const desktopTestPath = `C:\测试 目录\砚记.exe`
const desktopTestCommand = `"C:\测试 目录\砚记.exe" --inkstone-login`

func TestDesktopLoginCommandAndLaunch(t *testing.T) {
	cmd, err := desktopLoginCommand(desktopTestPath)
	if err != nil || cmd != desktopTestCommand {
		t.Fatalf("wrong command %q: %v", cmd, err)
	}
	for _, path := range []string{"", "abc.exe", `\\server\share\Inkstone.exe`, `C:\app.cmd`, `C:\path" --x ".exe`, `C:\bad:exe.exe`, `C:\` + strings.Repeat("📘", 124) + ".exe"} {
		if _, err := desktopLoginCommand(path); err == nil {
			t.Errorf("unsafe login path accepted %q", path)
		}
	}
	if !desktopLoginLaunch([]string{desktopLoginArg}) || desktopLoginLaunch(nil) ||
		desktopLoginLaunch([]string{"--other", desktopLoginArg}) {
		t.Error("unexpected login flag recognition")
	}
	for _, tc := range []struct {
		silent        string
		manual, login bool
	}{
		{"off", false, false}, {"login", false, true}, {"always", true, true}, {"invalid", false, false},
	} {
		p := desktopPreferences{Silent: tc.silent, Close: "exit"}
		if p.startsInTray(false) != tc.manual || p.startsInTray(true) != tc.login {
			t.Errorf("bad startup decision %s", tc.silent)
		}
	}
}

func TestDesktopLocalOnlyPreferences(t *testing.T) {
	root := t.TempDir()
	login := &desktopLoginFixture{}
	s := openDesktopSettings(root, desktopTestPath, login)
	if st := s.state(); st.AutoStart || st.Silent != "off" || st.Close != "tray" || st.Tip != "" {
		t.Fatalf("bad defaults %+v", st)
	}
	for _, kv := range [][2]string{{"close", "tray"}, {"silent", "always"}} {
		if _, err := s.set(kv[0], kv[1]); err == nil {
			t.Fatalf("accepted tray option without a host %v", kv)
		}
	}
	s.trayAvailable = true
	for _, kv := range [][2]string{{"silent", "login"}, {"close", "ask"}, {"silent", "always"}, {"close", "tray"}} {
		if _, err := s.set(kv[0], kv[1]); err != nil {
			t.Fatal(err)
		}
	}
	s = openDesktopSettings(root, desktopTestPath, login)
	st := s.state()
	if st.Silent != "always" || st.Close != "tray" || st.AutoStart || login.writes != 0 {
		t.Fatalf("restart: %+v", st)
	}
	raw, _ := json.Marshal(st)
	if !strings.Contains(string(raw), `"silent":"always"`) || strings.Contains(string(raw), "exe") {
		t.Fatalf("bridge status %s", raw)
	}
	saved, err := os.ReadFile(filepath.Join(root, "desktop-preferences.json"))
	if err != nil || strings.Contains(string(saved), "autoStart") || strings.Contains(string(saved), "exe") {
		t.Fatalf("unexpected local prefs %q, %v", saved, err)
	}
	for _, kv := range [][2]string{{"silent", "bad"}, {"close", "bad"}, {"autoStart", "run"}, {"autoStart", desktopTestCommand}, {"command", "on"}} {
		if _, err := s.set(kv[0], kv[1]); err == nil {
			t.Errorf("accepted unsupported option %v", kv)
		}
	}
	now, _ := os.ReadFile(s.path)
	if string(now) != string(saved) || login.writes != 0 {
		t.Error("rejected change wrote data")
	}
}

func TestDesktopLoginRegistrationReadbackAndRelocation(t *testing.T) {
	root := t.TempDir()
	login := &desktopLoginFixture{}
	s := openDesktopSettings(root, desktopTestPath, login)
	if state, e := s.set("autoStart", "on"); e != nil || !state.AutoStart || login.value != desktopTestCommand {
		t.Fatalf("on: %+v %v", state, e)
	}
	if _, e := s.set("autoStart", "on"); e != nil || login.writes != 1 {
		t.Fatal("repeated request wrote again")
	}
	s = openDesktopSettings(root, `D:\新位置\新版.exe`, login)
	if st := s.state(); !st.Moved || !st.AutoStart || login.writes != 1 {
		t.Fatalf("moved: %+v", st)
	}
	if st, e := s.set("autoStart", "on"); e != nil || st.Moved || login.value != `"D:\新位置\新版.exe" --inkstone-login` {
		t.Fatal("repair failed", st, e)
	}
	if st, e := s.set("autoStart", "off"); e != nil || st.AutoStart || login.value != "" {
		t.Fatal("disable failed", st, e)
	}
	login.ignoreWrite = true
	if _, e := s.set("autoStart", "on"); e == nil {
		t.Fatal("ignored write reported success")
	}
	login.ignoreWrite = false
	login.failWrite = true
	if _, e := s.set("autoStart", "on"); e == nil || s.state().AutoStart {
		t.Fatal("denied write reported success")
	}
	login.failWrite = false
	login.failRead = true
	if s.state().StartupError == "" {
		t.Fatal("missing registry error")
	}
	if _, e := s.set("autoStart", "on"); e == nil {
		t.Fatal("blind write")
	}
	s.trayAvailable = true
	if st, e := s.set("close", "tray"); e != nil || st.Close != "tray" {
		t.Fatal("unrelated setting blocked", st, e)
	}
}

func TestDesktopUnknownRegistrationAndDamagedPrefs(t *testing.T) {
	root := t.TempDir()
	broken := []byte(`{"silent":"always","close":"invalid"}`)
	if err := os.WriteFile(filepath.Join(root, "desktop-preferences.json"), broken, 0600); err != nil {
		t.Fatal(err)
	}
	login := &desktopLoginFixture{value: `"C:\Other.exe" --other`}
	s := openDesktopSettings(root, desktopTestPath, login)
	if st := s.state(); st.Tip == "" || st.StartupError == "" || st.Silent != "off" || st.Close != "tray" {
		t.Fatalf("unsafe defaults: %+v", st)
	}
	for _, v := range []string{"on", "off"} {
		if _, err := s.set("autoStart", v); err == nil || login.writes != 0 {
			t.Fatal("changed unrelated entry")
		}
	}
	before, _ := os.ReadFile(s.path)
	if string(before) != string(broken) {
		t.Fatal("startup overwrote damaged file")
	}
	if st, e := s.set("close", "exit"); e != nil || st.Tip != "" {
		t.Fatal("explicit preference repair failed", st, e)
	}
	s.path = filepath.Join(root, "missing", "desktop-preferences.json")
	s.trayAvailable = true
	if _, err := s.set("close", "tray"); err == nil || s.prefs.Close != "exit" {
		t.Fatal("failed persistence modified active setting")
	}
}

func TestDesktopExitGate(t *testing.T) {
	var gate desktopExitGate
	if gate.finish(0) {
		t.Fatal("unsolicited exit accepted")
	}
	a := gate.begin()
	if a == 0 || gate.begin() != 0 || gate.finish(a+1) || !gate.finish(a) {
		t.Fatal("invalid exit handshake")
	}
	b := gate.begin()
	if a == b || gate.finish(a) || !gate.pending || !gate.finish(b) || gate.finish(b) {
		t.Fatal("stale or repeated response accepted")
	}
}

func TestDesktopMigrateLegacyCloseAndRespectNewSelection(t *testing.T) {
	for _, legacy := range []string{"tray", "exit", "ask"} {
		t.Run(legacy, func(t *testing.T) {
			root := t.TempDir()
			path := filepath.Join(root, "desktop-preferences.json")
			original := []byte(`{"silent":"login","close":"` + legacy + `"}`)
			if err := os.WriteFile(path, original, 0600); err != nil {
				t.Fatal(err)
			}
			login := &desktopLoginFixture{}
			s := openDesktopSettings(root, desktopTestPath, login)
			if s.prefs.Close != "tray" || s.prefs.Silent != "login" || s.prefs.Version != desktopPreferencesVersion {
				t.Fatal("legacy close did not adopt the new default", s.prefs)
			}
			if raw, err := os.ReadFile(path); err != nil || string(raw) != string(original) {
				t.Fatal("reading preference wrote the original file", string(raw), err)
			}
			s.trayAvailable = true
			for _, explicit := range []string{"ask", "exit"} {
				if _, err := s.set("close", explicit); err != nil {
					t.Fatal(err)
				}
				if next := openDesktopSettings(root, desktopTestPath, login); next.prefs.Close != explicit ||
					next.prefs.Silent != "login" || next.prefs.Version != desktopPreferencesVersion {
					t.Fatal("reopened app changed an explicit preference", next.prefs)
				}
			}
		})
	}
}

func TestDesktopClosePromptRejectsStaleAndUnsafeAnswers(t *testing.T) {
	var p desktopClosePrompt
	if p.show(0) || p.resolve(0, "force") {
		t.Fatal("unsolicited acknowledgement")
	}
	ask := p.begin(desktopPromptAsk)
	if ask == 0 || p.begin(desktopPromptUnsaved) != 0 || p.resolve(ask, "exit") || !p.show(ask) ||
		p.show(ask) || p.resolve(ask, "force") {
		t.Fatal("normal X prompt accepted a risky or unshown action")
	}
	if _, _, expired := p.expire(); expired {
		t.Fatal("an acknowledged prompt must keep waiting for input")
	}
	if !p.resolve(ask, "tray") || p.resolve(ask, "exit") {
		t.Fatal("should accept only one applicable choice")
	}

	unsaved := p.begin(desktopPromptUnsaved)
	if p.resolve(ask, "cancel") || p.resolve(unsaved, "force") || !p.show(unsaved) ||
		p.resolve(unsaved, "tray") || p.resolve(unsaved, "exit") || !p.resolve(unsaved, "force") {
		t.Fatal("unsaved warning did not isolate its own confirmation")
	}
	noTray := p.begin(desktopPromptUnavailable)
	if !p.show(noTray) || p.resolve(noTray, "tray") || !p.resolve(noTray, "exit") {
		t.Fatal("tray unavailable: offer exit but do not hide")
	}
	missing := p.begin(desktopPromptAsk)
	if kind, id, expired := p.expire(); !expired || kind != desktopPromptAsk || id != missing ||
		p.show(missing) || p.resolve(missing, "exit") {
		t.Fatal("late answer after timeout accepted")
	}
}

func TestDesktopCaptionUsesWin32ColorOrder(t *testing.T) {
	for _, tc := range []struct {
		hex  string
		want uint32
	}{
		{"#F00", 0x0000ff}, {"#17171d", 0x1d1717}, {"#f1f0f6", 0xf6f0f1}, {"#0a1b2c", 0x2c1b0a}, {"#abc", 0xccbbaa},
	} {
		if color, ok := desktopColor(tc.hex); !ok || color != tc.want {
			t.Fatalf("for %s: got %06x, %t; want %06x", tc.hex, color, ok, tc.want)
		}
	}
	for _, css := range []string{"", "#0ff0", "#ffffff00", " red", "#+12", "rgb(1, 2, 3)", "abcdefg", "#123x56"} {
		if _, ok := desktopColor(css); ok {
			t.Errorf("invalid caption color accepted: %q", css)
		}
	}
}
