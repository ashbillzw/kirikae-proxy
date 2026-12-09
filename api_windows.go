package main

import (
	"crypto/subtle"
	_ "embed"
	"encoding/json"
	"io"
	lab "local/proxydesk/rule-lab"
	"net"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

//go:embed openapi.json
var spec []byte

func validOp(s string) bool {
	switch s {
	case "start", "stop", "save", "rollback", "collect", "stopCollect", "clear", "import", "importCollected", "refresh", "remove", "choose", "measure", "quit":
		return true
	}
	return false
}
func reply(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, code int, msg string) { reply(w, code, dict{"error": msg}) }
func body(w http.ResponseWriter, r *http.Request, v any) bool {
	if strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]) != "application/json" {
		fail(w, 415, "content_type")
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 768<<10))
	dec.DisallowUnknownFields()
	if dec.Decode(v) != nil || dec.Decode(new(any)) != io.EOF {
		fail(w, 400, "invalid_json")
		return false
	}
	return true
}
func localAPI(m *Manager, l net.Listener, exit func()) (*http.Server, string, error) {
	origin := "http://" + l.Addr().String()
	auth := token()
	data, _ := json.Marshal(dict{"origin": origin, "token": auth})
	protected, err := dpapi(data, false)
	if err != nil {
		return nil, "", err
	}
	if err = atomicFile(filepath.Join(m.root, "api.bin"), protected); err != nil {
		return nil, "", err
	}
	routes := http.NewServeMux()
	routes.HandleFunc("GET /api/v1/openapi.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write(spec)
	})
	status := func(w http.ResponseWriter, r *http.Request) {
		reply(w, 200, m.status(r.URL.Query().Get("live") == "1"))
	}
	action := func(w http.ResponseWriter, r *http.Request) {
		var a Action
		if !body(w, r, &a) {
			return
		}
		if !validOp(a.Op) {
			fail(w, 400, "unknown")
			return
		}
		if a.Op == "quit" {
			reply(w, 200, dict{"ok": true})
			if f, ok := w.(http.Flusher); ok {
				f.Flush()
			}
			go exit()
			return
		}
		failed, err := m.do(a)
		if err != nil {
			code := 422
			if err == errBusy {
				code = 409
			}
			if r.URL.Path == "/api/action" {
				code = 200
			}
			fail(w, code, err.Error())
			return
		}
		reply(w, 200, dict{"ok": true, "failed": failed})
	}
	routes.HandleFunc("GET /api/status", status)
	routes.HandleFunc("POST /api/action", action)
	routes.HandleFunc("GET /api/v1/status", status)
	routes.HandleFunc("POST /api/v1/action", action)
	routes.HandleFunc("POST /api/v1/settings/validate", func(w http.ResponseWriter, r *http.Request) {
		var s Settings
		if !body(w, r, &s) {
			return
		}
		c, _, _ := m.info()
		c.Settings = s
		if err := validate(c); err != nil {
			fail(w, 422, err.Error())
			return
		}
		reply(w, 200, dict{"ok": true})
	})
	routes.HandleFunc("GET /api/v1/graph", func(w http.ResponseWriter, r *http.Request) {
		s, ch := m.lab.snapshot()
		if value := r.URL.Query().Get("after"); value != "" {
			n, e := strconv.ParseUint(value, 10, 64)
			if e != nil {
				fail(w, 400, "invalid_cursor")
				return
			}
			if s.Revision == n {
				select {
				case <-ch:
					s, _ = m.lab.snapshot()
				case <-time.After(18 * time.Second):
					w.WriteHeader(204)
					return
				case <-r.Context().Done():
					return
				}
			}
		}
		reply(w, 200, s)
	})
	for _, method := range []string{"PUT", "PATCH"} {
		routes.HandleFunc(method+" /api/v1/graph", func(w http.ResponseWriter, r *http.Request) {
			s, _ := m.lab.snapshot()
			rev, e := strconv.ParseUint(r.Header.Get("If-Match"), 10, 64)
			if e != nil {
				fail(w, 428, "revision_required")
				return
			}
			if s.Revision != rev {
				reply(w, 409, dict{"error": "conflict", "revision": s.Revision})
				return
			}
			var g diagram
			if r.Method == "PUT" {
				if !body(w, r, &g) {
					return
				}
			} else {
				var delta graphPatch
				if !body(w, r, &delta) {
					return
				}
				g, e = delta.apply(s.Graph)
				if e != nil {
					fail(w, 422, e.Error())
					return
				}
			}
			if _, e = g.compile(); e != nil {
				reply(w, 422, dict{"error": "invalid_graph", "detail": e.Error()})
				return
			}
			client := r.Header.Get("X-Client-Id")
			if len(client) > 64 {
				fail(w, 400, "invalid_client")
				return
			}
			state, ok := m.lab.commit(&g, rev, client)
			if !ok {
				reply(w, 409, dict{"error": "conflict", "revision": state.Revision})
				return
			}
			m.logs.add("info", "graph", "commit", dict{"revision": state.Revision, "method": r.Method})
			reply(w, 200, state)
		})
	}
	routes.HandleFunc("GET /api/v1/samples", func(w http.ResponseWriter, r *http.Request) { reply(w, 200, m.lab.samples) })
	routes.HandleFunc("POST /api/v1/evaluate", func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			Graph       *diagram         `json:"graph"`
			Connections []lab.Connection `json:"connections"`
		}
		if !body(w, r, &input) {
			return
		}
		s, _ := m.lab.snapshot()
		if input.Graph != nil {
			s.Graph = *input.Graph
		}
		if input.Connections == nil {
			input.Connections = m.lab.samples
		}
		if len(input.Connections) > 1024 {
			fail(w, 422, "too_many_connections")
			return
		}
		graph, err := s.Graph.compile()
		if err != nil {
			reply(w, 422, dict{"error": "invalid_graph", "detail": err.Error()})
			return
		}
		traces := make([]lab.Trace, len(input.Connections))
		for i, c := range input.Connections {
			t := graph.Evaluate(c)
			if t.Steps == nil {
				t.Steps = []lab.Step{}
			}
			traces[i] = t
			m.logs.add("trace", "graph", "evaluate", dict{"index": i, "action": t.Action, "steps": t.Steps, "revision": s.Revision})
		}
		reply(w, 200, dict{"revision": s.Revision, "traces": traces, "draft": input.Graph != nil})
	})
	routes.HandleFunc("GET /api/v1/logs/config", func(w http.ResponseWriter, r *http.Request) { reply(w, 200, m.logs.settings()) })
	routes.HandleFunc("PUT /api/v1/logs/config", func(w http.ResponseWriter, r *http.Request) {
		var p logPolicy
		if !body(w, r, &p) {
			return
		}
		if !m.logs.configure(p) {
			fail(w, 422, "invalid_policy")
			return
		}
		m.lab.commit(nil, 0, "")
		reply(w, 200, p)
	})
	routes.HandleFunc("GET /api/v1/logs", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		cursor := q.Get("after")
		if cursor == "" {
			cursor = "0"
		}
		n, e := strconv.ParseUint(cursor, 10, 64)
		limit := 100
		if e == nil && q.Has("limit") {
			limit, e = strconv.Atoi(q.Get("limit"))
		}
		level := q.Get("level")
		if e != nil || limit < 1 || limit > 1000 || (level != "" && levels[level] == 0) {
			fail(w, 400, "invalid_filter")
			return
		}
		reply(w, 200, m.logs.read(n, limit, q.Get("topic"), level))
	})
	files := http.FileServer(http.FS(assets))
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		if r.Host != l.Addr().String() || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != origin) {
			fail(w, 403, "origin")
			return
		}
		if strings.HasPrefix(r.URL.Path, "/web/") || strings.HasPrefix(r.URL.Path, "/rule-lab/") {
			files.ServeHTTP(w, r)
			return
		}
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+auth)) != 1 {
			fail(w, 403, "session")
			return
		}
		start := time.Now()
		routes.ServeHTTP(w, r)
		if r.Pattern != "" && !strings.Contains(r.Pattern, "/logs") {
			m.logs.add("debug", "api", r.Pattern, dict{"ms": time.Since(start).Milliseconds()})
		}
	})
	m.logs.add("info", "service", "ready", nil)
	return &http.Server{Handler: handler, ReadHeaderTimeout: 4 * time.Second, ReadTimeout: 8 * time.Second, WriteTimeout: 2 * time.Minute, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16384}, origin + "/web/#" + auth, nil
}
