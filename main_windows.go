package main

import (
	"crypto/subtle"
	"embed"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

//go:embed web/*
var assets embed.FS

const brand = "Kirikae Proxy"

func localAPI(m *Manager, l net.Listener, exit func()) (*http.Server, string) {
	origin := "http://" + l.Addr().String()
	auth := token()
	mux := http.NewServeMux()
	files := http.FileServer(http.FS(assets))
	mux.Handle("/web/", files)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+auth)) != 1 {
			http.Error(w, "", 403)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		enc := json.NewEncoder(w)
		if r.Method == "GET" && r.URL.Path == "/api/status" {
			enc.Encode(m.status(r.URL.Query().Get("live") == "1"))
			return
		}
		if r.Method != "POST" || r.URL.Path != "/api/action" || r.Header.Get("Origin") != origin || r.Header.Get("Content-Type") != "application/json" {
			http.Error(w, "", 403)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 768<<10)
		var a Action
		dec := json.NewDecoder(r.Body)
		dec.DisallowUnknownFields()
		if dec.Decode(&a) != nil || dec.Decode(new(any)) != io.EOF {
			http.Error(w, "", 400)
			return
		}
		if a.Op == "quit" {
			enc.Encode(dict{"ok": true})
			go exit()
			return
		}
		failed, e := m.do(a)
		if e != nil {
			enc.Encode(dict{"error": e.Error()})
			return
		}
		enc.Encode(dict{"ok": true, "failed": failed})
	})
	srv := &http.Server{ReadHeaderTimeout: 4 * time.Second, ReadTimeout: 8 * time.Second, IdleTimeout: 20 * time.Second, MaxHeaderBytes: 16384,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Host != l.Addr().String() || r.Header.Get("Origin") != "" && r.Header.Get("Origin") != origin {
				http.Error(w, "", 403)
				return
			}
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("Content-Security-Policy", "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
			mux.ServeHTTP(w, r)
		})}
	return srv, origin + "/web/#" + auth
}

func main() {
	runtime.LockOSThread()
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
	base, e := os.UserConfigDir()
	if local := os.Getenv("LOCALAPPDATA"); local != "" {
		base = local
		e = nil
	}
	if e != nil {
		return
	}
	m, e := newManager(filepath.Join(base, "AshBillProxy"))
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
	srv, link := localAPI(m, l, t.close)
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
