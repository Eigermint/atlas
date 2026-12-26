package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	bolt "go.etcd.io/bbolt"
)

const (
	leaseTTL    = 90 * time.Second
	maxLeases   = 256
	pageCount   = 128
	pageBytes   = 4 << 20
	streamBytes = 24 << 10
	seqSize     = 8
)

type reservation struct {
	Device string
	Lease  string
	Until  int64
}

type notification struct {
	Kind   string `json:"type,omitempty"`
	Seq    uint64 `json:"seq,omitempty"`
	Device string `json:"device,omitempty"`
	Epoch  uint64 `json:"epoch,omitempty"`
	Op     string `json:"op,omitempty"`
	Body   string `json:"body,omitempty"`
}

func (c *operation) holdsLease() bool {
	current, ok := c.state.Leases[c.target]
	return ok && current.Device == c.actor && current.Lease == c.lease && current.Until > c.now.UnixNano()
}

func (c *operation) reserve() error {
	if c.epoch != c.state.Epoch {
		return wrongEpoch
	}
	if c.state.Leases == nil {
		c.state.Leases = make(map[string]reservation)
	}
	entries := c.state.Leases
	for target, r := range entries {
		if r.Until <= c.now.UnixNano() {
			delete(entries, target)
		}
	}
	_, busy := entries[c.target]
	if (busy || c.action == "unlock") && !c.holdsLease() {
		return wrongLease
	}
	if c.action == "unlock" {
		delete(entries, c.target)
	} else {
		if !busy && len(entries) >= maxLeases {
			return limited
		}
		entries[c.target] = reservation{c.actor, c.lease, c.now.Add(leaseTTL).UnixNano()}
	}
	return saveProject(c.bucket, c.state)
}

func (c *operation) duplicate(events *bolt.Bucket, seq []byte) error {
	var event notification
	if err := json.Unmarshal(events.Get(seq), &event); err != nil {
		return fmt.Errorf("чтение прежней операции: %w", err)
	}
	if event.Op != c.op || event.Device != c.actor || event.Body != c.body {
		return conflict
	}
	if c.permission != ownerRole && event.Seq <= c.state.Start {
		return conflict
	}
	c.result = map[string]uint64{"seq": event.Seq}
	return nil
}

func (c *operation) push(maxBytes int64) error {
	events := c.bucket.Bucket(eventsBucket)
	ops := c.bucket.Bucket(opsBucket)
	// Потерянное подтверждение можно получить и после истечения брони.
	if previous := ops.Get([]byte(c.op)); previous != nil {
		return c.duplicate(events, previous)
	}
	if c.epoch != c.state.Epoch {
		return wrongEpoch
	}
	if c.target != "" && !c.holdsLease() {
		return wrongLease
	}
	if c.permission != ownerRole && events.Sequence() == c.state.Start {
		return needSnapshot
	}
	if events.Tx().Size()+int64(len(c.body)) > maxBytes {
		return storageFull
	}
	seq, err := events.NextSequence()
	if err != nil {
		return fmt.Errorf("выделение номера события: %w", err)
	}
	event := notification{Seq: seq, Device: c.actor, Epoch: c.epoch, Op: c.op, Body: c.body}
	raw, err := json.Marshal(event)
	if err != nil {
		return fmt.Errorf("подготовка события: %w", err)
	}
	key := binary.BigEndian.AppendUint64(nil, seq)
	if err = events.Put(key, raw); err != nil {
		return fmt.Errorf("сохранение события: %w", err)
	}
	if err = ops.Put([]byte(c.op), key); err != nil {
		return fmt.Errorf("сохранение номера операции: %w", err)
	}
	c.result = map[string]uint64{"seq": seq}
	c.notice.Kind = "changed"
	if len(raw) <= streamBytes {
		c.notice = event
		c.notice.Kind = "event"
	}
	return nil
}

func (c *operation) pull() error {
	events := c.bucket.Bucket(eventsBucket)
	latest := events.Sequence()
	batch := make([]json.RawMessage, 0, pageCount)
	after := c.after
	if c.permission != ownerRole {
		after = max(after, c.state.Start)
	}
	if after < latest {
		cursor := events.Cursor()
		size := 0
		start := binary.BigEndian.AppendUint64(nil, after+1)
		for k, v := cursor.Seek(start); k != nil; k, v = cursor.Next() {
			if len(batch) == pageCount || len(batch) > 0 && size+len(v) > pageBytes {
				break
			}
			if len(k) != seqSize || binary.BigEndian.Uint64(k) != after+1 || !json.Valid(v) {
				return errors.New("повреждена последовательность журнала")
			}
			batch = append(batch, bytes.Clone(v))
			size += len(v)
			after++
		}
		if len(batch) == 0 {
			return errors.New("в журнале отсутствует событие")
		}
	}
	c.result = map[string]any{"events": batch, "latest": latest}
	return nil
}
