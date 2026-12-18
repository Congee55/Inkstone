package main

// Geometry, native control definitions and user-facing content live here
// rather than inside a Windows callback. Cross-platform tests exercise the
// very same state transitions, captions and hit rectangles we send to User32.
import (
	"fmt"
	"strings"
)

const (
	idPath = 101 + iota
	idBrowse
	idCheck
	idRuntime
	idRetry
	idCancel
	idConfirm
	idGroup
	idInfo
	idHint
	idRemove
	idKeep
	idRuntimeInfo
	idProgress
	idStep
	idTitle
	idBrand
	idSubtitle
	idMinimize
	idClose
)

const (
	wsTabStop   = 0x10000
	staticPlain = 0x80                       // SS_NOPREFIX
	staticLine  = staticPlain | 0x200 | 0x0c // SS_CENTERIMAGE | SS_LEFTNOWORDWRAP
	autoCheck   = 3                          // BS_AUTOCHECKBOX
)

type rect struct{ x, y, r, b int32 }
type palette struct{ paper, text, help, line, purple, red, success, action, disabled, accent, locked uintptr }
type control struct {
	h             uintptr
	id            int
	cls           string
	flags         uintptr
	box           rect // logical left, top, width, height
	text, applied string
	size          int
	font, color   uintptr
	visible       bool
}

type presentation struct {
	first                                        frame
	controls                                     map[int]*control
	colors                                       palette
	phase, step                                  uint32
	actualPath, version, previous, info, failure string
	state                                        int
	input, logo                                  rect
	drawInput, checkOK                           bool
	lines                                        func(string, int, int) int
}

func (w *presentation) uninstall() bool { return w.first.Kind == kindRemove }
func (w *presentation) initial() bool   { return w.phase == phaseStart || w.phase == phaseRetry }
func (w *presentation) h(id int) uintptr {
	if c := w.controls[id]; c != nil {
		return c.h
	}
	return 0
}
func (w *presentation) label(id int, s string) { w.controls[id].text = s }

// Regular buttons and native text are intentional. An unthemed machine,
// a missed WM_NOTIFY or failed GDI call falls back to readable system UI.
// Do not switch back to SS_OWNERDRAW / BS_OWNERDRAW here.
func (w *presentation) definitions() []*control {
	title := "安装砚记"
	if w.uninstall() {
		title = "卸载砚记"
	}
	defs := []*control{
		{id: idTitle, cls: "STATIC", text: title, flags: staticLine},
		{id: idBrand, cls: "STATIC", text: "Inkstone", flags: staticLine},
		{id: idSubtitle, cls: "STATIC", flags: staticLine},
		{id: idGroup, cls: "STATIC", flags: staticLine},
		{id: idPath, cls: "EDIT", text: w.actualPath, flags: wsTabStop | 0x80},
		{id: idBrowse, cls: "BUTTON", text: "浏览(&B)…", flags: wsTabStop},
		{id: idHint, cls: "STATIC", flags: staticPlain},
		{id: idCheck, cls: "BUTTON", text: "在桌面创建快捷方式(&D)", flags: wsTabStop | autoCheck},
		{id: idRemove, cls: "STATIC", text: "将移除", flags: staticLine},
		{id: idKeep, cls: "STATIC", text: "将保留", flags: staticLine},
		{id: idInfo, cls: "STATIC", flags: staticPlain},
		{id: idStep, cls: "STATIC", flags: staticPlain},
		{id: idRuntimeInfo, cls: "STATIC", flags: staticPlain},
		{id: idRuntime, cls: "BUTTON", text: "微软下载页(&M)", flags: wsTabStop},
		{id: idRetry, cls: "BUTTON", text: "重新检测(&T)", flags: wsTabStop},
		{id: idProgress, cls: "msctls_progress32"},
		{id: idCancel, cls: "BUTTON", text: "取消(&C)", flags: wsTabStop},
		{id: idConfirm, cls: "BUTTON", text: w.primaryText(), flags: wsTabStop},
		{id: idMinimize, cls: "BUTTON", text: "最小化", flags: wsTabStop},
		{id: idClose, cls: "BUTTON", text: "关闭", flags: wsTabStop},
	}
	w.controls = make(map[int]*control, len(defs))
	for _, c := range defs {
		w.controls[c.id] = c
	}
	if w.first.Step >= 2 {
		label := "同名桌面快捷方式将原样保留"
		if w.first.Step == 3 {
			label = "保留现有砚记桌面快捷方式"
		}
		w.label(idCheck, label)
	}
	return defs
}
func frameControl(id int) bool { return id == idCancel || id == idConfirm || id >= idTitle }
func (w *presentation) place(id, x, y, width, height, size int, color uintptr) {
	c := w.controls[id]
	c.visible = true
	c.box = rect{int32(x), int32(y), int32(max(1, width)), int32(max(1, height))}
	c.size = size
	c.color = color
}
func (w *presentation) para(id int, s string, x, y, width, size int, color uintptr) int {
	w.label(id, s)
	h := w.lines(s, width, size)
	w.place(id, x, y, width, h, size, color)
	return y + h
}

func (w *presentation) headerLayout(g geometry) {
	x, c := g.Pad, w.colors
	title, brand, logo, sub := 31, 23, 80, 16
	if g.Width < 550 || g.Header < 145 {
		title, brand, logo, sub = 27, 20, 66, 15
	}
	if g.Width < 460 || g.Header < 115 {
		title, brand, logo, sub = 24, 18, 54, 14
	}
	if g.Width < 370 {
		title, brand, logo, sub = 22, 16, 42, 13
	}
	// A slim, separate hit zone even on very short screens. The logo and
	// wordmark share the visual center; the caption buttons stay above them.
	mid := min(88, max(51, g.Header/2-4))
	if g.Header < 110 {
		mid = g.Header/2 + 8
	}
	left := x + logo + 11
	if g.Width < 460 {
		left = x + logo + 6
	}
	w.logo = rect{int32(x - 5), int32(mid - logo/2), int32(logo), int32(logo)}
	titleBox := title*4 + 6
	y := mid - 13
	if g.Header < 110 {
		y = mid - 12
	}
	titleHeight, brandHeight := title+8, brand+4
	if g.Header >= 145 {
		titleHeight, brandHeight = title+13, brand+11
	}
	w.place(idTitle, left, y-titleHeight/2, titleBox, titleHeight, -title, c.text)
	w.place(idBrand, left+titleBox+7, y-brandHeight/2+2, min(134, g.Width-left-titleBox-10), brandHeight, brand, c.help)
	v := w.version
	if w.uninstall() {
		v = w.previous
	} else if w.first.Kind == kindUpgrade {
		v = w.previous + "  →  " + v
	}
	detail := v + "    ·    Windows x64    ·    当前用户"
	width := g.Width - left - x
	if width < 325 || len(v) > 20 {
		detail = v + "  ·  x64  ·  当前用户"
		sub = min(sub, 14)
	}
	if width < 270 {
		sub = 13
	}
	// Rare, very long upgrade numbers take precedence over the architecture
	// hint if they cannot both fit at the smallest supported viewport.
	if len(v) > 20 && width < 365 {
		detail = v
		sub = 12
	}
	w.label(idSubtitle, detail)
	bottom := mid + 26
	if g.Header < 145 {
		bottom = mid + 21
	}
	if g.Header < 110 {
		bottom = mid + 16
	}
	w.place(idSubtitle, left, bottom-12, width, 24, sub, c.help)
	cw, ch := 50, 42
	if g.Width < 500 || g.Header < 130 {
		cw, ch = 43, 32
	}
	if g.Width < 420 || g.Header < 110 {
		cw, ch = 42, 26
	}
	w.place(idMinimize, g.Width-cw*2, 0, cw, ch, 12, c.help)
	w.place(idClose, g.Width-cw, 0, cw, ch, 12, c.help)
}

// At the design width the right edge sits 26 logical pixels from
// the frame. Keep the action and path edges aligned in compact layouts.
func rightExtra(g geometry) int {
	return min(8, max(0, g.Width-600))
}
func (w *presentation) actions(g geometry) {
	secondary, primary, bh := 98, 158, 42
	if g.Width < 480 {
		secondary, primary = 96, 126
	}
	if g.Width < 340 {
		secondary, primary = 85, 103
	}
	fy := g.Height - (g.Footer+bh)/2
	w.label(idConfirm, w.primaryText())
	w.place(idConfirm, g.Width-g.Pad+rightExtra(g)-primary, fy, primary, bh, -18, w.colors.text)
	if w.initial() || w.phase == phaseDone && !w.uninstall() && w.state > 0 {
		text := "取消(&C)"
		if !w.initial() {
			text = "打开砚记(&R)"
			secondary = min(124, g.Width-g.Pad*2-primary-12)
		}
		w.label(idCancel, text)
		w.place(idCancel, g.Width-g.Pad+rightExtra(g)-primary-secondary-12, fy, secondary, bh, 17, w.colors.text)
	}
}

func (w *presentation) runtimeArea(g geometry, y int) int {
	x, width := g.Pad, g.Main
	switch w.state {
	case 1:
		w.checkOK = true
		return w.para(idRuntimeInfo, "已检测到 WebView2 运行时，可离线安装", x+31, y, width-31, 16, w.colors.help)
	default:
		text := "未检测到 WebView2。可先安装砚记，启动前需另装运行时。"
		if w.state < 0 {
			text = "未能核实 WebView2 运行时。请重新检测，或先安装、修复运行时。"
		}
		y = w.para(idRuntimeInfo, text, x, y, width, 15, w.colors.help) + 6
		w.place(idRuntime, x, y, 132, 36, 14, w.colors.purple)
		w.place(idRetry, x+142, y, 106, 36, 14, w.colors.text)
		return y + 36
	}
}
func (w *presentation) location(g geometry) int {
	x, c := g.Pad, w.colors
	group := "安装位置"
	if w.uninstall() {
		group = "程序位置"
	}
	w.label(idGroup, group)
	w.place(idGroup, x, 2, g.Main, 36, -23, c.purple)
	y := 54
	w.drawInput = true
	extra := rightExtra(g)
	g.Main += extra
	if w.first.Kind != kindInstall {
		g.Input += extra
	}
	w.input = rect{int32(x), int32(y), int32(g.Input), 40}
	w.place(idPath, x+52, y+9, g.Input-63, 24, 16, c.text)
	if w.first.Kind == kindInstall {
		w.place(idBrowse, x+g.Input+12, y, 100+extra, 40, 16, c.text)
	}
	y += 50
	if w.failure != "" {
		y = w.para(idHint, w.failure, x, y, g.Main, 15, c.red) + 6
	}
	if w.uninstall() {
		labels, offset, size := 43, 136, 17
		if g.Main < 490 {
			labels, offset, size = 33, 108, 16
		}
		line := func(label, text int, detail string, y int) int {
			w.place(label, x+labels, y-4, offset-labels-8, 30, -18, c.text)
			return w.para(text, detail, x+offset, y, g.Main-offset, size, c.help)
		}
		y += 23
		y = max(y+47, line(idRemove, idInfo, "砚记程序及快捷方式", y)+11)
		y = max(y+62, line(idKeep, idStep, "笔记库、附件、备份、偏好设置和本机凭据", y)+15)
		return w.para(idRuntimeInfo, "如需清除凭据，请先取消卸载，再到设置中清除已保存的密钥和密码。", x, y, g.Main, 15, c.help)
	}
	if w.failure == "" {
		msg := "仅安装程序文件，不会更改笔记、附件和备份的位置。"
		if w.first.Kind != kindInstall {
			msg = "沿用已登记的程序目录，不会更改笔记、附件和备份的位置。"
		}
		y = w.para(idHint, msg, x, y, g.Main, 15, c.help)
	}
	gap := 26
	if w.state != 1 || w.failure != "" {
		gap = 7
	}
	y += gap
	w.place(idCheck, x, y, g.Main, 32, 17, c.text)
	return w.runtimeArea(g, y+36+gap)
}
func (w *presentation) flow(g geometry) int {
	x, c := g.Pad, w.colors
	w.drawInput, w.checkOK = false, false
	for _, v := range w.controls {
		v.visible = false
	}
	w.headerLayout(g)
	w.actions(g)
	if w.initial() {
		return w.location(g) + 5
	}
	y := 23

	if w.phase == phaseWork {
		if w.uninstall() {
			w.label(idGroup, "正在卸载砚记")
		} else {
			w.label(idGroup, []string{"", "正在安装砚记", "正在更新砚记", "正在修复砚记"}[w.first.Kind])
		}
		w.place(idGroup, x, y, g.Main, 32, -20, c.text)
		y = w.para(idInfo, w.info, x, y+50, g.Main, 16, c.text) + 14
		w.place(idProgress, x, y, g.Main, 10, 14, c.purple)
		y += 27
		if s := stageText(w.phase, w.uninstall(), w.step); s != "" {
			y = w.para(idStep, s, x, y, g.Main, 14, c.help) + 6
		}
		return w.para(idHint, "为避免文件或登记不完整，此时不能取消。", x, y, g.Main, 14, c.help)
	}
	title, text, tone := "安装已完成", "程序已安装到 "+w.actualPath+"。笔记和偏好设置的位置保持不变。", c.text
	if w.first.Kind == kindUpgrade {
		title = "更新已完成"
	}
	if w.first.Kind == kindRepair {
		title = "修复已完成"
	}
	if w.uninstall() {
		title = "卸载已完成"
		text = "笔记库、附件、备份、偏好设置和本机凭据已保留。"
	}
	if w.phase == phaseNotice {
		title = "有待核对的项目"
		text = w.info
		if w.uninstall() {
			text += " 笔记、备份、偏好设置和凭据保留。"
		}
	}
	if w.phase == phaseError {
		title = "安装未完成"
		if w.uninstall() {
			title = "卸载未完成"
		}
		text = w.info
		tone = c.red
	}
	w.label(idGroup, title)
	w.place(idGroup, x, y, g.Main, 34, -20, tone)
	y = w.para(idInfo, text, x, y+50, g.Main, 16, c.text) + 12
	if w.phase == phaseDone && !w.uninstall() && w.state <= 0 {
		if w.failure != "" {
			y = w.para(idHint, w.failure, x, y, g.Main, 14, c.red) + 6
		}
		y = w.runtimeArea(g, y)
	}
	return y + 8
}

func (w *presentation) primaryText() string {
	if w.phase == phaseWork {
		return "请稍候"
	}
	if !w.initial() {
		return "完成(&F)"
	}
	if strings.Contains(w.failure, "INK-L02") {
		if w.uninstall() {
			return "确认卸载(&U)"
		}
		return "重新检测(&R)"
	}
	return []string{"", "开始安装(&I)", "开始更新(&U)", "修复安装(&R)", "确认卸载(&U)"}[w.first.Kind]
}
func stageText(phase uint32, remove bool, n uint32) string {
	if phase != phaseWork || n == 0 {
		return ""
	}
	count := 8
	if remove {
		count = 6
	}
	return fmt.Sprintf("步骤 %d / %d", n+1, count)
}

// Show the existing forward icon for install/repair, not for update.
// Custom painting never changes native BUTTON text, focus or click routing.
func (w *presentation) drawPrimaryArrow(id int, hasRoom, showKeys bool) bool {
	return id == idConfirm && hasRoom && !showKeys && w.initial() &&
		(w.first.Kind == kindInstall || w.first.Kind == kindRepair)
}
