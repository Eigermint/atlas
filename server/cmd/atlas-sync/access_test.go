package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

var (
	otherBoard     = strings.Repeat("7", 32)
	otherInvite    = strings.Repeat("8", 32)
	reservedTarget = strings.Repeat("9", 32)
	leaseID        = strings.Repeat("a", 32)
	otherToken     = strings.Repeat("c", 64)
	otherKey       = strings.Repeat("d", 64)
)

func TestMembershipAndIsolation(t *testing.T) {
	t.Parallel()
	f := startFixture(t, privateDir(t))
	old, err := localPair(f.cfg.dir)
	if err != nil {
		t.Fatal(err)
	}
	f.register(t)
	f.post(t, otherToken, "pair", object{"device": otherKey, "code": old.Code}, 403)
	if _, err = localPair(f.cfg.dir); err == nil {
		t.Fatal("issued another code after pairing")
	}
	if me := f.post(t, admin, "me", object{}, 200); me["device"] != ownerKey || me["owner"] != true {
		t.Fatal(me)
	}
	f.post(t, guest, "me", object{}, 401)
	f.post(t, guest, "create", object{"project": otherBoard}, 403)
	f.post(t, admin, "create", object{"project": otherBoard}, 200)
	f.post(t, admin, "create", object{"project": board}, 200)
	stream := f.stream(t, admin)
	f.invite(t, "viewer")
	for range 2 {
		if msg := readMessage(t, stream); msg["type"] != "changed" {
			t.Fatal(msg)
		}
	}
	data := object{"project": board, "device": guestKey}
	f.post(t, guest, "join", object{"project": board, "invite": invitation, "device": guestKey}, 200)
	f.post(t, otherToken, "join", object{"project": board, "invite": invitation, "device": otherKey}, 403)
	f.post(t, admin, "accept", object{"project": board, "device": otherKey}, 409)
	f.post(t, guest, "accept", data, 403)
	f.post(t, admin, "accept", data, 200)
	f.post(t, admin, "accept", data, 200)
	if me := f.post(t, guest, "me", object{}, 200); me["device"] != guestKey || me["owner"] != false {
		t.Fatal(me)
	}
	f.post(t, guest, "status", object{"project": otherBoard}, 403)
	f.post(t, guest, "invite", object{"project": board, "invite": otherInvite, "role": "editor"}, 403)
	f.post(t, guest, "revoke", object{"project": board, "device": ownerKey}, 403)
	f.post(t, admin, "invite", object{"project": board, "invite": otherInvite, "role": "editor"}, 409)
	f.post(t, guest, "push", object{"project": board, "op": firstOp, "epoch": 1, "body": payload}, 403)
	f.post(t, guest, "lock", object{"project": board, "target": reservedTarget, "lease": leaseID, "epoch": 1}, 403)
	f.post(t, guest, "presence", object{"project": board, "epoch": 1, "body": payload}, 200)
	f.post(t, guest, "pull", object{"project": board, "after": 0}, 200)
	f.post(t, admin, "revoke", data, 200)
	f.post(t, admin, "invite", object{"project": board, "invite": invitation, "role": "viewer"}, 409)
	f.post(t, admin, "invite", object{"project": board, "invite": otherInvite, "role": "editor"}, 200)
	f.post(t, guest, "join", object{"project": board, "invite": otherInvite, "device": otherKey}, 403)
	f.post(t, otherToken, "join", object{"project": board, "invite": otherInvite, "device": guestKey}, 403)
	f.post(t, guest, "join", object{"project": board, "invite": otherInvite, "device": guestKey}, 200)
	f.post(t, admin, "reject", object{"project": board}, 200)
	f.post(t, admin, "accept", data, 409)
	f.post(t, guest, "status", object{"project": board}, 403)
}

func TestJoinRace(t *testing.T) {
	t.Parallel()
	f := startFixture(t, privateDir(t))
	f.register(t)
	f.post(t, admin, "invite", object{"project": board, "invite": invitation, "role": "editor"}, 200)
	ready := make(chan struct{})
	results := make(chan int, 2)
	for token, device := range map[string]string{guest: guestKey, otherToken: otherKey} {
		body, err := json.Marshal(object{"project": board, "device": device, "invite": invitation})
		if err != nil {
			t.Fatal(err)
		}
		req, err := http.NewRequestWithContext(t.Context(), "POST", f.cfg.url+"/v1/join", strings.NewReader(string(body)))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		go func() {
			<-ready
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Error(err)
				results <- 0
				return
			}
			defer res.Body.Close()
			if _, err = io.Copy(io.Discard, res.Body); err != nil {
				t.Error(err)
			}
			results <- res.StatusCode
		}()
	}
	close(ready)
	a, b := <-results, <-results
	if min(a, b) != 200 || max(a, b) != 403 {
		t.Fatalf("join request results: %d and %d", a, b)
	}
	status := f.post(t, admin, "status", object{"project": board}, 200)
	if status["pending"] != guestKey && status["pending"] != otherKey {
		t.Fatal(status)
	}
	f.post(t, admin, "invite", object{"project": board, "invite": otherInvite, "role": "viewer"}, 200)
	f.post(t, admin, "accept", object{"project": board, "device": status["pending"]}, 409)
	f.post(t, guest, "join", object{"project": board, "invite": invitation, "device": guestKey}, 403)
}

func TestLeaseAndIdempotence(t *testing.T) {
	t.Parallel()
	f := startFixture(t, privateDir(t))
	f.register(t)
	f.invite(t, "editor")
	f.post(t, admin, "accept", object{"project": board, "device": guestKey}, 200)
	snapshot := object{"project": board, "epoch": 1, "op": firstOp, "body": payload}
	f.post(t, admin, "push", snapshot, 200)
	f.post(t, guest, "push", snapshot, 409)
	snapshot["body"] = base64.StdEncoding.EncodeToString([]byte("alternate envelope"))
	f.post(t, admin, "push", snapshot, 409)
	lock := object{"project": board, "epoch": 1, "target": reservedTarget, "lease": leaseID}
	op := object{"project": board, "epoch": 1, "target": reservedTarget, "lease": leaseID, "op": secondOp, "body": payload}
	f.post(t, guest, "push", op, 409)
	f.post(t, guest, "lock", lock, 200)
	f.post(t, guest, "lock", lock, 200)
	f.post(t, admin, "lock", lock, 409)
	f.post(t, admin, "unlock", lock, 409)
	f.post(t, admin, "push", op, 409)
	f.stop(t)
	f = startFixture(t, f.cfg.dir)
	if got := f.post(t, guest, "push", op, 200)["seq"]; got != float64(2) {
		t.Fatal(got)
	}
	f.post(t, guest, "unlock", lock, 200)
	f.post(t, admin, "lock", lock, 200)
	if got := f.post(t, guest, "push", op, 200)["seq"]; got != float64(2) {
		t.Fatal(got)
	}
	f.post(t, admin, "revoke", object{"project": board, "device": guestKey}, 200)
	f.post(t, admin, "lock", lock, 409)
	f.post(t, admin, "presence", object{"project": board, "epoch": 1, "body": payload}, 409)
	op["op"] = otherBoard
	f.post(t, admin, "push", op, 409)
	op["epoch"] = 2
	f.post(t, admin, "push", op, 409)
}

func TestExpirationsAndQuota(t *testing.T) {
	t.Parallel()
	dir := privateDir(t)
	db, err := openStore(dir, "serve")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	clock := time.Unix(1_800_000_000, 0)
	s := newRelay(config{dir: dir, maxBytes: defaultMaxBytes}, db)
	s.now = func() time.Time { return clock }
	run := func(in request, expected error) {
		t.Helper()
		if _, err := s.execute(in); !errors.Is(err, expected) {
			t.Fatalf("%s: got %v, want %v", in.action, err, expected)
		}
	}
	issue := func() string {
		t.Helper()
		code, err := s.issueCode()
		if err != nil {
			t.Fatal(err)
		}
		return code.Code
	}
	key, second := digest(admin), digest(guest)
	pair := request{action: "pair", device: ownerKey, hash: key, code: issue()}
	clock = clock.Add(pairTTL)
	run(pair, invalidCode)
	pair.code = issue()
	run(pair, nil)
	run(request{action: "create", project: board, hash: key}, nil)
	invite := request{action: "invite", project: board, hash: key, invite: invitation, role: "editor"}
	join := request{action: "join", project: board, hash: second, invite: invitation, device: guestKey}
	run(invite, nil)
	clock = clock.Add(invitationTTL)
	run(join, forbidden)
	invite.invite = otherInvite
	join.invite = otherInvite
	run(invite, nil)
	run(join, nil)
	clock = clock.Add(invitationTTL)
	accept := request{action: "accept", project: board, hash: key, device: guestKey}
	run(accept, conflict)
	invite.invite = leaseID
	join.invite = leaseID
	run(invite, nil)
	run(join, nil)
	run(accept, nil)
	lease := request{action: "lock", project: board, hash: key, target: reservedTarget, lease: leaseID, epoch: 1}
	op := request{action: "push", project: board, hash: key, target: reservedTarget, lease: leaseID, epoch: 1, body: payload, op: firstOp}
	run(lease, nil)
	clock = clock.Add(leaseTTL)
	run(op, wrongLease)
	run(lease, nil)
	run(op, nil)
	s.cfg.maxBytes = 1
	run(op, nil)
	op.op = secondOp
	run(op, storageFull)
	run(request{action: "pull", project: board, hash: second}, nil)
	run(request{action: "revoke", project: board, hash: key, device: guestKey}, nil)
	run(request{action: "pull", project: board, hash: second}, forbidden)
	for range joinsPerSecond * burstSeconds {
		if err := s.admit(digest(otherToken), "/v1/join"); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.admit(digest(otherToken), "/v1/join"); !errors.Is(err, limited) {
		t.Fatal("requests exceeded the rate limit without rejection")
	}
	for i := range 210 {
		if err := s.admit(key, "/v1/status"); err != nil {
			t.Fatal(fmt.Errorf("status request %d: %w", i, err))
		}
	}
	clock = clock.Add(time.Second)
	if err := s.admit(digest(otherToken), "/v1/join"); err != nil {
		t.Fatal(err)
	}
}
