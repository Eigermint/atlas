package main

import (
	"bytes"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"

	bolt "go.etcd.io/bbolt"
)

func TestRecoverIsOfflineAndOwnerOnly(t *testing.T) {
	t.Parallel()
	dir := privateDir(t)
	if err := maintenance(dir, "empty"); err != nil {
		t.Fatal(err)
	}
	if err := maintenance(dir, "recover"); err == nil {
		t.Fatal("recovery accepted a missing backup")
	}
	f := startFixture(t, dir)
	f.stop(t)
	if err := maintenance(dir, "empty"); err != nil {
		t.Fatal(err)
	}
	f = startFixture(t, dir)
	f.register(t)
	f.invite(t, "editor")
	f.post(t, admin, "accept", object{"project": board, "device": guestKey}, 200)
	f.post(t, admin, "push", object{"project": board, "op": firstOp, "epoch": 1, "body": payload}, 200)
	cursor := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{0x71}, 50))
	f.post(t, guest, "presence", object{"project": board, "epoch": 1, "body": cursor}, 200)
	f.post(t, guest, "lock", object{"project": board, "epoch": 1, "target": reservedTarget, "lease": leaseID}, 200)
	f.post(t, admin, "create", object{"project": otherBoard}, 200)
	f.post(t, admin, "invite", object{"project": otherBoard, "invite": otherInvite, "role": "viewer"}, 200)
	f.post(t, otherToken, "join", object{"project": otherBoard, "invite": otherInvite, "device": otherKey}, 200)
	if err := maintenance(dir, "recover"); err == nil {
		t.Fatal("recovery started while the service was running")
	}
	f.post(t, guest, "status", object{"project": board}, 200)
	f.stop(t)
	if err := maintenance(dir, "empty"); err == nil {
		t.Fatal("journal with projects reported empty")
	}
	raw, err := os.ReadFile(filepath.Join(dir, dataFile))
	if err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{cursor, admin, guest, otherToken, invitation, otherInvite} {
		if bytes.Contains(raw, []byte(value)) {
			t.Fatal("found secrets or presence data on disk")
		}
	}
	if err := maintenance(dir, "recover"); err != nil {
		t.Fatal(err)
	}
	f = startFixture(t, dir)
	if _, err := localPair(dir); err == nil {
		t.Fatal("recovery allowed replacing the owner")
	}
	f.post(t, admin, "me", object{}, 200)
	f.post(t, guest, "me", object{}, 401)
	for _, id := range []string{board, otherBoard} {
		status := f.post(t, admin, "status", object{"project": id}, 200)
		if status["owner"] != ownerKey || status["member"] != "" || status["pending"] != "" || status["epoch"] != float64(2) {
			t.Fatal(status)
		}
		f.post(t, guest, "status", object{"project": id}, 403)
		f.post(t, otherToken, "status", object{"project": id}, 403)
	}
	f.post(t, otherToken, "join", object{"project": otherBoard, "invite": otherInvite, "device": otherKey}, 403)
	if found := f.post(t, admin, "pull", object{"project": board, "after": 0}, 200)["events"].([]any); len(found) != 1 || found[0].(object)["body"] != payload {
		t.Fatal(found)
	}
	f.post(t, admin, "lock", object{"project": board, "epoch": 2, "target": reservedTarget, "lease": leaseID}, 200)
}

func TestRefuseDamagedData(t *testing.T) {
	t.Parallel()
	dir := privateDir(t)
	f := startFixture(t, dir)
	f.register(t)
	f.stop(t)
	path := filepath.Join(dir, dataFile)
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("unexpected journal file permissions")
	}
	db, err := openStore(dir, "recover")
	if err != nil {
		t.Fatal(err)
	}
	err = db.Update(func(tx *bolt.Tx) error { return tx.Bucket(metaBucket).Delete(adminKey) })
	if err != nil {
		t.Fatal(err)
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	for _, action := range []string{"serve", "recover", "empty"} {
		if db, err = openStore(dir, action); err == nil {
			db.Close()
			t.Fatalf("%s accepted a corrupt database", action)
		}
	}
	if err = os.Chmod(path, 0644); err != nil {
		t.Fatal(err)
	}
	if err = maintenance(dir, "empty"); err == nil {
		t.Fatal("file permissions were not checked")
	}
}

func TestPrivateDataDirectory(t *testing.T) {
	t.Parallel()
	dir := privateDir(t)
	long := filepath.Join(dir, strings.Repeat("x", maxUnixPath))
	f := startFixture(t, long)
	f.register(t)
	if info, err := os.Stat(filepath.Join(long, socketName)); err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("unexpected socket permissions")
	}
	f.stop(t)
	if _, err := localPair(long); err == nil {
		t.Fatal("pairing succeeded without a running service")
	}
	name := filepath.Join(long, socketName)
	if err := os.WriteFile(name, []byte("existing"), 0600); err != nil {
		t.Fatal(err)
	}
	if socket, err := controlSocket(name); err == nil {
		socket.Close()
		t.Fatal("removed a regular file instead of a socket")
	}
	if err := os.Chmod(long, 0755); err != nil {
		t.Fatal(err)
	}
	if err := maintenance(long, "recover"); err == nil {
		t.Fatal("directory permissions were not checked")
	}
}
