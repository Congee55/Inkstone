// Package main validates an install location. The helper never changes the
// registry or filesystem and never reads note content.
package main

import (
	"errors"
	"io/fs"
	"strings"
	"unicode"
	"unicode/utf16"
)

const (
	ok             = 0
	badLocal       = 18001
	notFixed       = 18002
	badDestination = 18003
	reparse        = 18006
	wrongType      = 18007
	pathIO         = 18008
	pendingStage   = 18010
	badSyntax      = 18011
	protectedPath  = 18012
	vaultPath      = 18013
	nonempty       = 18014
	receiptMissing = 18015
	aliasPath      = 18016
	vaultUnknown   = 18017
	profileUnknown = 18018
)

const (
	attrDir     = 0x10
	attrReparse = 0x400
	receiptName = ".inkstone-program"
	receipt     = "InkstoneNote.Setup.9cfb8816\r\n"
)

var payload = []string{"Inkstone.exe", "index.html", "使用说明.txt", "THIRD-PARTY-NOTICES.txt", "Uninstall.exe"}
var vaultIndicators = []string{".inkstone-vault", ".inkstone-vault-id", ".inkstone-state.json"}

type mode string

const (
	first  mode = "first"
	owned  mode = "owned"
	legacy mode = "legacy-fixed"
	remove mode = "uninstall"
)

type filesystem interface {
	attrs(path string) (uint32, error)
	longName(path string) (string, error)
	volume(drive string) string
	empty(path string) (bool, error)
	receiptMatches(path string) (bool, error)
}

type context struct {
	local             string
	profile           string
	profilesRoot      string
	protected         []string // system/roaming app data/other profile roots
	exact             []string // infrastructure/data roots, not ordinary named children
	vaults            []string // configured vaults, if readable
	vaultUncertain    bool
	profilesUncertain bool
}

func defaultDir(c context) string  { return c.local + "\\Programs\\Inkstone" }
func programRoot(c context) string { return c.local + "\\Programs" }
func stateHome(c context) string   { return c.local + "\\InkstoneNote" }

func same(a, b string) bool {
	return strings.EqualFold(strings.TrimRight(a, "\\"), strings.TrimRight(b, "\\"))
}

func belowOrEqual(path, root string) bool {
	if root == "" {
		return false
	}
	a := strings.Split(strings.TrimRight(path, "\\"), "\\")
	b := strings.Split(strings.TrimRight(root, "\\"), "\\")
	if len(a) < len(b) {
		return false
	}
	for i, p := range b {
		if !strings.EqualFold(p, a[i]) {
			return false
		}
	}
	return true
}

func overlaps(a, b string) bool {
	return belowOrEqual(a, b) || belowOrEqual(b, a)
}

// Accept exactly a plain Win32 spelling: absolute C:\... with no relative
// segments, ADS, UNC or \\?\ namespace and no DOS devices. 200 UTF-16 units
// leaves space for the complete staging and rollback filenames.
func filePathOK(path string, max int) bool {
	if len(path) < 4 || len(utf16.Encode([]rune(path))) > max ||
		path[1:3] != ":\\" || !((path[0] >= 'a' && path[0] <= 'z') || (path[0] >= 'A' && path[0] <= 'Z')) {
		return false
	}
	for _, part := range strings.Split(path[3:], "\\") {
		if part == "" || strings.HasSuffix(part, ".") || strings.HasSuffix(part, " ") {
			return false
		}
		for _, r := range part {
			if unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) || strings.ContainsRune("<>:\"|?*/", r) {
				return false
			}
		}
		stem, _, _ := strings.Cut(part, ".")
		stem = strings.ToUpper(strings.TrimSpace(stem))
		switch stem {
		case "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$":
			return false
		}
		for _, name := range []string{"COM", "LPT"} {
			for _, number := range "123456789¹²³" {
				if stem == name+string(number) {
					return false
				}
			}
		}
	}
	return true
}

func prefixes(path string) []string {
	var all []string
	for i := 3; i < len(path); i++ {
		if path[i] == '\\' {
			all = append(all, path[:i])
		}
	}
	return append(all, path)
}

func inspectDirectory(f filesystem, path string) (exists bool, status int) {
	a, err := f.attrs(path)
	if errors.Is(err, fs.ErrNotExist) {
		return false, ok
	}
	if err != nil {
		return false, pathIO
	}
	if a&attrReparse != 0 {
		return false, reparse
	}
	if a&attrDir == 0 {
		return false, wrongType
	}
	long, err := f.longName(path)
	if err != nil {
		return false, pathIO
	}
	if !same(path, long) {
		return false, aliasPath
	}
	return true, ok
}

func inspect(f filesystem, c context, path string, op mode) int {
	if !filePathOK(c.local, 240) || !filePathOK(c.profile, 240) || c.profilesRoot == "" {
		return badLocal
	}
	if !filePathOK(path, 200) {
		return badSyntax
	}
	switch op {
	case first, owned, remove, post:
	case legacy:
		if !same(path, defaultDir(c)) {
			return badDestination
		}
	default:
		return badDestination
	}
	device := f.volume(path[:3])
	if device == "" {
		return notFixed
	}
	volumeByLetter := map[string]string{strings.ToUpper(path[:3]): device}
	// Two drive letters may name the same real volume. Compare protected
	// absolute paths in the selected spelling rather than trusting letters.
	aligned := func(root string) string {
		if len(root) < 3 || root[1:3] != ":\\" || strings.EqualFold(root[:2], path[:2]) {
			return root
		}
		letter := strings.ToUpper(root[:3])
		v, known := volumeByLetter[letter]
		if !known {
			v = f.volume(letter)
			volumeByLetter[letter] = v
		}
		if v == device {
			return path[:2] + root[2:]
		}
		return root
	}
	if same(path, aligned(programRoot(c))) || overlaps(path, aligned(stateHome(c))) {
		return protectedPath
	}
	// Deny profile roots as well as other accounts under the standard
	// profiles directory. Current users may choose their own dedicated
	// folder; within Local AppData, only Local\Programs is a program home.
	if belowOrEqual(aligned(c.profile), path) ||
		belowOrEqual(path, aligned(c.profilesRoot)) && !belowOrEqual(path, aligned(c.profile)) ||
		belowOrEqual(path, aligned(c.local)) && !belowOrEqual(path, aligned(programRoot(c))) {
		return protectedPath
	}
	for _, root := range c.protected {
		if root != "" && overlaps(path, aligned(root)) {
			return protectedPath
		}
	}
	for _, root := range c.exact {
		if root != "" && belowOrEqual(aligned(root), path) {
			return protectedPath
		}
	}
	// Reserved service root directories on all drives, including non-OS volumes.
	switch strings.ToUpper(strings.Split(path[3:], "\\")[0]) {
	case "$RECYCLE.BIN", "SYSTEM VOLUME INFORMATION", "RECOVERY", "CONFIG.MSI", "$EXTEND":
		return protectedPath
	}
	for _, vault := range c.vaults {
		if overlaps(path, aligned(vault)) {
			return vaultPath
		}
	}
	if c.profilesUncertain && !belowOrEqual(path, aligned(programRoot(c))) {
		return profileUnknown
	}
	if c.vaultUncertain && op == first && !same(path, aligned(defaultDir(c))) {
		return vaultUnknown
	}

	var exists bool
	for _, ancestor := range prefixes(path) {
		var status int
		exists, status = inspectDirectory(f, ancestor)
		if status != ok {
			return status
		}
		if !exists {
			// No deeper object can exist below the first missing folder.
			break
		}
		for _, sign := range vaultIndicators {
			_, err := f.attrs(ancestor + "\\" + sign)
			if err == nil {
				return vaultPath
			}
			if !errors.Is(err, fs.ErrNotExist) {
				return pathIO
			}
		}
	}
	if !exists {
		if op == remove || op == post {
			return receiptMissing
		}
		return ok
	}

	_, err := f.attrs(path + "\\.inkstone-setup")
	if op == post {
		if err != nil {
			return pendingStage
		}
		if _, code := inspectDirectory(f, path+"\\.inkstone-setup"); code != ok {
			return code
		}
	} else {
		if err == nil {
			return pendingStage
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return pathIO
		}
	}

	if op == first {
		empty, err := f.empty(path)
		if err != nil {
			return pathIO
		}
		if !empty {
			return nonempty
		}
		return ok
	}
	// Authorized old default installs predate the receipt. A registered
	// 0.2.7+ install must still have its own receipt before replacement or removal.
	marker := path + "\\" + receiptName
	a, err := f.attrs(marker)
	if errors.Is(err, fs.ErrNotExist) {
		if op != legacy {
			if op == remove || op == post {
				return receiptMissing
			}
			empty, e := f.empty(path)
			if e != nil {
				return pathIO
			}
			if !empty {
				return receiptMissing
			}
			return ok
		}
	} else {
		if err != nil {
			return pathIO
		}
		if a&attrReparse != 0 {
			return reparse
		}
		if a&attrDir != 0 {
			return wrongType
		}
		matching, err := f.receiptMatches(marker)
		if err != nil {
			return pathIO
		}
		if !matching {
			return receiptMissing
		}
	}
	for _, file := range payload {
		a, err := f.attrs(path + "\\" + file)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return pathIO
		}
		if a&attrReparse != 0 {
			return reparse
		}
		if a&attrDir != 0 {
			return wrongType
		}
	}
	return ok
}
