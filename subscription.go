package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"
)

var errKey = errors.New("key")
var errFetch = errors.New("fetch")
var allowedName = regexp.MustCompile(`^[\pL\pN ._()×-]{1,72}$`)
var hostname = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9.-]{0,251}[a-zA-Z0-9]$`)

func parseKey(key string) (*url.URL, string, error) {
	if len(key) > 4096 || !strings.HasPrefix(key, "ssconf://") {
		return nil, "", errKey
	}
	u, err := url.Parse("https://" + strings.TrimPrefix(key, "ssconf://"))
	if err != nil || u.User != nil || u.Port() != "" || !strings.HasPrefix(u.Path, "/api/v1/subscription/") {
		return nil, "", errKey
	}
	host := strings.ToLower(u.Hostname())
	ok := false
	for _, root := range []string{"undercurrentss.net", "undercurrentss.biz", "undercurrentss.com", "ucss.moe", "ucss.com", "ucss.net"} {
		if host == root || strings.HasSuffix(host, "."+root) {
			ok = true
		}
	}
	name := strings.TrimSpace(u.Fragment)
	if !ok || !allowedName.MatchString(name) {
		return nil, "", errKey
	}
	u.Fragment = ""
	u.RawFragment = ""
	return u, name, nil
}

func fetchNode(ctx context.Context, key string) (Server, error) {
	u, name, err := parseKey(key)
	if err != nil {
		return Server{}, err
	}
	client := http.Client{Timeout: 10 * time.Second, CheckRedirect: func(r *http.Request, via []*http.Request) error {
		if r.URL.Scheme != "https" || r.URL.Host != u.Host || r.URL.User != nil || len(via) >= 5 {
			return http.ErrUseLastResponse
		}
		return nil
	}}
	req, err := http.NewRequestWithContext(ctx, "GET", u.String(), nil)
	if err != nil {
		return Server{}, errKey
	}
	resp, err := client.Do(req)
	if err != nil {
		return Server{}, errFetch
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return Server{}, errFetch
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 65537))
	if err != nil || len(data) > 65536 {
		return Server{}, errFetch
	}
	var v struct {
		Server, Password, Method string
		Port                     int `json:"server_port"`
		Prefix                   json.RawMessage
		Plugin                   json.RawMessage
	}
	if json.Unmarshal(data, &v) != nil || v.Port < 1 || v.Port > 65535 || v.Password == "" || len(v.Password) > 2048 || len(v.Prefix) > 0 || len(v.Plugin) > 0 {
		return Server{}, errFetch
	}
	switch v.Method {
	case "aes-256-gcm", "aes-128-gcm", "aes-192-gcm", "chacha20-ietf-poly1305", "xchacha20-ietf-poly1305":
	default:
		return Server{}, errFetch
	}
	if ip := net.ParseIP(v.Server); ip != nil {
		if !ip.IsGlobalUnicast() || ip.IsPrivate() {
			return Server{}, errFetch
		}
	} else if !hostname.MatchString(v.Server) || !strings.Contains(v.Server, ".") || strings.Contains(v.Server, "..") || strings.IndexFunc(v.Server, unicode.IsLetter) < 0 {
		return Server{}, errFetch
	}
	return Server{Name: name, Key: key, Host: v.Server, Port: v.Port, Cipher: v.Method, Password: v.Password, Updated: time.Now().Unix()}, nil
}

// Keep the previous key and credentials together when a replacement fails.
func refresh(ctx context.Context, c Config, input string) (Config, []string, error) {
	keys := []string{}
	seen := map[string]bool{}
	if strings.TrimSpace(input) == "" {
		for _, s := range c.Nodes {
			keys = append(keys, s.Key)
		}
	} else {
		for _, line := range strings.Split(input, "\n") {
			key := strings.TrimSpace(line)
			if key == "" {
				continue
			}
			_, name, err := parseKey(key)
			id := strings.ToLower(name)
			if err != nil || seen[id] || len(keys) >= 128 {
				return c, nil, errKey
			}
			seen[id] = true
			keys = append(keys, key)
		}
	}
	if len(keys) == 0 {
		return c, nil, errKey
	}
	values := make([]Server, len(keys))
	var wg sync.WaitGroup
	jobs := make(chan int)
	for n := 0; n < 4; n++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				if ctx.Err() != nil {
					continue
				}
				values[i], _ = fetchNode(ctx, keys[i])
			}
		}()
	}
	for i := range keys {
		jobs <- i
	}
	close(jobs)
	wg.Wait()
	var failed []string
	c = c.clone()
	for i, s := range values {
		if s.Name == "" {
			_, name, _ := parseKey(keys[i])
			failed = append(failed, name)
			continue
		}
		j := c.find(s.Name)
		if j < 0 {
			c.Nodes = append(c.Nodes, s)
		} else {
			s.Name = c.Nodes[j].Name
			c.Nodes[j] = s
		}
	}
	if len(failed) == len(keys) {
		return c, failed, errFetch
	}
	if len(c.Nodes) > 128 {
		return c, failed, errKey
	}
	if c.Selected == "" {
		c.Selected = c.Nodes[0].Name
	}
	return c, failed, nil
}
