package main

import (
	"context"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWatchParent(t *testing.T) {
	t.Parallel()
	reader, writer := io.Pipe()
	defer reader.Close()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	go watchParent(reader, cancel)
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	select {
	case <-ctx.Done():
	case <-time.After(time.Second):
		t.Fatal("service kept running after the parent process exited")
	}
}

func TestConfiguration(t *testing.T) {
	dir := privateDir(t)
	for _, field := range []string{"ATLAS_LISTEN", "ATLAS_PUBLIC_URL", "ATLAS_MAX_BYTES", "ATLAS_TLS_CERT", "ATLAS_TLS_KEY"} {
		t.Setenv(field, "")
	}
	for _, test := range []struct {
		url, listen, cert, key, size string
		valid                        bool
	}{
		{"https://relay.example", "", "", "", "", true},
		{"http://127.0.0.1:8417", "", "", "", "", true},
		{"http://[::1]:8000", "[::1]:8000", "", "", "81920", true},
		{"https://relay.example/", "0.0.0.0:8417", "", "", "", true},
		{"https://relay.example:443", "0.0.0.0:443", "server.crt", "server.key", "", true},
		{"http://127.0.0.1:8417", "0.0.0.0:8417", "", "", "", false},
		{"http://relay.example", "", "", "", "", false},
		{"https://user@relay.example", "", "", "", "", false},
		{"https://relay.example?key=something", "", "", "", "", false},
		{"https://relay.example#", "", "", "", "", false},
		{"https://relay.example/path", "", "", "", "", false},
		{"https://relay.example:0", "", "", "", "", false},
		{"https://relay.example:99999", "", "", "", "", false},
		{"https://relay.example", "bad", "", "", "", false},
		{"https://relay.example", "", "server.crt", "", "", false},
		{"https://relay.example", "", "", "", "-1", false},
		{"", "", "", "", "", false},
	} {
		t.Run(test.url, func(t *testing.T) {
			t.Setenv("ATLAS_LISTEN", test.listen)
			t.Setenv("ATLAS_PUBLIC_URL", test.url)
			t.Setenv("ATLAS_TLS_CERT", test.cert)
			t.Setenv("ATLAS_TLS_KEY", test.key)
			t.Setenv("ATLAS_MAX_BYTES", test.size)
			cfg, err := readConfig(dir)
			if (err == nil) != test.valid {
				t.Fatalf("address validation returned %v", err)
			}
			if test.valid && (cfg.listen == "" || cfg.maxBytes <= 0 || strings.HasSuffix(cfg.url, "/")) {
				t.Fatal("unexpected startup settings")
			}
		})
	}
	t.Setenv("ATLAS_DATA_DIR", dir)
	if err := run(t.Context(), []string{"empty"}); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{nil, {"invalid"}, {"serve"}, {"pair"}, {"recover"}} {
		if err := run(t.Context(), args); err == nil {
			t.Fatalf("unexpected success for %v", args)
		}
	}
}

func TestDirectTLS(t *testing.T) {
	dir := privateDir(t)
	certFile, keyFile := writeCertificate(t, dir)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := listener.Addr().String()
	t.Setenv("ATLAS_DATA_DIR", dir)
	t.Setenv("ATLAS_LISTEN", address)
	t.Setenv("ATLAS_PUBLIC_URL", "https://"+address)
	t.Setenv("ATLAS_TLS_CERT", certFile)
	t.Setenv("ATLAS_TLS_KEY", keyFile)
	t.Setenv("ATLAS_MAX_BYTES", "")
	cfg, err := readConfig(dir)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	f := &fixture{cfg: cfg, done: make(chan error, 1), cancel: cancel}
	go func() { f.done <- serve(ctx, cfg, listener) }()
	t.Cleanup(func() { f.stop(t) })
	if err := run(t.Context(), []string{"healthcheck"}); err != nil {
		t.Fatal(err)
	}
	pair, err := localPair(cfg.dir)
	if err != nil || pair.URL != cfg.url {
		t.Fatalf("validate public address: %v", err)
	}
	cfg.url = "https://wrong.example"
	if err := healthcheck(cfg); err == nil {
		t.Fatal("accepted certificate for a different host")
	}
	cfg.cert = keyFile
	if err := healthcheck(cfg); err == nil {
		t.Fatal("accepted a key as a certificate")
	}
	f.stop(t)
	if err := run(t.Context(), []string{"healthcheck"}); err == nil {
		t.Fatal("stopped service reported ready")
	}
}

func writeCertificate(t *testing.T, dir string) (string, string) {
	t.Helper()
	temporary := httptest.NewTLSServer(http.NotFoundHandler())
	pair := temporary.TLS.Certificates[0]
	temporary.Close()
	der, err := x509.MarshalPKCS8PrivateKey(pair.PrivateKey)
	if err != nil {
		t.Fatal(err)
	}
	certFile := filepath.Join(dir, "cert.pem")
	keyFile := filepath.Join(dir, "key.pem")
	if err = os.WriteFile(certFile, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: pair.Certificate[0]}), 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(keyFile, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}), 0600); err != nil {
		t.Fatal(err)
	}
	return certFile, keyFile
}

func TestHealthcheckFailsClosed(t *testing.T) {
	t.Parallel()
	for _, raw := range []string{`{"ok":false}`, "invalid", "redirect"} {
		t.Run(raw, func(t *testing.T) {
			t.Parallel()
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/redirected" {
					if err := json.NewEncoder(w).Encode(object{"ok": true}); err != nil {
						t.Error(err)
					}
					return
				}
				if raw == "redirect" {
					http.Redirect(w, r, "/redirected", 302)
					return
				}
				if _, err := w.Write([]byte(raw)); err != nil {
					t.Error(err)
				}
			}))
			defer server.Close()
			if err := healthcheck(config{listen: server.Listener.Addr().String()}); err == nil {
				t.Fatal("invalid health check response")
			}
		})
	}
}

func TestHealthyAfterProcessStart(t *testing.T) {
	check, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := check.Addr().String()
	if err := check.Close(); err != nil {
		t.Fatal(err)
	}
	dir := privateDir(t)
	t.Setenv("ATLAS_DATA_DIR", dir)
	t.Setenv("ATLAS_LISTEN", address)
	t.Setenv("ATLAS_PUBLIC_URL", "http://"+address)
	t.Setenv("ATLAS_TLS_CERT", "")
	t.Setenv("ATLAS_TLS_KEY", "")
	t.Setenv("ATLAS_MAX_BYTES", "")
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- run(ctx, []string{"serve"}) }()
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(filepath.Join(dir, socketName)); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("control socket did not appear")
		}
		select {
		case err := <-done:
			t.Fatal(err)
		case <-time.After(5 * time.Millisecond):
		}
	}
	if err := run(t.Context(), []string{"healthcheck"}); err != nil {
		t.Fatal(err)
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if err := run(t.Context(), []string{"empty"}); err != nil {
		t.Fatal(err)
	}
}
