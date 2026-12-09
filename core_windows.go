package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
)

func loop(port int) string { return "127.0.0.1:" + strconv.Itoa(port) }

var errCore = errors.New("core")
var errPort = errors.New("port")
var errUDP = errors.New("udp")
var errCheck = errors.New("check")
var errDelay = errors.New("delay")
var errOff = errors.New("off")

type child struct {
	cmd  *exec.Cmd
	done chan struct{}
}

func startChild(exe, dir string, input []byte, args ...string) (*child, error) {
	cmd := exec.Command(exe, args...)
	cmd.Dir = dir
	cmd.Stdin = bytes.NewReader(input)
	// Mihomo honours environment overrides even with -f - (including
	// controller, secret, config and shell hooks). Never inherit them.
	cmd.Env = []string{}
	for _, v := range os.Environ() {
		key, _, _ := strings.Cut(v, "=")
		key = strings.ToUpper(key)
		if !strings.HasPrefix(key, "CLASH_") && !strings.HasPrefix(key, "MIHOMO_") {
			cmd.Env = append(cmd.Env, v)
		}
	}
	const flags = 0x08000000 | 0x00000004 // CREATE_NO_WINDOW | CREATE_SUSPENDED
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: flags}
	if err := cmd.Start(); err != nil {
		return nil, errCore
	}
	if attachAndResume(uint32(cmd.Process.Pid)) != nil {
		cmd.Process.Kill()
		cmd.Wait()
		return nil, errCore
	}
	p := &child{cmd, make(chan struct{})}
	go func() { cmd.Wait(); close(p.done) }()
	return p, nil
}
func (p *child) alive() bool {
	if p == nil {
		return false
	}
	select {
	case <-p.done:
		return false
	default:
		return true
	}
}
func (p *child) stop() {
	if p != nil && p.alive() {
		p.cmd.Process.Kill()
		<-p.done
	}
}

type Core struct {
	proc            *child
	udp             atomic.Pointer[child]
	address, secret string
	client          *http.Client
}

func (k *Core) alive() bool { return k != nil && k.proc.alive() }
func (k *Core) stop() {
	if k == nil {
		return
	}
	k.udp.Swap(nil).stop()
	k.proc.stop()
	k.client.CloseIdleConnections()
}

func (k *Core) api(ctx context.Context, method, path string, body, out any) error {
	var data []byte
	if body != nil {
		data, _ = json.Marshal(body)
	}
	req, e := http.NewRequestWithContext(ctx, method, "http://"+k.address+path, bytes.NewReader(data))
	if e != nil {
		return errCore
	}
	req.Header.Set("Authorization", "Bearer "+k.secret)
	req.Header.Set("Content-Type", "application/json")
	r, e := k.client.Do(req)
	if e != nil {
		return errCore
	}
	defer r.Body.Close()
	if r.StatusCode < 200 || r.StatusCode >= 300 {
		return errCore
	}
	if out != nil && json.NewDecoder(io.LimitReader(r.Body, 16<<20)).Decode(out) != nil {
		return errCore
	}
	return nil
}
func (k *Core) choose(name string) error {
	return k.api(context.Background(), "PUT", "/proxies/"+group, dict{"name": name}, nil)
}
func (k *Core) delay(ctx context.Context, name string) int {
	var d struct{ Delay int }
	if k.api(ctx, "GET", "/proxies/"+url.PathEscape(name)+"/delay?timeout=5000&url=https%3A%2F%2Fwww.gstatic.com%2Fgenerate_204", nil, &d) != nil || d.Delay <= 0 {
		return -1
	}
	return d.Delay
}

type Conn struct {
	Metadata          struct{ Network, Host, DestinationIP, DestinationPort, Process string }
	Chains            []string
	Rule, RulePayload string
	Upload, Download  int64
}
type Snapshot struct {
	UploadTotal, DownloadTotal int64
	Connections                []Conn
}

func (k *Core) snapshot() (Snapshot, error) {
	var s Snapshot
	e := k.api(context.Background(), "GET", "/connections", nil, &s)
	return s, e
}

type candidate struct {
	cfg   Config
	core  *Core
	input []byte
	dir   string
}

func prepare(parent context.Context, root string, c Config) (*candidate, error) {
	if e := validate(c); e != nil {
		return nil, e
	}
	dir := filepath.Join(root, "core")
	if os.MkdirAll(dir, 0700) != nil {
		return nil, errFiles
	}
	if e := prepareFiles(c.Settings, dir); e != nil {
		return nil, e
	}
	l, e := net.Listen("tcp4", loop(0))
	if e != nil {
		return nil, errPort
	}
	addr := l.Addr().String()
	l.Close()
	k := &Core{address: addr, secret: token(), client: &http.Client{
		Transport: &http.Transport{MaxIdleConnsPerHost: 6}, Timeout: 7 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	b, e := coreConfig(c, addr, k.secret)
	if e != nil {
		return nil, e
	}
	ctx, cancel := context.WithTimeout(parent, 20*time.Second)
	defer cancel()
	check, e := startChild(c.Settings.Core, dir, b, "-t", "-d", dir, "-f", "-")
	if e != nil {
		return nil, errCheck
	}
	select {
	case <-ctx.Done():
		check.stop()
		return nil, errCheck
	case <-check.done:
		if check.cmd.ProcessState == nil || !check.cmd.ProcessState.Success() {
			return nil, errCheck
		}
	}
	return &candidate{c, k, b, dir}, nil
}
func available(port int) bool {
	t, e := net.Listen("tcp4", loop(port))
	if e != nil {
		return false
	}
	defer t.Close()
	u, e := net.ListenPacket("udp4", loop(port))
	if e != nil {
		return false
	}
	u.Close()
	return true
}
func (c *candidate) launch(ctx context.Context) (*Core, error) {
	s := c.cfg.Settings
	k := c.core
	if !available(s.Port) || !available(s.DNSPort) {
		return nil, errPort
	}
	var e error
	k.proc, e = startChild(s.Core, c.dir, c.input, "-d", c.dir, "-f", "-")
	if e != nil {
		return nil, e
	}
	ready := false
	for i := 0; i < 100 && k.proc.alive() && ctx.Err() == nil; i++ {
		time.Sleep(100 * time.Millisecond)
		var current struct{ Now string }
		if k.api(ctx, "GET", "/proxies/"+group, nil, &current) != nil || current.Now == "" {
			continue
		}
		if current.Now != c.cfg.Selected && k.choose(c.cfg.Selected) != nil {
			break
		}
		conn, err := net.DialTimeout("tcp4", loop(s.Port), 250*time.Millisecond)
		if err != nil {
			continue
		}
		conn.Close()
		dns, err := net.DialTimeout("tcp4", loop(s.DNSPort), 250*time.Millisecond)
		if err != nil {
			continue
		}
		dns.Close()
		ready = true
		break
	}
	if !ready {
		k.stop()
		return nil, errCore
	}
	return k, nil
}

func (k *Core) startUDP(ctx context.Context, root string, s Settings) error {
	dir := filepath.Join(root, "udp")
	exe := filepath.Join(dir, "ProxiFyre.exe")
	if st, err := os.Stat(exe); err != nil || !st.Mode().IsRegular() || ctx.Err() != nil {
		return errUDP
	}
	app, err := os.Executable()
	if err != nil || !k.alive() {
		return errUDP
	}
	cfgPath := filepath.Join(dir, "app-config.json")
	cfg := udpConfig(s, app)
	prior, err := os.ReadFile(cfgPath)
	if err != nil && !os.IsNotExist(err) {
		return errUDP
	}
	if !bytes.Equal(prior, cfg) {
		if err == nil && atomicFile(cfgPath+".bak", prior) != nil {
			return errUDP
		}
		if atomicFile(cfgPath, cfg) != nil {
			return errUDP
		}
	}
	p, err := startChild(exe, dir, nil, "--allow-not-admin")
	if err != nil {
		return errUDP
	}
	select {
	case <-ctx.Done():
		p.stop()
		return errOff
	case <-p.done:
		return errUDP
	case <-time.After(1800 * time.Millisecond):
		k.udp.Store(p)
		return nil
	}
}

func processLabel(p string) string {
	switch strings.ToLower(filepath.Base(p)) {
	case "proxifier.exe", "proxifyre.exe", "socksredirector.exe", "mihomo.exe", "":
		return ""
	}
	return filepath.Base(p)
}
