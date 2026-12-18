package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf16"
)

// These choices belong to the current Windows account, not to a notebook.
// Imported notes, sync and model tools must never change Windows startup.
type desktopPreferences struct {
	Version uint8  `json:"version"`
	Silent  string `json:"silent"`
	Close   string `json:"close"`
}

const desktopPreferencesVersion = 1

func (p desktopPreferences) valid() bool {
	return p.Version <= desktopPreferencesVersion && (p.Silent == "off" || p.Silent == "login" || p.Silent == "always") &&
		(p.Close == "exit" || p.Close == "tray" || p.Close == "ask")
}

const desktopLoginArg = "--inkstone-login"

func desktopLoginLaunch(args []string) bool {
	return len(args) == 1 && args[0] == desktopLoginArg
}

func (p desktopPreferences) startsInTray(login bool) bool {
	return p.Silent == "always" || p.Silent == "login" && login
}

// The renderer can only enable or disable this one entry. Paths and command
// arguments are never accepted from a renderer, notes or an AI tool.
type desktopLoginEntry interface {
	read() (string, error)
	replace(previous, next string) error
}

func desktopLoginCommand(exe string) (string, error) {
	if len(exe) < 8 || !((exe[0] >= 'A' && exe[0] <= 'Z') || (exe[0] >= 'a' && exe[0] <= 'z')) ||
		exe[1:3] != `:\` || strings.ContainsAny(exe[3:], "\x00\r\n\":/") ||
		!strings.HasSuffix(strings.ToLower(exe), ".exe") {
		return "", errors.New("请将砚记放在本机磁盘再启用开机启动")
	}
	cmd := `"` + exe + `" ` + desktopLoginArg
	if len(utf16.Encode([]rune(cmd))) > 260 {
		return "", errors.New("程序路径过长，请移到较短的目录再启用开机启动")
	}
	return cmd, nil
}

type desktopStatus struct {
	desktopPreferences
	AutoStart     bool   `json:"autoStart"`
	Moved         bool   `json:"moved"`
	StartupError  string `json:"startupError,omitempty"`
	Tip           string `json:"tip,omitempty"`
	TrayAvailable bool   `json:"trayAvailable"`
}

type desktopSettings struct {
	path, exe     string
	login         desktopLoginEntry
	prefs         desktopPreferences
	tip           string
	trayAvailable bool
}

func openDesktopSettings(root, exe string, login desktopLoginEntry) *desktopSettings {
	s := &desktopSettings{
		path: filepath.Join(root, "desktop-preferences.json"),
		exe:  exe, login: login,
		prefs: desktopPreferences{Version: desktopPreferencesVersion, Silent: "off", Close: "tray"},
	}
	p, err := s.readPrefs()
	if err == nil {
		s.prefs = p
	} else if !os.IsNotExist(err) {
		s.tip = "无法读取上次的启动与关闭偏好，暂用默认值。重新选择可再次保存。"
	}
	return s
}

func (s *desktopSettings) readPrefs() (desktopPreferences, error) {
	var p desktopPreferences
	b, err := readChecked(s.path, 4096)
	if err != nil {
		return p, err
	}
	if json.Unmarshal(b, &p) != nil || !p.valid() {
		return p, errors.New("启动与关闭偏好无效")
	}
	// The upgraded app defaults to hiding directly, including for existing
	// installations. Keep the startup setting; the user can opt back into
	// asking or directly exiting. Never rewrite the old file just on read.
	if p.Version == 0 {
		p.Version, p.Close = desktopPreferencesVersion, "tray"
	}
	return p, nil
}

// An old location from a moved portable copy is reported but never silently
// repointed. A different command using our registry value name is left alone.
func (s *desktopSettings) loginState() (current, want string, err error) {
	current, err = s.login.read()
	if err != nil {
		return "", "", errors.New("无法读取 Windows 启动项，请检查系统权限")
	}
	if current != "" {
		path := strings.TrimSuffix(strings.TrimPrefix(current, `"`), `" `+desktopLoginArg)
		canonical, e := desktopLoginCommand(path)
		if e != nil || canonical != current {
			return "", "", errors.New("同名启动项不属于砚记，未改动该项")
		}
	}
	want, err = desktopLoginCommand(s.exe)
	return
}

func (s *desktopSettings) state() desktopStatus {
	result := desktopStatus{desktopPreferences: s.prefs, Tip: s.tip, TrayAvailable: s.trayAvailable}
	actual, want, err := s.loginState()
	result.AutoStart = actual != ""
	if err != nil {
		result.StartupError = err.Error()
	}
	result.Moved = actual != "" && want != "" && !strings.EqualFold(actual, want)
	return result
}

func (s *desktopSettings) set(key, value string) (desktopStatus, error) {
	switch key {
	case "autoStart":
		if value != "on" && value != "off" {
			return desktopStatus{}, errors.New("无效的开机启动选项")
		}
		current, want, err := s.loginState()
		if err != nil && (value != "off" || current == "") {
			return desktopStatus{}, err
		}
		if value == "off" {
			want = ""
		}
		if current != want {
			if err := s.login.replace(current, want); err != nil {
				return desktopStatus{}, fmt.Errorf("无法保存 Windows 启动项：%w", err)
			}
		}
		check, err := s.login.read()
		if err != nil || check != want {
			return desktopStatus{}, errors.New("未能核实 Windows 启动项，请检查系统设置")
		}
	case "silent", "close":
		next := s.prefs
		if key == "silent" {
			next.Silent = value
		} else {
			next.Close = value
		}
		if !next.valid() {
			return desktopStatus{}, errors.New("无效的启动或关闭选项")
		}
		if !s.trayAvailable && (key == "silent" && value != "off" || key == "close" && value != "exit") {
			return desktopStatus{}, errors.New("系统托盘不可用，未更改该选项")
		}
		b, err := json.Marshal(next)
		if err != nil {
			return desktopStatus{}, err
		}
		if err := saveAtomic(s.path, b); err != nil {
			return desktopStatus{}, errors.New("无法保存本机启动与关闭偏好")
		}
		check, err := s.readPrefs()
		if err != nil || check != next {
			return desktopStatus{}, errors.New("未能核实本机启动与关闭偏好")
		}
		s.prefs, s.tip = check, ""
	default:
		return desktopStatus{}, errors.New("不支持的桌面选项")
	}
	return s.state(), nil
}

// Every real exit waits for the renderer's durable write queue. A late reply
// after a cancelled or timed-out attempt cannot close a later editing session.
type desktopExitGate struct {
	sequence uint32
	pending  bool
}

func (g *desktopExitGate) begin() uint32 {
	if g.pending {
		return 0
	}
	g.sequence++
	if g.sequence == 0 {
		g.sequence++
	}
	g.pending = true
	return g.sequence
}

func (g *desktopExitGate) finish(id uint32) bool {
	if !g.pending || id != g.sequence {
		return false
	}
	g.pending = false
	return true
}

type desktopPromptKind string

const (
	desktopPromptAsk         desktopPromptKind = "ask"
	desktopPromptUnavailable desktopPromptKind = "unavailable"
	desktopPromptUnsaved     desktopPromptKind = "unsaved"
)

// A renderer answer can only resolve an outstanding prompt ID. A forced exit
// is only accepted from the save-error prompt, never from the normal X path.
type desktopClosePrompt struct {
	gate      desktopExitGate
	kind      desktopPromptKind
	presented bool
}

func (p *desktopClosePrompt) begin(kind desktopPromptKind) uint32 {
	id := p.gate.begin()
	if id != 0 {
		p.kind, p.presented = kind, false
	}
	return id
}

func (p *desktopClosePrompt) show(id uint32) bool {
	if !p.gate.pending || id != p.gate.sequence || p.presented {
		return false
	}
	p.presented = true
	return true
}

func (p *desktopClosePrompt) resolve(id uint32, choice string) bool {
	if choice == "cancel" {
		return p.gate.finish(id)
	}
	if !p.presented {
		return false
	}
	if choice == "tray" && p.kind == desktopPromptAsk ||
		choice == "exit" && (p.kind == desktopPromptAsk || p.kind == desktopPromptUnavailable) ||
		choice == "force" && p.kind == desktopPromptUnsaved {
		return p.gate.finish(id)
	}
	return false
}

func (p *desktopClosePrompt) expire() (desktopPromptKind, uint32, bool) {
	id := p.gate.sequence
	return p.kind, id, !p.presented && p.gate.finish(id)
}

// A strict CSS hex color becomes the Win32 COLORREF (00BBGGRR).
func desktopColor(css string) (uint32, bool) {
	if len(css) != 4 && len(css) != 7 || css[0] != '#' {
		return 0, false
	}
	digits := css[1:]
	for _, c := range digits {
		if !('0' <= c && c <= '9' || 'a' <= c && c <= 'f' || 'A' <= c && c <= 'F') {
			return 0, false
		}
	}
	n, err := strconv.ParseUint(digits, 16, 24)
	if err != nil {
		return 0, false
	}
	t := uint32(n)
	if len(css) == 4 {
		t = ((t>>8)&15)*0x110000 + ((t>>4)&15)*0x1100 + (t&15)*0x11
	}
	return (t&255)<<16 | t&0xff00 | t>>16, true
}
