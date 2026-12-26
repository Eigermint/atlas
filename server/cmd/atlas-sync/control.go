package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
)

const (
	socketName  = "control.sock"
	maxUnixPath = 103
)

// A long macOS profile path can exceed the sockaddr_un path limit.
func controlPath(dir string) (string, func(), error) {
	path := filepath.Join(dir, socketName)
	if len(path) <= maxUnixPath {
		return path, func() {}, nil
	}
	absolute, err := filepath.Abs(dir)
	if err != nil {
		return "", nil, fmt.Errorf("resolve service directory: %w", err)
	}
	temp, err := os.MkdirTemp("/tmp", "atlas-socket-")
	if err != nil {
		return "", nil, fmt.Errorf("create short socket path: %w", err)
	}
	remove := func() {
		if err := os.RemoveAll(temp); err != nil {
			log.Printf("Clean up socket directory: %v", err)
		}
	}
	link := filepath.Join(temp, "data")
	if err = os.Symlink(absolute, link); err != nil {
		remove()
		return "", nil, fmt.Errorf("create short link to socket directory: %w", err)
	}
	return filepath.Join(link, socketName), remove, nil
}

func controlSocket(path string) (net.Listener, error) {
	info, err := os.Lstat(path)
	if err == nil {
		if info.Mode()&os.ModeSocket == 0 {
			return nil, errors.New("control.sock exists and is not a socket")
		}
		if err = os.Remove(path); err != nil {
			return nil, fmt.Errorf("remove stale control socket: %w", err)
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("inspect control socket: %w", err)
	}
	listener, err := net.Listen("unix", path)
	if err != nil {
		return nil, fmt.Errorf("open control socket: %w", err)
	}
	if err = os.Chmod(path, 0600); err != nil {
		return nil, errors.Join(err, listener.Close())
	}
	return listener, nil
}

func (s *relay) localAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || r.RequestURI != "/pair" {
		respond(w, nil, missing)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	pair, err := s.issueCode()
	respond(w, pair, err)
}

func localPair(dir string) (pairing, error) {
	if err := checkDir(dir); err != nil {
		return pairing{}, err
	}
	path, cleanup, err := controlPath(dir)
	if err != nil {
		return pairing{}, err
	}
	defer cleanup()
	dialer := net.Dialer{Timeout: adminTimeout}
	transport := &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return dialer.DialContext(ctx, "unix", path)
	}}
	client := http.Client{Timeout: adminTimeout, Transport: transport, CheckRedirect: noRedirect}
	res, err := client.Post("http://local/pair", "application/json", nil)
	if err != nil {
		return pairing{}, fmt.Errorf("check that the service is running: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusConflict {
		return pairing{}, errors.New("the owner is already paired")
	}
	if res.StatusCode != http.StatusOK {
		return pairing{}, fmt.Errorf("issue pairing code: HTTP %d", res.StatusCode)
	}
	var pair pairing
	if err = json.NewDecoder(res.Body).Decode(&pair); err != nil {
		return pairing{}, fmt.Errorf("read pairing code: %w", err)
	}
	if !isHex(pair.Code, keyChars) || pair.URL == "" || pair.Expires == 0 {
		return pairing{}, errors.New("incomplete response from the local service")
	}
	return pair, nil
}
