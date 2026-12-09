// Package rulelab evaluates a routing graph against supplied connection metadata.
// It never opens connections, resolves names or reads a machine's configuration.
package rulelab

import (
	"fmt"
	"net/netip"
	"strings"
)

type Connection struct {
	Process string `json:"process"`
	Host    string `json:"host"`
	IP      string `json:"ip"`
	Country string `json:"country"` // supplied by a fixture or a future GeoIP lookup
}

type Rule struct {
	ID    string `json:"id"`
	Kind  string `json:"kind"`
	Value string `json:"value"`
	Yes   string `json:"yes"`
	No    string `json:"no"`
}

type Step struct {
	ID  string `json:"id"`
	Hit bool   `json:"hit"`
}

type Trace struct {
	Steps  []Step `json:"steps"`
	Action string `json:"action"`
}

type node struct {
	Rule
	match func(Connection) bool
}

type Graph struct {
	entry string
	nodes map[string]node
}

func terminal(id string) bool {
	return id == "direct" || id == "proxy" || id == "reject"
}

func Compile(rules []Rule) (*Graph, error) {
	if len(rules) == 0 {
		return nil, fmt.Errorf("missing entry")
	}
	return CompileFrom(rules, rules[0].ID)
}

func CompileFrom(rules []Rule, entry string) (*Graph, error) {
	g := &Graph{entry: entry, nodes: make(map[string]node, len(rules))}
	for _, r := range rules {
		if _, ok := g.nodes[r.ID]; ok || r.ID == "" || terminal(r.ID) {
			return nil, fmt.Errorf("invalid rule id %q", r.ID)
		}
		fn := predicate(r.Kind, strings.TrimSpace(r.Value))
		if fn == nil {
			return nil, fmt.Errorf("invalid condition on %s", r.ID)
		}
		g.nodes[r.ID] = node{r, fn}
	}
	// Check both branches, including rules outside the current trace.
	visiting, done := map[string]bool{}, map[string]bool{}
	var visit func(string) error
	visit = func(id string) error {
		if terminal(id) || done[id] {
			return nil
		}
		n, ok := g.nodes[id]
		if !ok {
			return fmt.Errorf("unknown target %q", id)
		}
		if visiting[id] {
			return fmt.Errorf("cycle through %s", id)
		}
		visiting[id] = true
		if err := visit(n.Yes); err != nil {
			return err
		}
		if err := visit(n.No); err != nil {
			return err
		}
		done[id] = true
		return nil
	}
	if err := visit(entry); err != nil {
		return nil, err
	}
	for _, r := range rules {
		if err := visit(r.ID); err != nil {
			return nil, err
		}
	}
	return g, nil
}

func predicate(kind, v string) func(Connection) bool {
	if v == "" {
		return nil
	}
	switch kind {
	case "process":
		if strings.ContainsAny(v, "/\\:*?\"<>|") {
			return nil
		}
		return func(c Connection) bool {
			return strings.EqualFold(c.Process[strings.LastIndexAny(c.Process, "/\\")+1:], v)
		}
	case "suffix":
		suffix := strings.ToLower(strings.TrimSuffix(v, "."))
		if len(suffix) > 253 {
			return nil
		}
		for _, label := range strings.Split(suffix, ".") {
			if len(label) == 0 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
				return nil
			}
			for _, r := range label {
				if !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-') {
					return nil
				}
			}
		}
		return func(c Connection) bool {
			host := strings.ToLower(strings.TrimSuffix(c.Host, "."))
			return host == suffix || strings.HasSuffix(host, "."+suffix)
		}
	case "cidr":
		p, err := netip.ParsePrefix(v)
		if err != nil {
			return nil
		}
		return func(c Connection) bool {
			ip, err := netip.ParseAddr(c.IP)
			return err == nil && p.Contains(ip)
		}
	case "geo":
		code := strings.ToUpper(v)
		if len(code) != 2 || code[0] < 'A' || code[0] > 'Z' || code[1] < 'A' || code[1] > 'Z' {
			return nil
		}
		return func(c Connection) bool { return strings.EqualFold(c.Country, code) }
	}
	return nil
}

func (g *Graph) Evaluate(c Connection) Trace {
	var t Trace
	id := g.entry
	for !terminal(id) {
		n := g.nodes[id]
		hit := n.match(c)
		t.Steps = append(t.Steps, Step{id, hit})
		id = n.No
		if hit {
			id = n.Yes
		}
	}
	t.Action = id
	return t
}
