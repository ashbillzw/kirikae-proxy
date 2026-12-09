package main

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"sync"

	lab "local/proxydesk/rule-lab"
)

//go:embed rule-lab/fixtures.json
var fixtures []byte

type box struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}
type diagram struct {
	Start     string            `json:"start"`
	Fallback  string            `json:"fallback"`
	Rules     []lab.Rule        `json:"rules"`
	Joints    map[string]string `json:"joints"`
	Positions map[string]box    `json:"positions"`
	Portrait  map[string]box    `json:"portrait"`
}
type graphState struct {
	Revision uint64  `json:"revision"`
	Graph    diagram `json:"graph"`
	Client   string  `json:"client,omitempty"`
}
type playground struct {
	mu      sync.Mutex
	current graphState
	changed chan struct{}
	samples []lab.Connection
}

func newPlayground() *playground {
	var seed struct {
		Initial diagram
		Samples []lab.Connection
	}
	if err := json.Unmarshal(fixtures, &seed); err != nil {
		panic(err)
	}
	return &playground{current: graphState{Revision: 1, Graph: seed.Initial}, changed: make(chan struct{}), samples: seed.Samples}
}
func (p *playground) snapshot() (graphState, <-chan struct{}) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.current, p.changed
}
func (p *playground) commit(g *diagram, expected uint64, client string) (graphState, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if g != nil {
		if expected != p.current.Revision {
			return p.current, false
		}
		p.current.Graph = *g
	}
	p.current.Revision++
	p.current.Client = client
	close(p.changed)
	p.changed = make(chan struct{})
	return p.current, true
}

var jointID = regexp.MustCompile("^joint[1-9][0-9]{0,8}$")

func (g diagram) compile() (*lab.Graph, error) {
	ids := map[string]bool{"entry": true, "app": true, "region": true, "host": true, "proxy": true, "reject": true, "direct": true}
	if len(g.Rules) != 3 || len(g.Joints) > 256 || g.Joints == nil || (g.Fallback != "direct" && g.Fallback != "proxy" && g.Fallback != "reject") {
		return nil, errors.New("invalid_graph")
	}
	for id := range g.Joints {
		if !jointID.MatchString(id) {
			return nil, errors.New("invalid_joint")
		}
		ids[id] = true
	}
	for _, layout := range []map[string]box{g.Positions, g.Portrait} {
		if len(layout) != len(ids) {
			return nil, errors.New("invalid_layout")
		}
		for id, b := range layout {
			if !ids[id] || math.Abs(b.X) > 1e6 || math.Abs(b.Y) > 1e6 || b.W < 10 || b.H < 10 || b.W > 1000 || b.H > 1000 {
				return nil, errors.New("invalid_layout")
			}
		}
	}
	// Collapse only reroutes. CompileFrom still checks every rule, even unreachable branches.
	resolved := map[string]string{"": g.Fallback}
	visiting := map[string]bool{}
	var resolve func(string) (string, error)
	resolve = func(id string) (string, error) {
		if dest, ok := resolved[id]; ok {
			return dest, nil
		}
		next, joint := g.Joints[id]
		if !joint {
			if !ids[id] || id == "entry" {
				return "", errors.New("invalid_target")
			}
			return id, nil
		}
		if visiting[id] {
			return "", fmt.Errorf("cycle through %s", id)
		}
		visiting[id] = true
		dest, err := resolve(next)
		delete(visiting, id)
		resolved[id] = dest
		return dest, err
	}
	for id := range g.Joints {
		if _, err := resolve(id); err != nil {
			return nil, err
		}
	}
	start, err := resolve(g.Start)
	if err != nil {
		return nil, err
	}
	rules := append([]lab.Rule(nil), g.Rules...)
	for i := range rules {
		r := &rules[i]
		if (r.ID != "app" && r.ID != "host" && r.ID != "region") || len([]rune(r.Value)) > 255 {
			return nil, errors.New("invalid_rule")
		}
		if r.Yes, err = resolve(r.Yes); err != nil {
			return nil, err
		}
		if r.No, err = resolve(r.No); err != nil {
			return nil, err
		}
	}
	return lab.CompileFrom(rules, start)
}

// Sparse edits are keyed by stable IDs, never by array position.
type graphPatch struct {
	Start    *string                                           `json:"start"`
	Fallback *string                                           `json:"fallback"`
	Rules    map[string]struct{ Kind, Value, Yes, No *string } `json:"rules"`
}

func (p graphPatch) apply(base diagram) (diagram, error) {
	if p.Start != nil {
		base.Start = *p.Start
	}
	if p.Fallback != nil {
		base.Fallback = *p.Fallback
	}
	base.Rules = append([]lab.Rule(nil), base.Rules...)
	for id, delta := range p.Rules {
		found := false
		for i := range base.Rules {
			r := &base.Rules[i]
			if r.ID != id {
				continue
			}
			found = true
			if delta.Kind != nil {
				r.Kind = *delta.Kind
			}
			if delta.Value != nil {
				r.Value = *delta.Value
			}
			if delta.Yes != nil {
				r.Yes = *delta.Yes
			}
			if delta.No != nil {
				r.No = *delta.No
			}
		}
		if !found {
			return base, errors.New("invalid_rule")
		}
	}
	return base, nil
}
