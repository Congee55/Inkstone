package main

import (
	"strconv"
	"strings"
	"unicode/utf16"
)

const (
	phaseStart   = 0
	phaseWork    = 1
	phaseDone    = 2
	phaseError   = 3
	phaseNotice  = 4
	phaseRetry   = 5
	kindInstall  = 1
	kindUpgrade  = 2
	kindRepair   = 3
	kindRemove   = 4
	apply        = 1
	dismiss      = 2
	launch       = 3
	acknowledged = 4
)

// Exactly matches wizard.nsh. No pointers, no client-provided operation
// code for deletion, and no callback URLs or executable paths.
type frame struct {
	Phase, Kind, Step, Size uint32
	Path                    [256]uint16
	Version, Previous       [64]uint16
	Message                 [512]uint16
}

func units(s string) int { return len(utf16.Encode([]rune(s))) }
func versionOK(s string, count int) bool {
	parts := strings.Split(s, ".")
	if len(parts) != count {
		return false
	}
	valid := false
	for _, n := range parts {
		if n == "" || len(n) > 5 {
			return false
		}
		v, e := strconv.ParseUint(n, 10, 16)
		if e != nil {
			return false
		}
		valid = valid || v != 0
	}
	return valid
}
func finalPath(s string) string {
	// One optional trailing separator only, never append a guessed child.
	return strings.TrimSuffix(s, "\\")
}

type geometry struct {
	Width, Height, Header, Footer, Pad, Main, Input, View int
}

func measure(width, height int, remove, locked bool) geometry {
	head := min(190, max(86, height*34/100))
	foot := min(96, max(64, (height*17+50)/100))
	pad := min(34, max(14, width/20))
	input := width - pad*2
	if !remove && !locked {
		input -= 112
	}
	return geometry{width, height, head, foot, pad, width - 2*pad, input, max(1, height-head-foot)}
}
func executeAtFocus(key int, focus, primary, secondary uintptr, uninstall bool) bool {
	// Enter is never a global destructive binding. Explicit Alt+U or an
	// activation of the focused confirmation button remains available.
	if key != 13 {
		return false
	}
	return focus == primary || (!uninstall && focus != secondary)
}
