//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"

	"local/proxydesk/rule-lab"
)

// Return a trace for every fixture so the connection list and graph agree.
func evaluate(_ js.Value, args []js.Value) any {
	var input struct {
		Entry       string               `json:"entry"`
		Rules       []rulelab.Rule       `json:"rules"`
		Connections []rulelab.Connection `json:"connections"`
	}
	if len(args) != 1 || json.Unmarshal([]byte(args[0].String()), &input) != nil {
		return nil
	}
	graph, err := rulelab.CompileFrom(input.Rules, input.Entry)
	if err != nil {
		return nil
	}
	traces := make([]rulelab.Trace, len(input.Connections))
	for i, c := range input.Connections {
		traces[i] = graph.Evaluate(c)
	}
	data, err := json.Marshal(traces)
	if err != nil {
		return nil
	}
	return string(data)
}

func main() {
	js.Global().Set("traceConnections", js.FuncOf(evaluate))
	select {}
}
