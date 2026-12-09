package main

import (
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

type Collector struct {
	sync.Mutex
	until time.Time
	seq   uintptr
	keys  []string
	names []string
}

func (c *Collector) active() bool { c.Lock(); defer c.Unlock(); return time.Now().Before(c.until) }
func (c *Collector) count() int   { c.Lock(); defer c.Unlock(); return len(c.keys) }
func (c *Collector) control(op string) {
	c.Lock()
	defer c.Unlock()
	c.until = time.Time{}
	switch op {
	case "collect":
		c.seq, _, _ = user.NewProc("GetClipboardSequenceNumber").Call()
		c.until = time.Now().Add(3 * time.Minute)
	case "clear":
		c.keys = nil
		c.names = nil
	}
}
func (c *Collector) pending() ([]string, int64) {
	c.Lock()
	defer c.Unlock()
	left := int64(time.Until(c.until).Seconds())
	if left < 0 {
		left = 0
	}
	return append([]string(nil), c.names...), left
}
func (c *Collector) take() string {
	c.Lock()
	defer c.Unlock()
	c.until = time.Time{}
	return strings.Join(c.keys, "\n")
}
func (c *Collector) retain(failed []string) {
	c.Lock()
	defer c.Unlock()
	failedSet := map[string]bool{}
	for _, s := range failed {
		failedSet[s] = true
	}
	var keys, names []string
	for i, n := range c.names {
		if failedSet[n] {
			keys = append(keys, c.keys[i])
			names = append(names, n)
		}
	}
	c.names = names
	c.keys = keys
}
func (c *Collector) run(m *Manager) {
	ticker := time.NewTicker(160 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-m.ctx.Done():
			c.control("clear")
			return
		case <-ticker.C:
			if c.active() {
				c.poll()
			}
		}
	}
}
func (c *Collector) poll() {
	c.Lock()
	defer c.Unlock()
	if !time.Now().Before(c.until) || len(c.keys) >= 128 {
		return
	}
	seq, _, _ := user.NewProc("GetClipboardSequenceNumber").Call()
	if seq == 0 || seq == c.seq {
		return
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	opened, _, _ := user.NewProc("OpenClipboard").Call(0)
	if opened == 0 {
		return
	}
	defer user.NewProc("CloseClipboard").Call()
	c.seq = seq
	h, _, _ := user.NewProc("GetClipboardData").Call(13)
	if h == 0 {
		return
	}
	size, _, _ := kernel.NewProc("GlobalSize").Call(h)
	if size < 20 || size > 16384 {
		return
	}
	ptr, _, _ := kernel.NewProc("GlobalLock").Call(h)
	if ptr == 0 {
		return
	}
	defer kernel.NewProc("GlobalUnlock").Call(h)
	chars := unsafe.Slice((*uint16)(unsafe.Pointer(ptr)), int(size/2))
	for i, v := range "ssconf://" {
		if uint16(v) != chars[i] {
			return
		}
	}
	key := strings.TrimSpace(syscall.UTF16ToString(chars))
	_, name, err := parseKey(key)
	if err != nil {
		return
	}
	for i, n := range c.names {
		if strings.EqualFold(n, name) {
			c.keys[i] = key
			return
		}
	}
	c.keys = append(c.keys, key)
	c.names = append(c.names, name)
}
