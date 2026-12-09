package main

import (
	"sync"
	"time"
)

type logPolicy struct {
	Level    string `json:"level"`
	Capacity int    `json:"capacity"`
	MaxAge   int    `json:"maxAgeSeconds"`
}
type event struct {
	ID      uint64    `json:"id"`
	At      time.Time `json:"time"`
	Level   string    `json:"level"`
	Topic   string    `json:"topic"`
	Name    string    `json:"event"`
	Details dict      `json:"details,omitempty"`
}
type journal struct {
	mu     sync.Mutex
	policy logPolicy
	ring   []event
	seq    uint64
	size   int
}

var levels = map[string]int{"off": 0, "error": 1, "info": 2, "debug": 3, "trace": 4}

func newJournal() *journal {
	j := &journal{}
	j.configure(logPolicy{"info", 2048, 86400})
	return j
}
func (j *journal) configure(p logPolicy) bool {
	if _, ok := levels[p.Level]; !ok || p.Capacity < 16 || p.Capacity > 65536 || p.MaxAge < 1 || p.MaxAge > 604800 {
		return false
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	j.expire()
	ring := make([]event, p.Capacity)
	j.size = min(j.size, p.Capacity)
	for id := j.seq - uint64(j.size); id < j.seq; id++ {
		ring[id%uint64(len(ring))] = j.ring[id%uint64(len(j.ring))]
	}
	j.policy = p
	j.ring = ring
	j.expire()
	return true
}
func (j *journal) expire() {
	cutoff := time.Now().Add(-time.Duration(j.policy.MaxAge) * time.Second)
	for j.size > 0 {
		item := &j.ring[(j.seq-uint64(j.size))%uint64(len(j.ring))]
		if !item.At.Before(cutoff) {
			break
		}
		*item = event{}
		j.size--
	}
}
func (j *journal) add(level, topic, name string, details dict) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if levels[level] > levels[j.policy.Level] {
		return
	}
	j.expire()
	j.ring[j.seq%uint64(len(j.ring))] = event{j.seq + 1, time.Now().UTC(), level, topic, name, details}
	j.seq++
	j.size = min(j.size+1, len(j.ring))
}
func (j *journal) settings() logPolicy { j.mu.Lock(); defer j.mu.Unlock(); return j.policy }
func (j *journal) read(after uint64, limit int, topic, level string) dict {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.expire()
	oldest := j.seq - uint64(j.size)
	cursor := max(after, oldest)
	items := []event{}
	for cursor < j.seq && len(items) < limit {
		e := j.ring[cursor%uint64(len(j.ring))]
		cursor++
		if (topic == "" || topic == e.Topic) && (level == "" || level == e.Level) {
			items = append(items, e)
		}
	}
	return dict{"items": items, "next": cursor, "latest": j.seq, "dropped": after < oldest, "oldest": oldest + 1}
}
