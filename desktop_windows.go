package main

import (
	"bufio"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// Only the window lives in the child. Its stdin belongs to the tray process;
// neither the bearer token nor a control URL appears in the command line.
type desktop struct {
	mu   sync.Mutex
	pipe io.WriteCloser
	link string
}

func (d *desktop) open() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.pipe != nil {
		if _, err := io.WriteString(d.pipe, "focus\n"); err == nil {
			return
		}
		d.pipe.Close()
		d.pipe = nil
	}
	exe, err := os.Executable()
	if err != nil {
		windowFailure()
		return
	}
	cmd := exec.Command(exe, "--desktop")
	in, err := cmd.StdinPipe()
	if err != nil {
		windowFailure()
		return
	}
	if err = cmd.Start(); err != nil {
		in.Close()
		windowFailure()
		return
	}
	d.pipe = in
	if _, err = io.WriteString(in, d.link+"\n"); err != nil {
		in.Close()
	}
	go func() {
		err := cmd.Wait()
		d.mu.Lock()
		current := d.pipe == in
		if current {
			in.Close()
			d.pipe = nil
		}
		d.mu.Unlock()
		if current && err != nil {
			windowFailure()
		}
	}()
}

func windowFailure() { alert("无法打开桌面窗口，请检查 WebView2 运行时") }

func runWindow(root string, hidden bool) error {
	input := bufio.NewScanner(os.Stdin)
	if !input.Scan() || !strings.HasPrefix(input.Text(), "http://127.0.0.1:") {
		return os.ErrInvalid
	}
	app := application.New(application.Options{Name: brand, Windows: application.WindowsOptions{
		WebviewUserDataPath: filepath.Join(root, "WebView2"),
	}})
	win := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: brand, Width: 1440, Height: 900, MinWidth: 720, MinHeight: 540, URL: input.Text(), Hidden: hidden,
	})
	go func() {
		for input.Scan() {
			if input.Text() == "focus" && !hidden {
				if win.IsMinimised() {
					win.UnMinimise()
				}
				win.Show()
				win.Focus()
			}
		}
		app.Quit()
	}()
	return app.Run()
}
