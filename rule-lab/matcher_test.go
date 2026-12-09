package rulelab

import "testing"

func TestRouting(t *testing.T) {
	g, err := Compile([]Rule{
		{"app", "process", "Discord.exe", "domain", "net"},
		{"domain", "suffix", "discord.com", "proxy", "reject"},
		{"net", "cidr", "192.168.0.0/16", "direct", "region"},
		{"region", "geo", "CN", "direct", "proxy"},
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		c      Connection
		action string
		last   Step
	}{
		{Connection{Process: `C:\Apps\DISCORD.EXE`, Host: "CDN.Discord.COM."}, "proxy", Step{"domain", true}},
		{Connection{Process: "Discord.exe", Host: "discord.com"}, "proxy", Step{"domain", true}},
		{Connection{Process: "Discord.exe", Host: "notdiscord.com"}, "reject", Step{"domain", false}},
		{Connection{IP: "192.168.3.1"}, "direct", Step{"net", true}},
		{Connection{Country: "cn"}, "direct", Step{"region", true}},
		{Connection{}, "proxy", Step{"region", false}},
	} {
		got := g.Evaluate(tc.c)
		if got.Action != tc.action || got.Steps[len(got.Steps)-1] != tc.last {
			t.Errorf("%+v => %+v", tc.c, got)
		}
	}
	v6, err := Compile([]Rule{{"v6", "cidr", "2001:db8::/32", "direct", "reject"}})
	if err != nil || v6.Evaluate(Connection{IP: "2001:db8::8"}).Action != "direct" {
		t.Fatal("IPv6 route")
	}
}

func TestExplicitEntry(t *testing.T) {
	rules := []Rule{{"first", "geo", "CN", "reject", "reject"}, {"second", "geo", "CN", "direct", "proxy"}}
	for start, want := range map[string]string{"second": "proxy", "direct": "direct"} {
		g, err := CompileFrom(rules, start)
		if err != nil || g.Evaluate(Connection{}).Action != want {
			t.Fatalf("start %s: %v", start, err)
		}
	}
	if _, err := CompileFrom(rules, "missing"); err == nil {
		t.Fatal("accepted unknown entry")
	}
}

func TestInvalidGraph(t *testing.T) {
	for _, rules := range [][]Rule{
		nil,
		{{"x", "suffix", "a..b", "direct", "reject"}},
		{{"x", "suffix", "domain.test", "x", "reject"}},
		{{"x", "geo", "CN", "y", "proxy"}, {"y", "process", "a.exe", "direct", "x"}},
		{{"x", "process", "a.exe", "missing", "direct"}},
		{{"x", "cidr", "10.0.0.0/34", "proxy", "direct"}},
		{{"x", "geo", "US", "proxy", "direct"}, {"x", "geo", "FR", "proxy", "direct"}},
	} {
		if _, err := Compile(rules); err == nil {
			t.Errorf("accepted invalid rules: %+v", rules)
		}
	}
}
