package main

import (
	"encoding/binary"
	"fmt"
	"strings"
	"testing"
	"unsafe"
)

// The old layout tests only considered width/height. This fixture feeds
// the real presentation layer without calling any install or removal API.
func setupView(kind uint32) *presentation {
	w := &presentation{first: frame{Kind: kind}, state: 1, version: "3.4.1", previous: "1.2.3", actualPath: "D:\\软件\\测试 目录\\Inkstone\\Inkstone"}
	w.colors = palette{text: 1, help: 2, purple: 3}
	w.lines = func(text string, width, size int) int {
		// Fixed synthetic line metrics. Actual DPI-aware DrawText measurement
		// must still be tested on Windows.
		chars := max(1, width/size)
		return 6 + (size+5)*max(1, (len([]rune(text))+chars-1)/chars)
	}
	for _, c := range w.definitions() {
		c.h = uintptr(800 + c.id)
	}
	return w
}
func TestNativeControlsHaveVisibleDefaults(t *testing.T) {
	for _, mode := range []struct {
		kind                uint32
		title, desc, button string
	}{{kindInstall, "安装砚记", "3.4.1", "开始安装"},
		{kindUpgrade, "安装砚记", "1.2.3  →  3.4.1", "开始更新"},
		{kindRepair, "安装砚记", "3.4.1", "修复安装"},
		{kindRemove, "卸载砚记", "1.2.3", "确认卸载"}} {
		w := setupView(mode.kind)
		g := measure(700, 560, w.uninstall(), mode.kind != kindInstall)
		if height := w.flow(g); height > g.View {
			t.Errorf("%s unexpected scrollbar %d > %d", mode.title, height, g.View)
		}
		for _, c := range w.controls {
			switch c.cls {
			case "STATIC":
				if c.flags&31 == 13 {
					t.Errorf("owner-drawn STATIC %d can go blank", c.id)
				}
			case "BUTTON":
				if c.flags&15 != 0 && c.flags&15 != autoCheck {
					t.Errorf("button has no native fallback: %d", c.id)
				}
				if c.flags&wsTabStop == 0 {
					t.Errorf("unreachable button: %d", c.id)
				}
			}
		}
		for id, label := range map[int]string{
			idTitle: mode.title, idBrand: "Inkstone", idSubtitle: mode.desc + "    ·    Windows x64    ·    当前用户",
			idConfirm: mode.button, idCancel: "取消", idClose: "关闭", idMinimize: "最小化", idPath: w.actualPath,
		} {
			c := w.controls[id]
			if !c.visible || c.size == 0 || w.buttonLabel(id, false) != label {
				t.Errorf("missing or wrong native label %d: %#v", id, c)
			}
		}
		if c := w.controls[idBrowse]; c.visible != (mode.kind == kindInstall) || w.buttonLabel(idBrowse, false) != "浏览…" || w.buttonLabel(idBrowse, true) != "浏览(&B)…" {
			t.Error("browse label or placement unavailable")
		}
		if w.controls[idCheck].visible == w.uninstall() || w.controls[idKeep].visible != w.uninstall() || w.controls[idRemove].visible != w.uninstall() {
			t.Error("wrong fields for install / uninstall")
		}
		if w.controls[idGroup].color != w.colors.purple || g.Header+int(w.input.y) != 244 || w.controls[idConfirm].box.y != 492 || w.controls[idConfirm].box.b != 42 {
			t.Errorf("header, path or footer geometry drift: %+v", g)
		}
		if g.Header != 190 || w.logo.r != 80 || !w.captionAt(100, 18, g.Header) || w.captionAt(630, 18, g.Header) || w.captionAt(680, 18, g.Header) || w.captionAt(6, g.Header+12, g.Header) {
			t.Fatal("caption drag intercepts system buttons/body")
		}
	}
}

func TestCustomDrawX64Contract(t *testing.T) {
	if unsafe.Sizeof(uintptr(0)) != 8 {
		t.Skip("installer is amd64 only")
	}
	var p paintInfo
	var d customDraw
	if unsafe.Sizeof(p) != 72 || unsafe.Offsetof(p.bounds) != 12 || unsafe.Sizeof(d.header) != 24 ||
		unsafe.Sizeof(d) != 80 || unsafe.Offsetof(d.stage) != 24 || unsafe.Offsetof(d.dc) != 32 ||
		unsafe.Offsetof(d.bounds) != 40 || unsafe.Offsetof(d.item) != 56 || unsafe.Offsetof(d.state) != 64 || unsafe.Offsetof(d.data) != 72 {
		t.Fatalf("wrong Win32 ABI: PAINTSTRUCT=%d NMCUSTOMDRAW=%d", unsafe.Sizeof(p), unsafe.Sizeof(d))
	}
	// Byte offsets are from the Win64 SDK, not inferred from the Go structs.
	w := setupView(kindInstall)
	w.flow(measure(700, 560, false, false))
	for _, id := range []int{idBrowse, idCheck, idCancel, idConfirm, idMinimize, idClose} {
		var raw [80]byte
		binary.LittleEndian.PutUint64(raw[:], uint64(w.h(id)))
		binary.LittleEndian.PutUint64(raw[8:], uint64(id))
		binary.LittleEndian.PutUint32(raw[16:], 0xfffffff4)
		binary.LittleEndian.PutUint32(raw[24:], 1)
		binary.LittleEndian.PutUint64(raw[32:], 0x887711aabb)
		binary.LittleEndian.PutUint32(raw[64:], 0x50)
		copy(unsafe.Slice((*byte)(unsafe.Pointer(&d)), unsafe.Sizeof(d)), raw[:])
		if !w.canStyle(d.header) || d.dc != 0x887711aabb || d.state != 0x50 || d.stage != cdPrePaint {
			t.Fatalf("valid notification not decoded: %+v", d)
		}
		d.header.control++
		if w.canStyle(d.header) {
			t.Fatal("callback routed to wrong control")
		}
	}
	for _, id := range []int{idRuntime, idRetry, idTitle, idPath, idSubtitle, 999} {
		if w.canStyle(notifyHeader{w.h(id), uintptr(id), nmCustomDraw}) {
			t.Errorf("styled hidden or non-button control %d", id)
		}
	}
}

func TestPresentationDPIAndTransitions(t *testing.T) {
	scales := []int{100, 125, 150, 200}
	screens := [][2]int{{1920, 1040}, {1366, 720}, {1024, 728}, {800, 560}}
	kinds := []uint32{kindInstall, kindUpgrade, kindRepair, kindRemove}
	phases := []uint32{phaseStart, phaseWork, phaseDone, phaseError, phaseNotice, phaseRetry}
	for _, scale := range scales {
		for _, screen := range screens {
			t.Run(fmt.Sprintf("%d/%dx%d", scale, screen[0], screen[1]), func(t *testing.T) {
				for _, kind := range kinds {
					for _, runtime := range []int{-1, 0, 1} {
						w := setupView(kind)
						w.state = runtime
						for _, phase := range phases {
							w.phase = phase
							w.failure = ""
							w.info = "程序安装状态"
							w.step = 2
							if phase == phaseRetry {
								w.failure = "[INK-L02] 请先保存笔记并从托盘退出所有砚记窗口，再重新检测。"
							}
							g := measure(min(700, screen[0]*100/scale), min(560, screen[1]*100/scale), w.uninstall(), kind != kindInstall)
							content := w.flow(g)
							if content > g.View {
								g.Main -= 20
								g.Input -= 20
								content = w.flow(g)
							}
							for id, c := range w.controls {
								if !c.visible {
									continue
								}
								b := c.box
								limit := content
								if frameControl(id) {
									limit = g.Height
								}
								if b.x < 0 || b.y < 0 || b.r <= 0 || b.b <= 0 || int(b.x+b.r) > g.Width || int(b.y+b.b) > limit {
									t.Fatalf("kind=%d phase=%d control=%d outside visible/scrollable bounds: %+v, %+v", kind, phase, id, b, g)
								}
								if id >= idTitle && int(b.y+b.b) > g.Header {
									t.Fatalf("header clips control %d: %+v", id, b)
								}
								if (id == idConfirm || id == idCancel) && int(b.y) < g.Height-g.Footer {
									t.Fatal("footer controls obscured by body")
								}
								for other, v := range w.controls {
									if !v.visible || other <= id || frameControl(id) != frameControl(other) {
										continue
									}
									a := v.box
									if b.x < a.x+a.r && b.x+b.r > a.x && b.y < a.y+a.b && b.y+b.b > a.y {
										t.Fatalf("kind=%d phase=%d controls %d and %d overlap: %+v, %+v", kind, phase, id, other, b, a)
									}
								}
							}
							if !w.controls[idConfirm].visible || !w.controls[idTitle].visible || w.controls[idPath].visible != w.initial() || w.controls[idProgress].visible != (phase == phaseWork) {
								t.Fatal("inconsistent visible controls")
							}
							deps := !w.uninstall() && (phase == phaseDone || w.initial()) && runtime != 1
							if w.controls[idRetry].visible != deps || w.controls[idRuntime].visible != deps {
								t.Fatal("WebView2 retry button mismatch")
							}
							if w.checkOK && (runtime != 1 || w.uninstall()) {
								t.Fatal("false WebView2 success")
							}
							if phase == phaseError && strings.Contains(w.controls[idGroup].text, "已完成") {
								t.Fatal("false success")
							}
						}
					}
				}
			})
		}
	}
}
func TestOfflineDecorationAndDPI(t *testing.T) {
	for _, scale := range []int{100, 125, 150, 200} {
		art := headerArt(700*scale/100, 190*scale/100, true)
		px := func(x, y int) uint32 { return art.pixels[(y*scale/100)*art.width+x*scale/100] }
		if px(10, 0)&255 <= px(10, 0)>>16 || px(10, 189) != 0xffffff || px(676, 104) == px(10, 104) || px(676, 104) == px(676, 83) {
			t.Errorf("missing wash, fold or fade at %d%%", scale)
		}
		for _, fn := range []func(pen){func(p pen) { p.folder(0x606372) }, func(p pen) { p.bin(0x606372) }, func(p pen) { p.shield(0x53af61, 0xffffff) }, func(p pen) { p.tick(0x6949c5) }} {
			d := 24 * scale / 100
			ico := tile(d, d)
			ico.fill(0xffffff)
			fn(ico.glyph(0, 0, d))
			count := 0
			for _, c := range ico.pixels {
				if c != 0xffffff {
					count++
				}
			}
			if count < d || count >= d*d {
				t.Errorf("empty or unbounded decoration %d", count)
			}
		}
	}
	if len(tile(-1, 100).pixels) != 0 || len(tile(9000, 4000).pixels) != 0 {
		t.Error("unsafe GDI dimensions")
	}
}

func TestUpgradePrimaryHasNoTrailingArrow(t *testing.T) {
	for _, kind := range []uint32{kindInstall, kindUpgrade, kindRepair, kindRemove} {
		w := setupView(kind)
		want := kind == kindInstall || kind == kindRepair
		if w.drawPrimaryArrow(idConfirm, true, false) != want || w.drawPrimaryArrow(idConfirm, false, false) || w.drawPrimaryArrow(idCancel, true, false) {
			t.Fatalf("unexpected primary decoration for kind %d", kind)
		}
		if w.drawPrimaryArrow(idConfirm, true, true) {
			t.Fatal("arrow obscures native mnemonic")
		}
	}
}
