package main

import (
	"regexp"
	"strings"
)

// Validate identifiers before comparing them as numbers or ASCII strings.
// Build metadata does not affect precedence. The signed manifest keeps its
// separate, stricter Windows FILEVERSION schema.
type releaseSemver struct{ major, minor, patch, pre string }

var releaseSemverRE = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$`)

func versionDigits(s string) bool { return strings.Trim(s, "0123456789") == "" && s != "" }
func parseReleaseSemver(s string) (releaseSemver, bool) {
	if len(s) > 96 {
		return releaseSemver{}, false
	}
	x := releaseSemverRE.FindStringSubmatch(s)
	if len(x) == 0 {
		return releaseSemver{}, false
	}
	for _, p := range strings.Split(x[4], ".") {
		if len(p) > 1 && p[0] == '0' && versionDigits(p) {
			return releaseSemver{}, false
		}
	}
	return releaseSemver{x[1], x[2], x[3], x[4]}, true
}
func versionNumberCompare(a, b string) int {
	if len(a) < len(b) {
		return -1
	}
	if len(a) > len(b) {
		return 1
	}
	return strings.Compare(a, b)
}
func (a releaseSemver) compare(b releaseSemver) int {
	for _, p := range [][2]string{{a.major, b.major}, {a.minor, b.minor}, {a.patch, b.patch}} {
		if n := versionNumberCompare(p[0], p[1]); n != 0 {
			return n
		}
	}
	if a.pre == b.pre {
		return 0
	}
	if a.pre == "" {
		return 1
	}
	if b.pre == "" {
		return -1
	}
	x, y := strings.Split(a.pre, "."), strings.Split(b.pre, ".")
	for i, p := range x {
		if i >= len(y) {
			return 1
		}
		q := y[i]
		u, v := versionDigits(p), versionDigits(q)
		if u && !v {
			return -1
		}
		if !u && v {
			return 1
		}
		var n int
		if u {
			n = versionNumberCompare(p, q)
		} else {
			n = strings.Compare(p, q)
		}
		if n != 0 {
			return n
		}
	}
	if len(x) < len(y) {
		return -1
	}
	return 0
}
