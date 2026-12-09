package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

type Manager struct {
	logs                   *journal
	lab                    *playground
	collect                Collector
	op                     sync.Mutex
	mu                     sync.RWMutex
	root                   string
	cfg                    Config
	core                   *Core
	phase, problem         string
	failed                 []string
	delays                 map[string]int
	misses, retries        int
	nextRefresh, nextRetry time.Time
	ctx                    context.Context
	cancel                 context.CancelFunc
	work                   context.Context // scoped to the owner of op
	interrupt              context.CancelFunc
	stopping               int
	udpRetries             int
	nextUDP, udpStableAt   time.Time
}

var errBusy = errors.New("busy")
var errSave = errors.New("save")
var errPrevious = errors.New("previous")

func newManager(root string) (*Manager, error) {
	if e := os.MkdirAll(root, 0700); e != nil {
		return nil, e
	}
	c, e := loadConfig(filepath.Join(root, "settings.bin"))
	if os.IsNotExist(e) {
		c = defaults()
	} else if e != nil {
		return nil, e
	}
	// Reuse a fresh subscription across restarts. Refresh the batch when
	// its oldest node expires, even if another node was just imported.
	oldest := time.Now()
	for _, node := range c.Nodes {
		if t := time.Unix(node.Updated, 0); t.Before(oldest) {
			oldest = t
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	return &Manager{logs: newJournal(), lab: newPlayground(), root: root, cfg: c, phase: "idle", ctx: ctx, cancel: cancel, delays: map[string]int{},
		nextRefresh: oldest.Add(time.Duration(c.Settings.RefreshHours) * time.Hour)}, nil
}
func (m *Manager) info() (Config, *Core, string) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.cfg, m.core, m.phase
}
func (m *Manager) set(k *Core, phase string) {
	m.logs.add("info", "core", phase, nil)
	m.mu.Lock()
	defer m.mu.Unlock()
	m.core = k
	m.phase = phase
}
func (m *Manager) record(e error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.problem = ""
	if e != nil {
		m.problem = e.Error()
	}
}

// Register cancellation before exposing a busy operation to Stop.
func (m *Manager) begin() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.stopping != 0 || m.ctx.Err() != nil || !m.op.TryLock() {
		return false
	}
	m.work, m.interrupt = context.WithCancel(m.ctx)
	return true
}

func (m *Manager) end() {
	m.mu.Lock()
	m.interrupt()
	m.interrupt = nil
	m.op.Unlock()
	m.mu.Unlock()
}

func (m *Manager) requestStop() {
	m.mu.Lock()
	m.stopping++
	if m.interrupt != nil {
		m.interrupt()
	}
	m.mu.Unlock()
	m.op.Lock()
	m.stop()
	m.record(nil)
	m.op.Unlock()
	m.mu.Lock()
	m.stopping--
	m.mu.Unlock()
}

func (m *Manager) syncUDP(k *Core, s Settings) {
	m.udpRetries = 0
	m.nextUDP = time.Time{}
	m.udpStableAt = time.Time{}
	if !s.UDP {
		k.udp.Swap(nil).stop()
	} else if !k.udp.Load().alive() && k.startUDP(m.work, m.root, s) != nil {
		m.nextUDP = time.Now().Add(3 * time.Second)
	}
}

func (m *Manager) start(c Config) error {
	if len(c.Nodes) == 0 {
		return errNode
	}
	m.set(nil, "recovering")
	plan, e := prepare(m.work, m.root, c)
	var k *Core
	if e == nil {
		k, e = plan.launch(m.work)
	}
	if e != nil {
		m.set(nil, "failed")
		return e
	}
	m.set(k, "running")
	m.syncUDP(k, c.Settings)
	m.misses = 0
	return nil
}
func (m *Manager) stop() {
	_, k, _ := m.info()
	m.set(nil, "stopped")
	k.stop()
	m.misses = 0
	m.retries = 0
}
func (m *Manager) shutdown() { m.cancel(); m.requestStop() }

func coreChanged(a, b Config) bool {
	x, y := a.Settings, b.Settings
	if x.Core != y.Core || x.GeoDir != y.GeoDir || x.Port != y.Port || x.DNSPort != y.DNSPort ||
		x.Rules != y.Rules || a.Selected != b.Selected || len(a.Nodes) != len(b.Nodes) {
		return true
	}
	for i, v := range a.Nodes {
		w := b.Nodes[i]
		if v.Name != w.Name || v.Host != w.Host || v.Port != w.Port || v.Password != w.Password || v.Cipher != w.Cipher {
			return true
		}
	}
	return false
}

// The encrypted snapshot on disk remains unchanged until the new core is ready.
func (m *Manager) apply(c Config) error {
	if e := validate(c); e != nil {
		return e
	}
	old, k, _ := m.info()
	running := k != nil
	if running && len(c.Nodes) == 0 {
		return errNode
	}
	next := k
	restart := running && coreChanged(old, c)
	if restart {
		// The old listeners are ours. Probe all other ports before teardown.
		for _, port := range []int{c.Settings.Port, c.Settings.DNSPort} {
			if port != old.Settings.Port && port != old.Settings.DNSPort && !available(port) {
				return errPort
			}
		}
		plan, e := prepare(m.work, m.root, c)
		if e != nil {
			return e
		}
		if m.work.Err() != nil {
			return errOff
		}
		m.set(nil, "recovering")
		k.stop()
		next, e = plan.launch(m.work)
		if e != nil {
			if m.work.Err() != nil {
				return errOff
			}
			if recovery := m.start(old); recovery != nil {
				return errors.New("restore")
			}
			return e
		}
	}
	startupChanged := c.Settings.AutoStart != old.Settings.AutoStart
	var commitErr error
	if startupChanged {
		commitErr = startup(c.Settings.AutoStart)
	}
	if commitErr == nil {
		commitErr = persist(m.root, c, true)
	}
	if commitErr != nil {
		if startupChanged {
			_ = startup(old.Settings.AutoStart)
		}
		if restart {
			next.stop()
			if m.work.Err() == nil && m.start(old) != nil {
				return errors.New("restore")
			}
		}
		return errSave
	}
	m.mu.Lock()
	m.cfg = c
	if running {
		m.core = next
		m.phase = "running"
	}
	m.delays = map[string]int{}
	m.mu.Unlock()
	if running && (restart || old.Settings.UDP != c.Settings.UDP) {
		m.syncUDP(next, c.Settings)
	}
	m.misses = 0
	m.retries = 0
	return nil
}

func (m *Manager) selectNode(name string, manual bool) error {
	c, k, _ := m.info()
	if c.find(name) < 0 {
		return errNode
	}
	name = c.Nodes[c.find(name)].Name
	if c.Selected == name {
		return nil
	}
	prev := c.Selected
	c.Selected = name
	if k != nil && k.choose(name) != nil {
		return errCore
	}
	if persist(m.root, c, manual) != nil {
		if k != nil && k.choose(prev) != nil {
			m.stop()
			return errors.New("restore")
		}
		return errSave
	}
	m.mu.Lock()
	m.cfg = c
	m.mu.Unlock()
	m.misses = 0
	return nil
}
func (m *Manager) update(input string) error {
	c, _, _ := m.info()
	changed, failed, e := refresh(m.work, c, input)
	if m.work.Err() != nil {
		return errOff
	}
	m.mu.Lock()
	m.failed = failed
	m.mu.Unlock()
	m.nextRefresh = time.Now().Add(time.Duration(c.Settings.RefreshHours) * time.Hour)
	if e != nil {
		return e
	}
	// Refresh of an unchanged key set must not disturb active connections.
	same := len(c.Nodes) == len(changed.Nodes)
	if same {
		for i, n := range changed.Nodes {
			before := c.Nodes[i]
			before.Updated = n.Updated
			if before != n {
				same = false
				break
			}
		}
	}
	if !same {
		return m.apply(changed)
	}
	if persist(m.root, changed, false) != nil {
		return errSave
	}
	m.mu.Lock()
	m.cfg = changed
	m.mu.Unlock()
	return nil
}

type Action struct {
	Op, Name, Keys string
	Settings       Settings
}

func (m *Manager) do(a Action) (failed []string, err error) {
	started := time.Now()
	op := a.Op
	if !validOp(op) {
		op = "unknown"
	}
	m.logs.add("debug", "action", op, dict{"stage": "begin"})
	defer func() {
		d := dict{"ms": time.Since(started).Milliseconds(), "failed": len(failed)}
		if err != nil {
			d["code"] = err.Error()
			m.logs.add("error", "action", op, d)
			return
		}
		m.logs.add("info", "action", op, d)
		m.lab.commit(nil, 0, "")
	}()
	if a.Op == "stopCollect" || a.Op == "clear" {
		m.collect.control(a.Op)
		return nil, nil
	}
	if a.Op == "stop" {
		m.requestStop()
		return nil, nil
	}
	if !m.begin() {
		return nil, errBusy
	}
	defer m.end()
	c, k, _ := m.info()
	var e error
	switch a.Op {
	case "start":
		if k == nil {
			m.retries = 0
			e = m.start(c)
		}
	case "save":
		c.Settings = a.Settings
		e = m.apply(c)
		if e == nil {
			m.nextRefresh = time.Now().Add(time.Duration(c.Settings.RefreshHours) * time.Hour)
		}
	case "rollback":
		prev, err := loadConfig(filepath.Join(m.root, "previous.bin"))
		if err != nil {
			e = errPrevious
		} else {
			e = m.apply(prev)
		}
	case "collect":
		m.collect.control(a.Op)
	case "import":
		if strings.TrimSpace(a.Keys) == "" {
			e = errKey
		} else {
			e = m.update(a.Keys)
		}
	case "importCollected":
		keys := m.collect.take()
		if keys == "" {
			e = errKey
		} else {
			e = m.update(keys)
			if e == nil {
				m.mu.RLock()
				failed := m.failed
				m.mu.RUnlock()
				m.collect.retain(failed)
			}
		}
	case "refresh":
		e = m.update("")
	case "remove":
		i := c.find(a.Name)
		if i < 0 {
			return nil, errNode
		}
		c = c.clone()
		c.Nodes = append(c.Nodes[:i], c.Nodes[i+1:]...)
		if strings.EqualFold(c.Selected, a.Name) {
			c.Selected = ""
			if len(c.Nodes) > 0 {
				c.Selected = c.Nodes[0].Name
			}
		}
		e = m.apply(c)
	case "choose":
		e = m.selectNode(a.Name, true)
	case "measure":
		if !k.alive() {
			return nil, errOff
		}
		if a.Name != "" && c.find(a.Name) < 0 {
			return nil, errNode
		}
		names := []string{}
		for _, n := range c.Nodes {
			if a.Name == "" || a.Name == n.Name {
				names = append(names, n.Name)
			}
		}
		if m.measure(k, names) == "" {
			e = errDelay
		}
	default:
		return nil, errors.New("unknown")
	}
	m.record(e)
	if a.Op == "import" && e == nil {
		return m.failed, nil
	}
	return nil, e
}

func (m *Manager) measure(k *Core, names []string) string {
	times := make([]int, len(names))
	jobs := make(chan int)
	var wg sync.WaitGroup
	for n := 0; n < 4; n++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				if m.work.Err() != nil {
					continue
				}
				times[i] = k.delay(m.work, names[i])
				m.mu.Lock()
				m.delays[names[i]] = times[i]
				m.mu.Unlock()
			}
		}()
	}
	for i := range names {
		jobs <- i
	}
	close(jobs)
	wg.Wait()
	min, best := 1<<30, ""
	for i, d := range times {
		if d > 0 && d < min {
			min, best = d, names[i]
		}
	}
	return best
}
func (m *Manager) health(c Config, k *Core) error {
	if m.measure(k, []string{c.Selected}) != "" {
		m.misses = 0
		return nil
	}
	m.misses++
	if m.misses < 3 {
		return errDelay
	}
	region := strings.ToLower(strings.TrimSpace(c.Settings.Region))
	if region == "" {
		region = strings.ToLower(strings.Fields(c.Selected)[0])
	}
	var nearby, others []string
	for _, s := range c.Nodes {
		if s.Name == c.Selected {
			continue
		}
		if strings.HasPrefix(strings.ToLower(s.Name), region) {
			nearby = append(nearby, s.Name)
		} else {
			others = append(others, s.Name)
		}
	}
	for _, list := range [][]string{nearby, others} {
		if name := m.measure(k, list); name != "" && m.work.Err() == nil {
			return m.selectNode(name, false)
		}
	}
	return errDelay
}

func (m *Manager) watch() {
	tick := time.NewTicker(3 * time.Second)
	defer tick.Stop()
	nextHealth := time.Now().Add(time.Minute)
	for {
		select {
		case <-m.ctx.Done():
			return
		case now := <-tick.C:
			if !m.begin() {
				continue
			}
			c, k, phase := m.info()
			switch {
			case k != nil && !k.alive():
				k.stop()
				m.set(nil, "recovering")
				m.nextRetry = now.Add(3 * time.Second)
				m.record(errCore)
			case phase == "recovering" && now.After(m.nextRetry):
				m.retries++
				e := m.start(c)
				m.record(e)
				if e != nil && m.retries < 3 {
					m.set(nil, "recovering")
					m.nextRetry = now.Add(time.Duration(m.retries*5) * time.Second)
				}
			case k.alive() && k.udp.Load().alive() && m.udpRetries > 0 && now.After(m.udpStableAt):
				m.udpRetries = 0
			case k.alive() && c.Settings.UDP && !k.udp.Load().alive() && m.udpRetries < 3 && now.After(m.nextUDP):
				m.udpRetries++
				if k.startUDP(m.work, m.root, c.Settings) == nil {
					m.nextUDP = time.Time{}
					m.udpStableAt = time.Now().Add(time.Minute)
				} else {
					m.nextUDP = time.Now().Add(time.Duration(m.udpRetries*5) * time.Second)
				}
			case k.alive() && now.After(nextHealth):
				nextHealth = now.Add(time.Minute)
				if e := m.health(c, k); e != nil {
					m.record(e)
				} else {
					m.mu.Lock()
					if m.problem == "delay" {
						m.problem = ""
					}
					m.retries = 0
					m.mu.Unlock()
				}
			case k.alive() && now.After(m.nextRefresh):
				m.record(m.update(""))
			}
			m.end()
		}
	}
}

type PublicNode struct {
	Name    string
	Updated int64
	Delay   int
}
type Status struct {
	Pending                  []string
	Seconds                  int64
	Phase, Problem, Selected string
	Failed                   []string
	Nodes                    []PublicNode
	Settings                 Settings
	UDP, CanRollback         bool
	Snapshot                 Snapshot
}

func (m *Manager) status(live bool) Status {
	m.mu.RLock()
	k, c := m.core, m.cfg
	s := Status{Phase: m.phase, Problem: m.problem, Selected: c.Selected, Settings: c.Settings, Failed: m.failed, UDP: k.alive() && k.udp.Load().alive()}
	if k.alive() && c.Settings.UDP && !s.UDP && s.Problem == "" {
		s.Problem = "udp"
	}
	for _, v := range c.Nodes {
		s.Nodes = append(s.Nodes, PublicNode{v.Name, v.Updated, m.delays[v.Name]})
	}
	m.mu.RUnlock()
	_, e := os.Stat(filepath.Join(m.root, "previous.bin"))
	s.CanRollback = e == nil
	s.Pending, s.Seconds = m.collect.pending()
	if live && k.alive() {
		snap, e := k.snapshot()
		if e != nil {
			s.Problem = "core"
		} else {
			sort.SliceStable(snap.Connections, func(i, j int) bool {
				a, b := snap.Connections[i], snap.Connections[j]
				return a.Upload+a.Download > b.Upload+b.Download
			})
			for i := range snap.Connections {
				p := &snap.Connections[i].Metadata
				p.Process = processLabel(p.Process)
			}
			s.Snapshot = snap
		}
	}
	return s
}
