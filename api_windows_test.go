package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testService(t *testing.T, wrap ...func(http.Handler) http.Handler) (*http.Server, string) {
	t.Helper()
	profile := t.TempDir()
	t.Setenv("KIRIKAE_TEST_PROFILE", profile)
	m, err := newManager(profile)
	if err != nil {
		t.Fatal(err)
	}
	l, err := net.Listen("tcp4", loop(0))
	if err != nil {
		t.Fatal(err)
	}
	srv, link, err := localAPI(m, l, func() {})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close(); l.Close(); m.shutdown() })
	for _, fn := range wrap {
		srv.Handler = fn(srv.Handler)
	}
	go srv.Serve(l)
	return srv, link
}
func TestAgentClient(t *testing.T) {
	testService(t)
	cmd := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `
 $ErrorActionPreference='Stop'
 $api=@{ProfileDir=$env:KIRIKAE_TEST_PROFILE}
 $spec=./api.ps1 @api openapi.json
 if ($spec.openapi -ne '3.1.0'){throw 'contract'}
 $g=./api.ps1 @api graph
 $null=./api.ps1 @api graph -Method PATCH -Revision $g.revision -Json '{"rules":{"host":{"yes":"direct"}}}'
 $result=./api.ps1 @api evaluate -Method POST
 if ($result.traces[0].action -ne 'direct'){throw 'simulation'}
 if (!(./api.ps1 @api 'logs?topic=graph').items){throw 'journal'}
 `)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("client: %v %.450s", err, out)
	}
}
func TestControl(t *testing.T) {
	srv, link := testService(t)
	origin, key, _ := strings.Cut(link, "/web/#")
	call := func(method, path, payload, rev string, code int) string {
		t.Helper()
		req := httptest.NewRequest(method, origin+"/api/v1/"+path, strings.NewReader(payload))
		if rev != "anon" {
			req.Header.Set("Authorization", "Bearer "+key)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("If-Match", rev)
		if rev == "foreign" {
			req.Header.Set("Origin", "https://example.org")
		}
		w := httptest.NewRecorder()
		srv.Handler.ServeHTTP(w, req)
		if w.Code != code {
			t.Fatalf("%s %s: %d %.150s", method, path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	call("GET", "status", "", "anon", 403)
	call("GET", "status", "", "foreign", 403)
	call("GET", "status", "", "", 200)
	call("POST", "action", `{"Op":"start"}`, "", 422)
	call("PATCH", "graph", `{"rules":{"host":{"yes":"direct"}}}`, "", 428)
	call("PATCH", "graph", `{"rules":{"host":{"yes":"app"}}}`, "1", 422)
	call("PATCH", "graph", `{"rules":{"host":{"yes":"direct"}}}`, "1", 200)
	call("PATCH", "graph", `{"fallback":"proxy"}`, "1", 409)
	var result struct{ Traces []struct{ Action string } }
	json.Unmarshal([]byte(call("POST", "evaluate", "{}", "", 200)), &result)
	if len(result.Traces) != 8 || result.Traces[0].Action != "direct" || result.Traces[4].Action != "reject" {
		t.Fatal("wrong replay")
	}
	call("PUT", "logs/config", `{"level":"trace","capacity":16,"maxAgeSeconds":60}`, "", 200)
	for range 3 {
		call("POST", "evaluate", "{}", "", 200)
	}
	out := call("GET", "logs?topic=graph&level=trace&limit=3", "", "", 200)
	if !strings.Contains(out, `"dropped":true`) || strings.Count(out, `"event":"evaluate"`) != 3 || strings.Contains(out, "Discord.exe") {
		t.Fatal("retention/filter/redaction")
	}
	call("POST", "action", `{"Op":"import","Keys":"never-log-me"}`, "", 422)
	if strings.Contains(call("GET", "logs", "", "", 200), "never-log-me") {
		t.Fatal("sensitive log")
	}
}
func TestMain(m *testing.M) {
	if dir := os.Getenv("KIRIKAE_TEST_WINDOW"); dir != "" {
		if err := runWindow(dir, true); err != nil {
			panic(err)
		}
		return
	}
	os.Exit(m.Run())
}
func TestWindow(t *testing.T) {
	if os.Getenv("KIRIKAE_SMOKE") != "1" {
		t.Skip("opt in to hidden WebView2")
	}
	// Navigate only in the isolated test process, after the real page has rendered.
	done := make(chan bool, 1)
	_, link := testService(t, func(handler http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/web/app.js", "/rule-lab/app.js":
				b, _ := assets.ReadFile(strings.TrimPrefix(r.URL.Path, "/"))
				w.Header().Set("Content-Type", "text/javascript")
				w.Write(b)
				if r.URL.Path == "/web/app.js" {
					io.WriteString(w, `;setInterval(()=>{if(data)document.getElementById("playground").click()},150)`)
				} else {
					io.WriteString(w, `;setInterval(()=>{if(document.querySelectorAll(".node").length===7 && document.querySelectorAll(".connection").length===8 && !document.querySelector("#panel").hidden)fetch("/ready")},150)`)
				}
			case "/ready":
				select {
				case done <- true:
				default:
				}
			default:
				handler.ServeHTTP(w, r)
			}
		})
	})
	cmd := exec.Command(os.Args[0])
	profile := filepath.Join(t.TempDir(), "profile")
	cmd.Env = append(os.Environ(), "KIRIKAE_TEST_WINDOW="+profile)
	var output bytes.Buffer
	cmd.Stdout = &output
	cmd.Stderr = &output
	pipe, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer cmd.Process.Kill()
	wait := make(chan error, 1)
	go func() { wait <- cmd.Wait() }()
	io.WriteString(pipe, link+"\n")
	select {
	case <-done:
	case err := <-wait:
		t.Fatalf("window exit %v: %.1200s", err, strings.ReplaceAll(output.String(), strings.Split(link, "#")[1], "[redacted]"))
	case <-time.After(25 * time.Second):
		t.Fatal("window timeout")
	}
	pipe.Close()
	select {
	case err := <-wait:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("window did not exit")
	}
	// WebView2 helper processes finish writing after the host closes.
	for range 60 {
		if os.RemoveAll(profile) == nil {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("temporary WebView2 profile still busy")
}
func TestExternal(t *testing.T) {
	script := os.Getenv("KIRIKAE_TEST_DRIVER")
	if script == "" {
		t.Skip("optional local driver")
	}
	_, link := testService(t)
	cmd := exec.Command("node", script)
	cmd.Stdin = strings.NewReader(link)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
}
