//go:build windows

package main

import (
	"errors"
	"fmt"
	"path/filepath"
	"runtime"
	"strings"
	"unicode/utf16"
	"unsafe"

	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
)

// Native OPENFILENAMEW, including the Windows 2000+ reserved tail.
type assetOpenFilename struct {
	structSize                   uint32
	owner, instance              uintptr
	filter, customFilter         *uint16
	maxCustomFilter, filterIndex uint32
	file                         *uint16
	maxFile                      uint32
	fileTitle                    *uint16
	maxFileTitle                 uint32
	initialDir, title            *uint16
	flags                        uint32
	fileOffset, fileExtension    uint16
	defExt                       *uint16
	customData, hook             uintptr
	template                     *uint16
	reserved                     uintptr
	reservedDW, flagsEx          uint32
}

func chooseAssetFiles(owner uintptr, kind string) ([]string, error) {
	const (
		hideReadonly  = 0x00000004
		noChangeDir   = 0x00000008
		multiSelect   = 0x00000200
		pathMustExist = 0x00000800
		fileMustExist = 0x00001000
		explorer      = 0x00080000
		enableSizing  = 0x00800000
		noRecent      = 0x02000000
	)
	flags := uint32(hideReadonly | noChangeDir | pathMustExist | fileMustExist | explorer | enableSizing | noRecent)
	title, filter := "插入附件 · 最多 10 个，单个不超过 10 MB", "所有文件\x00*.*\x00\x00"
	switch kind {
	case "image":
		title = "插入图片 · 不超过 15 MB"
		filter = "图片（PNG、JPG、WebP、GIF）\x00*.png;*.jpg;*.jpeg;*.webp;*.gif\x00所有文件\x00*.*\x00\x00"
	case "opencode":
		// This branch is reachable only through the separate agent picker.
		title = "选择已从官方发布页下载并解压的 OpenCode"
		filter = "OpenCode 可执行文件（.exe）\x00*.exe\x00\x00"
	default:
		flags |= multiSelect
	}
	caption, _ := windows.UTF16PtrFromString(title)
	filters := utf16.Encode([]rune(filter))
	// The extra trailing zero also covers a single path filling nMaxFile.
	buf := make([]uint16, 65536)
	ofn := assetOpenFilename{owner: owner, filter: &filters[0], filterIndex: 1, file: &buf[0], maxFile: uint32(len(buf) - 1), title: caption, flags: flags}
	ofn.structSize = uint32(unsafe.Sizeof(ofn))
	lib := windows.NewLazySystemDLL("comdlg32.dll")
	open := lib.NewProc("GetOpenFileNameW")
	if err := open.Find(); err != nil {
		return nil, errors.New("Windows 文件选择器无法启动。")
	}
	ok, _, _ := open.Call(uintptr(unsafe.Pointer(&ofn)))
	runtime.KeepAlive(&ofn)
	if ok == 0 {
		code, _, _ := lib.NewProc("CommDlgExtendedError").Call()
		if code == 0 {
			return nil, nil
		}
		if code == 0x3003 {
			return nil, errors.New("文件路径过长或数量过多。请分次选择。")
		}
		return nil, fmt.Errorf("Windows 文件选择器遇到错误（0x%04X）。", code)
	}
	paths, err := assetPaths(buf)
	if err != nil {
		return nil, err
	}
	for _, path := range paths {
		vol := filepath.VolumeName(path)
		if !filepath.IsAbs(path) || len(vol) != 2 || vol[1] != ':' || strings.ContainsAny(path[2:], ":\x00") {
			return nil, errors.New("请从本机磁盘选择文件。网络共享中的文件请先复制到本机。")
		}
	}
	return paths, nil
}

func registerAssetPicker(app webview.WebView) error {
	picker := new(assetPicker)
	if err := app.Bind("inkAssetPick", func(kind string) (string, error) {
		return picker.start(kind, app.Dispatch, func(k string) ([]string, error) { return chooseAssetFiles(uintptr(app.Window()), k) })
	}); err != nil {
		return err
	}
	if err := app.Bind("inkAssetInfo", picker.info); err != nil {
		return err
	}
	if err := app.Bind("inkAssetChunk", picker.chunk); err != nil {
		return err
	}
	return app.Bind("inkAssetRelease", picker.release)
}
