package main

import (
	"encoding/json"
	"errors"
	"net"
	"os"
	"path/filepath"
	"strings"
)

type dict = map[string]any

const group = "UCSS"

var errSettings = errors.New("settings")
var errRules = errors.New("rules")
var errFiles = errors.New("files")
var errNode = errors.New("node")

func rules(text string) ([]string, error) {
	out := []string{"DOMAIN,localhost,DIRECT", "IP-CIDR,127.0.0.0/8,DIRECT,no-resolve", "IP-CIDR6,::1/128,DIRECT,no-resolve",
		"IP-CIDR,10.0.0.0/8,DIRECT,no-resolve", "IP-CIDR,172.16.0.0/12,DIRECT,no-resolve", "IP-CIDR,192.168.0.0/16,DIRECT,no-resolve",
		"IP-CIDR,169.254.0.0/16,DIRECT,no-resolve", "IP-CIDR6,fc00::/7,DIRECT,no-resolve", "IP-CIDR6,fe80::/10,DIRECT,no-resolve"}
	if len(text) > 32768 {
		return nil, errRules
	}
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		p := strings.Split(line, ",")
		if len(p) != 3 {
			return nil, errRules
		}
		typ, v, act := strings.ToUpper(strings.TrimSpace(p[0])), strings.ToLower(strings.TrimSpace(p[1])), strings.ToUpper(strings.TrimSpace(p[2]))
		switch act {
		case "DIRECT", "REJECT", group:
		default:
			return nil, errRules
		}
		switch typ {
		case "DOMAIN", "DOMAIN-SUFFIX":
			if !hostname.MatchString(v) || strings.Contains(v, "..") {
				return nil, errRules
			}
		case "IP-CIDR", "IP-CIDR6":
			ip, _, err := net.ParseCIDR(v)
			if err != nil || (ip.To4() == nil) != (typ == "IP-CIDR6") {
				return nil, errRules
			}
			act += ",no-resolve"
		default:
			return nil, errRules
		}
		out = append(out, typ+","+v+","+act)
	}
	return append(out, "DST-PORT,53,dns-out", "AND,((NETWORK,UDP),(DST-PORT,443)),REJECT", "GEOSITE,bilibili,DIRECT", "GEOSITE,cn,DIRECT", "GEOIP,CN,DIRECT", "MATCH,"+group), nil
}

func validate(c Config) error {
	s := c.Settings
	if s.Port < 1024 || s.Port > 65535 || s.DNSPort < 1 || s.DNSPort > 65535 || s.Port == s.DNSPort || s.RefreshHours < 1 || s.RefreshHours > 168 || len(s.Region) > 80 || !filepath.IsAbs(s.GeoDir) || !filepath.IsAbs(s.Core) || !strings.EqualFold(filepath.Base(s.Core), "mihomo.exe") {
		return errSettings
	}
	if len(c.Nodes) > 0 && c.find(c.Selected) < 0 {
		return errNode
	}
	for _, v := range c.Nodes {
		switch strings.ToUpper(v.Name) {
		case "DIRECT", "REJECT", "GLOBAL", "PASS", "REJECT-DROP", "DNS-OUT", group:
			return errNode
		}
	}
	_, err := rules(s.Rules)
	return err
}
func coreConfig(c Config, controller, secret string) ([]byte, error) {
	if err := validate(c); err != nil {
		return nil, err
	}
	if len(c.Nodes) == 0 {
		return nil, errNode
	}
	s := c.Settings
	r, _ := rules(s.Rules)
	var proxies []dict
	names := []string{c.Selected}
	for _, v := range c.Nodes {
		proxies = append(proxies, dict{"name": v.Name, "type": "ss", "server": v.Host, "port": v.Port, "password": v.Password, "cipher": v.Cipher, "udp": true})
		if v.Name != c.Selected {
			names = append(names, v.Name)
		}
	}
	proxies = append(proxies, dict{"name": "dns-out", "type": "dns"})
	return json.Marshal(dict{
		"mixed-port": s.Port, "bind-address": "127.0.0.1", "allow-lan": false, "mode": "rule", "ipv6": false,
		"external-controller": controller, "secret": secret, "log-level": "silent", "geodata-mode": true, "geo-auto-update": false,
		"profile": dict{"store-selected": false, "store-fake-ip": false}, "tun": dict{"enable": false},
		"dns": dict{"enable": true, "ipv6": false, "enhanced-mode": "redir-host", "listen": loop(s.DNSPort),
			"default-nameserver": []string{"223.5.5.5", "119.29.29.29"}, "proxy-server-nameserver": []string{"223.5.5.5", "119.29.29.29"},
			"nameserver": []string{"https://dns.alidns.com/dns-query", "https://doh.pub/dns-query"}},
		"sniffer": dict{"enable": true, "parse-pure-ip": true, "force-dns-mapping": true, "override-destination": false,
			// Proxifier may forward a stale or incorrect IP. Prefer the TLS server name for public HTTPS.
			"skip-dst-address": []string{"127.0.0.0/8", "::1/128", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "fc00::/7", "fe80::/10"},
			"sniff": dict{"HTTP": dict{"ports": []any{80, "8080-8880"}}, "TLS": dict{"ports": []int{443, 8443}, "override-destination": true}}},
		"proxies": proxies, "proxy-groups": []dict{{"name": group, "type": "select", "proxies": names}}, "rules": r,
	})
}

// Only the dedicated portable copy is managed. Never touch a system service.
func udpConfig(s Settings, app string) []byte {
	b, _ := json.MarshalIndent(dict{"logLevel": "Warning", "bypassLan": true,
		"excludes": []string{s.Core, app, "Proxifier.exe", "ProxiFyre.exe", "xray.exe", "clash.exe", "UCSS.exe", "SocksRedirector.exe"},
		"dns":      dict{"mode": "Direct"},
		"proxies":  []dict{{"appNames": []string{""}, "socks5ProxyEndpoint": loop(s.Port), "supportedProtocols": []string{"UDP"}, "supportedAddressFamilies": []string{"IPv4", "IPv6"}}},
	}, "", "  ")
	return b
}

func prepareFiles(s Settings, dir string) error {
	if st, e := os.Stat(s.Core); e != nil || !st.Mode().IsRegular() {
		return errFiles
	}
	for _, file := range []string{"geoip.dat", "geosite.dat"} {
		b, e := os.ReadFile(filepath.Join(s.GeoDir, file))
		if e != nil || len(b) == 0 || atomicFile(filepath.Join(dir, file), b) != nil {
			return errFiles
		}
	}
	return nil
}
