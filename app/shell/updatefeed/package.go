package updatefeed

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"regexp"
	"strings"
	"unicode/utf16"
)

// Accept the release writer's documented file set. Never use a ZIP path as
// a local path, and never extract a directory, link or auxiliary executable.
var docName = regexp.MustCompile(`^docs/[\p{L}\p{N}_-][\p{L}\p{N}_. -]*\.md$`)
var errPackage = errors.New("发布包结构、应用标识或内嵌版本不符。请联系发布者。")

func Program(src io.ReaderAt, size int64, version string, installed bool) ([]byte, error) {
	if size < 22 || size > MaxSize {
		return nil, errPackage
	}
	if _, ok := Number(version); !ok {
		return nil, errPackage
	}
	// Bound the central directory before archive/zip allocates entries.
	// This format is a single ordinary ZIP32 stream, no descriptors or prefix.
	var end [22]byte
	dword, word := binary.LittleEndian.Uint32, binary.LittleEndian.Uint16
	if _, e := src.ReadAt(end[:], size-22); e != nil || dword(end[:]) != 0x06054b50 || dword(end[4:]) != 0 || word(end[20:]) != 0 {
		return nil, errPackage
	}
	count := word(end[10:])
	central := int64(dword(end[16:]))
	if count < 2 || count > 512 || word(end[8:]) != count || central+int64(dword(end[12:])) != size-22 || dword(end[12:]) > 512*(512+46) {
		return nil, errPackage
	}
	z, e := zip.NewReader(src, size)
	if e != nil || len(z.File) != int(count) || z.Comment != "" {
		return nil, errPackage
	}
	_, program, _ := (Release{Version: version}).Package(installed)
	required := map[string]bool{program: true, "使用说明.txt": true}
	if !installed {
		for _, n := range []string{"index.html", "SHA256SUMS.txt", "THIRD-PARTY-NOTICES.txt"} {
			required[n] = true
		}
	}
	seen := map[string]bool{}
	var exe *zip.File
	var total uint64
	var local int64
	for _, f := range z.File {
		name := f.Name
		lower := strings.ToLower(name)
		if seen[lower] || !f.Mode().IsRegular() || !required[name] && !docName.MatchString(name) || len(name) > 512 || f.Flags & ^uint16(0x806) != 0 || len(f.Extra) != 0 || f.Comment != "" ||
			f.Method != zip.Store && f.Method != zip.Deflate || f.UncompressedSize64 == 0 || f.UncompressedSize64 > MaxSize || f.CompressedSize64 > MaxSize {
			return nil, errPackage
		}
		header := make([]byte, 30+len(name))
		if _, e := src.ReadAt(header, local); e != nil || dword(header) != 0x04034b50 || word(header[6:]) != f.Flags || word(header[8:]) != f.Method || dword(header[14:]) != f.CRC32 ||
			dword(header[18:]) != f.CompressedSize || dword(header[22:]) != f.UncompressedSize || int(word(header[26:])) != len(name) || word(header[28:]) != 0 || string(header[30:]) != name {
			return nil, errPackage
		}
		first, e := f.DataOffset()
		if e != nil || first != local+int64(len(header)) {
			return nil, errPackage
		}
		local = first + int64(f.CompressedSize64)
		seen[lower] = true
		delete(required, name)
		total += f.UncompressedSize64
		if name == program {
			exe = f
		}
	}
	if local != central || exe == nil || len(required) != 0 || total > 2*MaxSize {
		return nil, errPackage
	}
	file, e := exe.Open()
	if e != nil {
		return nil, errPackage
	}
	defer file.Close()
	b, e := io.ReadAll(io.LimitReader(file, int64(exe.UncompressedSize64)+1))
	if e != nil || uint64(len(b)) != exe.UncompressedSize64 || !programIdentity(b, version, installed) {
		return nil, errPackage
	}
	return b, nil
}

// Parse only the bounded root RT_VERSION data; searching the image for a
// version string would match the embedded WebView loader or unrelated data.
func programIdentity(b []byte, version string, installed bool) bool {
	num, ok := Number(version)
	if !ok || len(b) < 64 || string(b[:2]) != "MZ" {
		return false
	}
	word := binary.LittleEndian.Uint16
	dword := binary.LittleEndian.Uint32
	pe := int(dword(b[60:]))
	opt := pe + 24
	if pe < 64 || opt+136 > len(b) || string(b[pe:pe+4]) != "PE\x00\x00" || word(b[pe+4:]) != 0x8664 || word(b[opt:]) != 0x20b || word(b[opt+68:]) != 2 || dword(b[opt+108:]) < 3 {
		return false
	}
	count := int(word(b[pe+6:]))
	offset := int(word(b[pe+20:]))
	rva := int(dword(b[opt+128:]))
	size := int(dword(b[opt+132:]))
	if count < 1 || count > 96 || offset < 136 || opt+offset+count*40 > len(b) || rva == 0 || size < 16 || size > 8<<20 {
		return false
	}
	var root []byte
	for i := 0; i < count; i++ {
		p := b[opt+offset+i*40:]
		delta := rva - int(dword(p[12:]))
		if delta < 0 || delta+size > int(dword(p[16:])) {
			continue
		}
		begin := int(dword(p[20:])) + delta
		if begin <= 0 || begin+size > len(b) {
			return false
		}
		root = b[begin : begin+size]
		break
	}
	if root == nil {
		return false
	}
	children := func(off int, depth int) []int {
		if off < 0 || off+16 > size {
			return nil
		}
		n := int(word(root[off+12:])) + int(word(root[off+14:]))
		if n < 1 || n > 256 || off+16+n*8 > size {
			return nil
		}
		var out []int
		for j := 0; j < n; j++ {
			entry := root[off+16+8*j:]
			if depth == 0 && dword(entry) != 16 {
				continue
			}
			v := dword(entry[4:])
			if (v>>31 == 1) != (depth < 2) {
				return nil
			}
			out = append(out, int(v&0x7fffffff))
		}
		return out
	}
	dir := 0
	for i := 0; i < 2; i++ {
		next := children(dir, i)
		if len(next) != 1 {
			return false
		}
		dir = next[0]
	}
	lang := children(dir, 2)
	if len(lang) == 0 || len(lang) > 8 {
		return false
	}
	label := "Inkstone.exe\x00"
	if installed {
		label = "砚记 · Windows 安装向导\x00"
	}
	for _, off := range lang {
		if off+16 > size {
			return false
		}
		pos := int(dword(root[off:])) - rva
		length := int(dword(root[off+4:]))
		if pos < 0 || length < 92 || length > 65535 || pos+length > size {
			return false
		}
		v := root[pos : pos+length]
		end := int(word(v))
		if end < 92 || end > length || word(v[2:]) != 52 || !bytes.Equal(v[6:38], wideText("VS_VERSION_INFO\x00")) || dword(v[40:]) != 0xfeef04bd || !bytes.Contains(v[92:end], wideText(label)) {
			return false
		}
		for _, k := range []int{48, 56} {
			if uint64(dword(v[k:]))<<32|uint64(dword(v[k+4:])) != num<<16 {
				return false
			}
		}
	}
	return true
}
func wideText(s string) []byte {
	var result []byte
	for _, v := range utf16.Encode([]rune(s)) {
		result = binary.LittleEndian.AppendUint16(result, v)
	}
	return result
}
