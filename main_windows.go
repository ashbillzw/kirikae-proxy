package main

import (
	"embed"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"
)

//go:embed web/* rule-lab/index.html rule-lab/style.css rule-lab/app.js rule-lab/flow.js rule-lab/sync.js rule-lab/generated/runtime.js
var assets embed.FS

const brand = "Kirikae Proxy"

func main() {
	runtime.LockOSThread()
	base, e := os.UserConfigDir()
	if local := os.Getenv("LOCALAPPDATA"); local != "" {
		base = local
		e = nil
	}
	if e != nil {
		return
	}

	root := filepath.Join(base, "AshBillProxy")
	if len(os.Args) > 1 && os.Args[1] == "--desktop" {
		if runWindow(root, false) != nil {
			os.Exit(1)
		}
		return
	}
	if runtime.GOARCH != "amd64" {
		return
	}
	handle, _, last := kernel.NewProc("CreateMutexW").Call(0, 0, uintptr(unsafe.Pointer(wide(`Local\AshBillProxyDesktop-v1`))))
	if handle == 0 || last == syscall.Errno(183) {
		return
	}
	defer syscall.CloseHandle(syscall.Handle(handle))
	if guardChildren() != nil {
		alert("无法建立进程守护")
		return
	}
	m, e := newManager(root)
	if e != nil {
		alert("无法读取本机加密配置")
		return
	}
	defer m.shutdown()
	l, e := net.Listen("tcp4", loop(0))
	if e != nil {
		alert("无法打开本地管理端口")
		return
	}
	t := &Tray{manager: m}
	if !t.create() {
		l.Close()
		alert("无法创建托盘图标")
		return
	}
	defer t.remove()
	srv, link, e := localAPI(m, l, t.close)
	if e != nil {
		l.Close()
		alert("无法打开本地管理端口")
		return
	}
	defer os.Remove(filepath.Join(root, "api.bin"))
	if len(os.Args) > 1 && os.Args[1] == "--playground" {
		link = strings.Replace(link, "/web/#", "/rule-lab/#", 1)
	}
	t.link = link
	autoCore := m.cfg.Settings.AutoCore
	go func() {
		if err := srv.Serve(l); err != nil && err != http.ErrServerClosed {
			t.close()
		}
	}()
	defer srv.Close()
	go m.watch()
	go m.collect.run(m)
	if autoCore {
		go m.do(Action{Op: "start"})
	}
	if len(os.Args) < 2 || !strings.EqualFold(os.Args[1], "--tray") {
		t.open()
	}
	t.loop()
}

func textError(s string) string { return fmt.Sprintf("操作失败 · %s", s) }
