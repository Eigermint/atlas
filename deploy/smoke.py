"""Verify the release on a disposable GitHub-hosted Linux runner."""
import base64
from contextlib import closing
import http.client
import json
import os
from pathlib import Path
import platform
import runpy
import secrets
import shutil
import socket
import ssl
import subprocess
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
STATE = Path("/var/lib/atlas-sync")
DOMAIN = "atlas.localhost"
MODE = os.environ.get("MODE", "docker")
PROXY = os.environ.get("PROXY", "external")


def check(ok, message):
    if not ok:
        raise SystemExit(message)


def command(*args, **kwargs):
    return subprocess.run(args, text=True, check=True, **kwargs)


def make(folder, *args, fail=False, capture=False, password=""):
    print("make", *args, flush=True)
    proc = subprocess.run(["make", "--no-print-directory", *args], cwd=folder, text=True,
                          input=password, stdout=subprocess.PIPE if capture else None,
                          env={k: v for k, v in os.environ.items() if not k.startswith("MAKE")})
    check((proc.returncode != 0) == fail, f"Unexpected result from make {args[0]} (exit code {proc.returncode})")
    return proc.stdout


def connection():
    conn = http.client.HTTPConnection("127.0.0.1", 8417, timeout=5)
    if PROXY == "caddy":
        certificate = STATE / "caddy/caddy/pki/authorities/local/root.crt"
        pem = command("sudo", "cat", certificate, stdout=subprocess.PIPE).stdout
        ctx = ssl.create_default_context(cadata=pem)
        conn.sock = ctx.wrap_socket(socket.create_connection(("127.0.0.1", 443), 5),
                                    server_hostname=DOMAIN)
    return conn


def wait_for_https():
    if PROXY != "caddy":
        return
    # The local root CA can exist before Caddy has issued the host certificate.
    # Retry only a read-only health check. Never resubmit the one-time pairing code.
    deadline = time.monotonic() + 15
    while True:
        try:
            with closing(connection()) as conn:
                conn.request("GET", "/health", headers={"Host": DOMAIN})
                status = conn.getresponse().status
                if status == 200:
                    return
                check(status in (502, 503, 504), f"Unexpected HTTPS health status {status}")
                reason = f"HTTP {status}"
        except ssl.SSLError as error:
            if getattr(error, "reason", None) != "TLSV1_ALERT_INTERNAL_ERROR":
                raise
            reason = str(error)
        except (ConnectionError, TimeoutError) as error:
            reason = str(error)
        check(time.monotonic() < deadline, f"Caddy HTTPS health check timed out: {reason}")
        time.sleep(0.25)


def request(token, method, data, expected=(200,)):
    with closing(connection()) as conn:
        conn.request("POST", "/v1/" + method, json.dumps(data), {
            "Host": DOMAIN, "Content-Type": "application/json", "Authorization": "Bearer " + token,
        })
        result = conn.getresponse()
        check(result.status in expected, f"HTTP {result.status} for /v1/{method}")
        return json.load(result)


def check_local_ports(bundle):
    admin = runpy.run_path(str(bundle / "deploy/admin.py"))
    local = admin["caddy_address"](DOMAIN)
    public = admin["caddy_address"]("atlas.example.org")
    check(local == "127.0.0.1" and public == "", "Unexpected Caddy bind address")
    # Another service on the runner may already be listening on 127.0.0.2:443.
    for address in ("127.0.0.2", local):
        with socket.socket() as listener:
            listener.bind((address, 0))
            listener.listen()
            port = listener.getsockname()[1]
            if address != local:
                admin["check_port"](local, port)
            try:
                admin["check_port"](public if address != local else local, port)
            except SystemExit as error:
                check(isinstance(error.__context__, OSError), "Unexpected installation failure")
            else:
                raise SystemExit("The installer missed a port conflict")


def smoke(temp):
    name = "atlas-linux-" + {"x86_64": "amd64", "aarch64": "arm64"}[platform.machine()]
    command("sha256sum", "--check", "SHA256SUMS", cwd=DIST)
    command("tar", "-xzf", DIST / f"{name}.tar.gz", "-C", temp)
    bundle = temp / name
    select = [f"MODE={MODE}", f"PROXY={PROXY}"]
    install = ["install", *select, "DOMAIN=" + DOMAIN]
    make(bundle, "doctor")
    make(bundle, "install", *select, "DOMAIN=https://invalid.domain", fail=True)
    if PROXY == "caddy":
        check_local_ports(bundle)
    make(bundle, *install)
    try:
        make(bundle, "status")
        make(bundle, "install", *select, "DOMAIN=other.localhost", fail=True)
        for _ in range(25):
            if PROXY != "caddy" or subprocess.run(
                    ["sudo", "test", "-f", STATE / "caddy/caddy/pki/authorities/local/root.crt"]).returncode == 0:
                break
            time.sleep(0.5)
        listings = command("ss", "-ltn", "sport = :8417", stdout=subprocess.PIPE).stdout.splitlines()[1:]
        check(all(row.split()[3] == "127.0.0.1:8417" for row in listings), "The service port is exposed outside loopback")
        if PROXY == "caddy" and MODE == "native":
            listeners = command("ss", "-Hltn", "( sport = :80 or sport = :443 )",
                                stdout=subprocess.PIPE).stdout.splitlines()
            check({"127.0.0.1:80", "127.0.0.1:443"} <= {row.split()[3] for row in listeners},
                  "Local Caddy must listen only on loopback")
        if MODE == "docker":
            port = command("sudo", "docker", "ps", "--filter", "label=com.docker.compose.service=sync",
                           "--format", "{{.Ports}}", stdout=subprocess.PIPE).stdout.strip()
            check(port == ("127.0.0.1:8417->8417/tcp" if PROXY == "external" else ""),
                  "Published port does not match the proxy mode")
            if PROXY == "caddy":
                ports = command("sudo", "docker", "ps", "--filter", "label=com.docker.compose.service=caddy",
                                "--format", "{{.Ports}}", stdout=subprocess.PIPE).stdout.strip()
                check(set(ports.split(", ")) == {"127.0.0.1:80->80/tcp", "127.0.0.1:443->443/tcp"},
                      "Local Caddy is exposed outside loopback")
        user, guest, device, member = [secrets.token_hex(32) for _ in range(4)]
        project = {"project": secrets.token_hex(16)}
        wait_for_https()
        pair = json.loads(make(bundle, "pair", capture=True))
        check(pair["url"] == "https://" + DOMAIN and pair["expires"] > time.time(), "Invalid pairing response")
        request(user, "pair", {"device": device, "code": pair["code"]})
        request(guest, "pair", {"device": member, "code": pair["code"]}, (403,))
        request(user, "create", project)
        invitation = dict(project, invite=secrets.token_hex(16))
        request(user, "invite", dict(invitation, role="editor"))
        request(guest, "join", dict(invitation, device=member))
        request(user, "accept", dict(project, device=member))
        packet = base64.b64encode(secrets.token_bytes(64)).decode()
        request(user, "push", dict(project, epoch=1, op=secrets.token_hex(16), body=packet))
        make(bundle, *install)
        make(bundle, "restart")
        wait_for_https()
        make(bundle, "pair", fail=True, capture=True)
        check(request(guest, "pull", dict(project, after=0))["events"][0]["body"] == packet,
              "Could not retrieve the original packet after restart")
        password = secrets.token_hex(32) + "\n"
        result = make(bundle, "backup", capture=True, password=password)
        archive = next(line for line in result.splitlines() if line.startswith(str(STATE / "backups/")))
        request(user, "revoke", dict(project, device=member))
        upgrade = temp / "upgrade"
        shutil.copytree(bundle, upgrade)
        manifest = upgrade / "release.json"
        metadata = json.loads(manifest.read_text())
        metadata["version"] = "smoke-update"
        manifest.write_text(json.dumps(metadata))
        make(upgrade, "update", "VERSION=smoke-update", password=password)
        make(upgrade, "rollback", password=password)
        wait_for_https()
        request(guest, "status", project, (403,))
        make(bundle, "stop")
        make(bundle, "restore", "BACKUP=" + archive, fail=True, password=password)
        # Preserve the synthetic database before initializing an empty instance.
        command("sudo", "mv", STATE / "data/atlas.db", STATE / "before-restore.db")
        make(bundle, "start")
        make(bundle, "stop")
        make(bundle, "restore", "BACKUP=" + archive, fail=True, password=secrets.token_hex(32) + "\n")
        make(bundle, "restore", "BACKUP=" + archive, password=password)
        make(bundle, "start")
        make(bundle, "status")
        wait_for_https()
        check(request(user, "pull", dict(project, after=0))["events"][0]["body"] == packet,
              "Could not retrieve the original packet after recovery")
        request(guest, "status", project, (401, 403))
        logs = make(bundle, "logs", capture=True)
        check(not any(value in logs for value in (pair["code"], user, guest, packet)),
              "Logs contain participant data")
    finally:
        make(bundle, "stop")


if __name__ == "__main__":
    check(os.environ.get("GITHUB_ACTIONS") == "true" and
          os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted" and platform.system() == "Linux",
          "This check requires a disposable GitHub-hosted runner")
    check(MODE in ("native", "docker") and PROXY in ("caddy", "external"), "Invalid mode")
    check(not STATE.exists() and not Path("/opt/atlas-sync").exists(), "The service is already installed")
    with tempfile.TemporaryDirectory() as work:
        smoke(Path(work))
