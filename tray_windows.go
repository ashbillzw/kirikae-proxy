package main

import (
	"os"
	"strconv"
	"syscall"

	"unicode/utf16"
	"unsafe"
)

var user = syscall.NewLazyDLL("user32.dll")
var shell = syscall.NewLazyDLL("shell32.dll")
var reg = syscall.NewLazyDLL("advapi32.dll")
var phases = map[string]string{"idle": "未启动", "running": "运行中", "stopped": "已停止", "failed": "启动失败", "recovering": "恢复中"}

func wide(s string) *uint16 { p, _ := syscall.UTF16PtrFromString(s); return p }
func alert(msg string) {
	user.NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(wide(textError(msg)))), uintptr(unsafe.Pointer(wide(brand))), 0x10)
}

type point struct{ X, Y int32 }
type message struct {
	Window  uintptr
	ID      uint32
	W, L    uintptr
	Time    uint32
	Point   point
	Private uint32
}
type winClass struct {
	Size, Style                   uint32
	Proc                          uintptr
	Extra, WindowExtra            int32
	Instance, Icon, Cursor, Brush uintptr
	Menu, Name                    *uint16
	SmallIcon                     uintptr
}
type notifyIcon struct {
	Size                uint32
	Window              uintptr
	ID, Flags, Callback uint32
	Icon                uintptr
	Tip                 [128]uint16
	State, Mask         uint32
	Info                [256]uint16
	Version             uint32
	Title               [64]uint16
	InfoFlags           uint32
	GUID                [16]byte
	Balloon             uintptr
}
type Tray struct {
	manager           *Manager
	win, ico, taskbar uintptr
	link              string
}

const trayMsg = 0x8040

func (t *Tray) open() {
	if t.link != "" {
		shell.NewProc("ShellExecuteW").Call(0, uintptr(unsafe.Pointer(wide("open"))), uintptr(unsafe.Pointer(wide(t.link))), 0, 0, 1)
	}
}
func (t *Tray) close() { user.NewProc("PostMessageW").Call(t.win, 0x10, 0, 0) }
func (t *Tray) notify(op uintptr) bool {
	n := notifyIcon{Window: t.win, ID: 1, Flags: 7, Callback: trayMsg, Icon: t.ico}
	n.Size = uint32(unsafe.Sizeof(n))
	s := t.manager.status(false)
	label := brand + " · " + phases[s.Phase]
	if s.Selected != "" {
		label += " · " + s.Selected
	}
	for _, v := range s.Nodes {
		if v.Name == s.Selected && v.Delay > 0 {
			label += " · " + strconv.Itoa(v.Delay) + " ms"
		}
	}
	if t.manager.collect.active() {
		label += " · 已收集 " + strconv.Itoa(t.manager.collect.count()) + " 个节点"
	}
	copy(n.Tip[:127], utf16.Encode([]rune(label)))
	ok, _, _ := shell.NewProc("Shell_NotifyIconW").Call(op, uintptr(unsafe.Pointer(&n)))
	return ok != 0
}
func (t *Tray) remove() { t.notify(2); user.NewProc("DestroyIcon").Call(t.ico) }
func (t *Tray) menu() {
	menu, _, _ := user.NewProc("CreatePopupMenu").Call()
	if menu == 0 {
		return
	}
	defer user.NewProc("DestroyMenu").Call(menu)
	add := func(h, flags, id uintptr, title string) {
		user.NewProc("AppendMenuW").Call(h, flags, id, uintptr(unsafe.Pointer(wide(title))))
	}
	s := t.manager.status(false)
	add(menu, 0, 1, "打开控制面板")
	if len(s.Nodes) > 0 {
		sub, _, _ := user.NewProc("CreatePopupMenu").Call()
		for i, v := range s.Nodes {
			title := v.Name
			var flags uintptr
			if v.Name == s.Selected {
				flags = 8
			}
			if v.Delay > 0 {
				title += "  " + strconv.Itoa(v.Delay) + " ms"
			}
			add(sub, flags, uintptr(100+i), title)
		}
		add(menu, 16, sub, "切换节点")
	}
	if s.Phase == "running" || s.Phase == "recovering" {
		add(menu, 0, 2, "停止")
	} else {
		add(menu, 0, 3, "启动")
	}
	add(menu, 0, 4, "刷新订阅")
	add(menu, 0x800, 0, "")
	add(menu, 0, 5, "退出")
	var p point
	user.NewProc("GetCursorPos").Call(uintptr(unsafe.Pointer(&p)))
	user.NewProc("SetForegroundWindow").Call(t.win)
	id, _, _ := user.NewProc("TrackPopupMenu").Call(menu, 0x102, uintptr(p.X), uintptr(p.Y), 0, t.win, 0)
	user.NewProc("PostMessageW").Call(t.win, 0, 0, 0)
	switch id {
	case 1:
		t.open()
	case 2:
		go t.manager.do(Action{Op: "stop"})
	case 3:
		go t.manager.do(Action{Op: "start"})
	case 4:
		go t.manager.do(Action{Op: "refresh"})
	case 5:
		t.close()
	default:
		if id >= 100 && int(id-100) < len(s.Nodes) {
			go t.manager.do(Action{Op: "choose", Name: s.Nodes[id-100].Name})
		}
	}
}

func (t *Tray) create() bool {
	t.taskbar, _, _ = user.NewProc("RegisterWindowMessageW").Call(uintptr(unsafe.Pointer(wide("TaskbarCreated"))))
	i, _, _ := kernel.NewProc("GetModuleHandleW").Call(0)
	proc := syscall.NewCallback(func(h, msg, w, l uintptr) uintptr {
		switch msg {
		case trayMsg:
			if l == 0x205 {
				t.menu()
			} else if l == 0x203 {
				t.open()
			}
		case 0x113:
			t.notify(1)
		case 0x10:
			user.NewProc("PostQuitMessage").Call(0)
		case t.taskbar:
			if t.win != 0 {
				t.notify(0)
			}
		default:
			r, _, _ := user.NewProc("DefWindowProcW").Call(h, msg, w, l)
			return r
		}
		return 0
	})
	wc := winClass{Proc: proc, Instance: i, Name: wide("AshBillProxyTrayWindow")}
	wc.Size = uint32(unsafe.Sizeof(wc))
	atom, _, _ := user.NewProc("RegisterClassExW").Call(uintptr(unsafe.Pointer(&wc)))
	if atom == 0 {
		return false
	}
	t.win, _, _ = user.NewProc("CreateWindowExW").Call(0, atom, uintptr(unsafe.Pointer(wide(brand))), 0, 0, 0, 0, 0, 0, 0, i, 0)
	if t.win == 0 {
		return false
	}
	var mask [128]byte
	var img [1024]uint32
	for y := 0; y < 32; y++ {
		for x := 0; x < 32; x++ {
			dx := x - 16
			if dx < 0 {
				dx = -dx
			}
			if (x-16)*(x-16)+(y-16)*(y-16) > 235 {
				mask[y*4+x/8] |= 1 << uint(7-x%8)
				continue
			}
			color := uint32(0xff087f72)
			if y >= 6 && y <= 24 && (dx*2 <= y-1 && dx*2 >= y-8 || y >= 17 && y <= 20 && dx <= 6) {
				color = 0xfff5fffa
			}
			img[(31-y)*32+x] = color
		}
	}
	t.ico, _, _ = user.NewProc("CreateIcon").Call(i, 32, 32, 1, 32, uintptr(unsafe.Pointer(&mask[0])), uintptr(unsafe.Pointer(&img[0])))
	user.NewProc("SetTimer").Call(t.win, 1, 2500, 0)
	return t.notify(0)
}
func (t *Tray) loop() {
	var msg message
	for {
		r, _, _ := user.NewProc("GetMessageW").Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(r) <= 0 {
			break
		}
		user.NewProc("TranslateMessage").Call(uintptr(unsafe.Pointer(&msg)))
		user.NewProc("DispatchMessageW").Call(uintptr(unsafe.Pointer(&msg)))
	}
}

func startup(enabled bool) error {
	path, e := os.Executable()
	if e != nil {
		return errSave
	}
	var h syscall.Handle
	r, _, _ := reg.NewProc("RegCreateKeyExW").Call(uintptr(syscall.HKEY_CURRENT_USER), uintptr(unsafe.Pointer(wide(`Software\Microsoft\Windows\CurrentVersion\Run`))), 0, 0, 0, 2, 0, uintptr(unsafe.Pointer(&h)), 0)
	if r != 0 {
		return errSave
	}
	defer syscall.RegCloseKey(h)
	if enabled {
		value, _ := syscall.UTF16FromString(`"` + path + `" --tray`)
		r, _, _ = reg.NewProc("RegSetValueExW").Call(uintptr(h), uintptr(unsafe.Pointer(wide("AshBillProxy"))), 0, 1, uintptr(unsafe.Pointer(&value[0])), uintptr(len(value)*2))
	} else {
		r, _, _ = reg.NewProc("RegDeleteValueW").Call(uintptr(h), uintptr(unsafe.Pointer(wide("AshBillProxy"))))
		if r == 2 {
			return nil
		}
	}
	if r != 0 {
		return errSave
	}
	return nil
}
