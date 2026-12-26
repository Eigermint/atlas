"""Install and maintain a verified Atlas release on a single server."""
import fcntl
import getpass
import grp
import hashlib
import json
import os
from pathlib import Path
import platform
import pwd
import re
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time


BUNDLE = Path(__file__).resolve().parents[1]
APP = Path("/opt/atlas-sync")
CURRENT = APP / "current"
PREVIOUS = APP / "previous"
STATE = Path("/var/lib/atlas-sync")
DATA = STATE / "data"
SETTINGS = APP / "settings.json"
UNITS = Path("/etc/systemd/system")
SERVICE = "atlas-sync"
PROXY = "atlas-sync-caddy"
ARCH = {"x86_64": "amd64", "aarch64": "arm64"}.get(platform.machine())


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def output(*args):
    return run(*args, stdout=subprocess.PIPE, text=True).stdout.strip()


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def manifest(root):
    path = root / "release.json"
    require(path.is_file(), "Run make linux-release first and extract the archive for your CPU architecture.")
    info = json.loads(path.read_text())
    require(info["arch"] == ARCH, f"Use the Linux {ARCH} release")
    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._+-]{0,80}", info["version"]), "Invalid version")
    require(info["storage"] == 1, "Incompatible storage format")
    for name, digest in info["files"].items():
        file = root / name
        require(not Path(name).is_absolute() and ".." not in Path(name).parts
                and file.resolve() == file and file.is_file() and sha(file) == digest,
                f"Release integrity check failed. Check {name}")
    return info


def options(mode, domain, proxy):
    require(mode in ("docker", "native"), "Choose MODE=docker or MODE=native")
    require(proxy in ("caddy", "external"), "Choose PROXY=caddy or PROXY=external")
    domain = domain.lower()
    labels = domain.split(".")
    require(len(domain) <= 253 and len(labels) >= 2 and not labels[-1].isdigit()
            and all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", s) for s in labels),
            "Set DOMAIN to a hostname such as atlas.example.org without a scheme, path, or port")
    return {"mode": mode, "domain": domain, "proxy": proxy}


def units(cfg):
    names = [SERVICE, PROXY] if cfg["proxy"] == "caddy" else [SERVICE]
    return [name + ".service" for name in names]


def ca_file():
    for path in ("/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt"):
        if Path(path).is_file():
            return path
    raise SystemExit("Install ca-certificates")


def doctor():
    print(platform.platform(), ARCH, "systemd:", Path("/run/systemd/system").is_dir())
    for name in ("runuser", "useradd", "gpg", "systemctl", "docker"):
        print(name, shutil.which(name) or "not found")
    print("Trusted CA certificates", ca_file())
    run("df", "-h", "/", "/var")
    if shutil.which("timedatectl"):
        subprocess.run(["timedatectl", "status"])
    if shutil.which("docker"):
        subprocess.run(["docker", "compose", "version"])
    if shutil.which("ss"):
        run("ss", "-ltn", "( sport = :80 or sport = :443 or sport = :8417 )")
    if (BUNDLE / "release.json").exists():
        print("Verified release files for version", manifest(BUNDLE)["version"])
    else:
        print("Source checkout. Run make linux-release to build the installation archives.")


def caddy_address(domain):
    return "127.0.0.1" if domain.endswith(".localhost") else ""


def check_port(address, port):
    with socket.socket() as sock:
        try:
            sock.bind((address, port))
        except OSError as exc:
            hint = " For an existing proxy, use PROXY=external." if port != 8417 else ""
            raise SystemExit(f"Port {port} is unavailable. {exc}.{hint}")


def preflight(cfg, fresh):
    for name in ("gpg", "useradd", "runuser"):
        require(shutil.which(name), f"Missing command: {name}")
    ca_file()
    if cfg["mode"] == "docker":
        engine = output("docker", "version", "--format", "{{.Server.Version}}")
        compose = output("docker", "compose", "version", "--short").lstrip("v")
        require(int(engine.split(".")[0]) >= 28, "Docker Engine 28 or later is required")
        require(tuple(map(int, compose.split(".")[:2])) >= (2, 20), "Docker Compose 2.20 or later is required")
        if fresh:
            matched = output("docker", "ps", "-aq", "--filter", "label=com.docker.compose.project=atlas-sync")
            volumes = output("docker", "volume", "ls", "-q").splitlines()
            require(not matched and not ({"atlas-sync_packets", "atlas-sync_certificates"} & set(volumes)),
                    "An atlas-sync Docker project or volume already exists")
    else:
        require(Path("/run/systemd/system").is_dir(), "MODE=native requires a running systemd instance")
    if not fresh:
        return
    if cfg["proxy"] == "caddy":
        for port in (80, 443):
            check_port(caddy_address(cfg["domain"]), port)
    if cfg["mode"] == "native" or cfg["proxy"] == "external":
        check_port("127.0.0.1", 8417)
    for unit in units(cfg):
        require(not os.path.lexists(UNITS / unit), f"{unit} already exists")
        if cfg["mode"] == "native":
            state = subprocess.run(["systemctl", "show", "-p", "LoadState", "--value", unit],
                                   stdout=subprocess.PIPE, text=True)
            require(state.stdout.strip() == "not-found", f"Service {unit} already exists or is unavailable")
        for lookup in (pwd.getpwnam, grp.getgrnam):
            try:
                lookup(unit.removesuffix(".service"))
            except KeyError:
                continue
            raise SystemExit(f"{unit} requires a dedicated system user and group")


def identity(user):
    account = pwd.getpwnam(user)
    require(account.pw_uid > 0 and account.pw_gid > 0, "The service must run without root privileges")
    return account.pw_uid, account.pw_gid


def configure(cfg):
    require(not os.path.lexists(APP) and not os.path.lexists(STATE),
            "An installation directory already exists. Check /opt/atlas-sync and /var/lib/atlas-sync before installing.")
    APP.mkdir(mode=0o755)
    STATE.mkdir(mode=0o711)
    runtime = [f"ATLAS_DOMAIN={cfg['domain']}", f"ATLAS_PUBLIC_URL=https://{cfg['domain']}",
               f"ATLAS_CA_FILE={ca_file()}"]
    address = caddy_address(cfg["domain"])
    if cfg["proxy"] == "caddy" and address:
        if cfg["mode"] == "native":
            runtime.append(f"ATLAS_DEFAULT_BIND=default_bind {address}")
        else:
            runtime.append(f"ATLAS_PUBLISH_PREFIX={address}:")
    for service, path, key in [(SERVICE, DATA, "SYNC"), (PROXY, STATE / "caddy", "CADDY")]:
        if service == PROXY and cfg["proxy"] == "external":
            continue
        run("useradd", "--system", "--user-group", "--no-create-home", "--home-dir", path,
            "--shell", "/usr/sbin/nologin", service)
        uid, gid = identity(service)
        path.mkdir(mode=0o700)
        os.chown(path, uid, gid)
        if cfg["mode"] == "docker" and Path("/sys/fs/selinux/enforce").exists():
            run("chcon", "-t", "container_file_t", path)
        runtime.append(f"ATLAS_{key}_ID={uid}:{gid}")
    (APP / "runtime.env").write_text("\n".join(runtime) + "\n")
    SETTINGS.write_text(json.dumps(cfg))


def compose(cfg, *args, root=CURRENT):
    release = root.resolve()
    folder = release / "deploy"
    return ["docker", "compose", "-p", SERVICE, "--env-file", APP / "runtime.env",
            "--env-file", release / "image.env", "-f", folder / "compose.yaml",
            "-f", folder / f"compose.{cfg['proxy']}.yaml", *args]


def stage(cfg):
    info = manifest(BUNDLE)
    tag = sha(BUNDLE / "release.json")
    target = APP / tag
    if not target.is_dir():
        with tempfile.TemporaryDirectory(dir=APP) as tmp:
            release = Path(tmp) / "release"
            for name in (*info["files"], "release.json"):
                dest = release / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(BUNDLE / name, dest)
                dest.chmod(0o755 if name.startswith("bin/") else 0o644)
            (release / "image.env").write_text(f"ATLAS_TAG={tag}\n")
            require(manifest(release) == info, "Release files changed during installation")
            release.rename(target)
    require(manifest(target) == info, "The installed release is damaged")
    if cfg["mode"] == "docker":
        run(*compose(cfg, "build", root=target))
    return target


def link(path, target):
    temp = APP / (path.name + ".next")
    temp.unlink(missing_ok=True)
    temp.symlink_to(target)
    temp.replace(path)


def native_command(cfg, command, folder=DATA):
    return ["runuser", "-u", SERVICE, "--", "env", f"ATLAS_DATA_DIR={folder}",
            f"ATLAS_PUBLIC_URL=https://{cfg['domain']}", "ATLAS_LISTEN=127.0.0.1:8417",
            CURRENT / "bin/atlas-sync", command]


def check_units(cfg):
    for unit in units(cfg):
        run("systemctl", "is-active", unit)


def service(cfg, action):
    docker = cfg["mode"] == "docker"
    if action == "start":
        if docker:
            run(*compose(cfg, "up", "-d", "--no-build", "--wait", "--wait-timeout", "65"))
        else:
            for unit in units(cfg):
                path = UNITS / unit
                expected = CURRENT / "deploy" / unit
                if not os.path.lexists(path):
                    shutil.copyfile(expected, path)
                require(not path.is_symlink() and sha(path) == sha(expected),
                        f"Service {unit} has been modified. Compare it with the unit file in the release.")
            run("systemctl", "daemon-reload")
            run("systemctl", "enable", "--now", *units(cfg))
            for _ in range(40):
                time.sleep(0.25)
                if subprocess.run(native_command(cfg, "healthcheck"), stderr=subprocess.DEVNULL).returncode == 0:
                    check_units(cfg)
                    return
            raise SystemExit("No response from /health. Check make logs")
    elif action == "stop":
        if docker:
            run(*compose(cfg, "stop"))
        else:
            run("systemctl", "disable", "--now", *units(cfg))
    elif action == "logs":
        if docker:
            run(*compose(cfg, "logs", "--tail=100", "--no-color"))
        else:
            run("journalctl", "--no-pager", "-n", "100", *[f"--unit={u}" for u in units(cfg)])
    elif action == "pair":
        args = compose(cfg, "exec", "-T", "sync", "/atlas-sync", "pair") if docker else native_command(cfg, "pair")
        run(*args)
    elif action == "status":
        print(manifest(CURRENT.resolve())["version"], cfg, flush=True)
        if docker:
            run(*compose(cfg, "ps", "-a"))
            run(*compose(cfg, "exec", "-T", "sync", "/atlas-sync", "healthcheck"))
            if cfg["proxy"] == "caddy":
                run(*compose(cfg, "exec", "-T", "caddy", "/caddy", "validate",
                             "--config", "/Caddyfile", "--adapter", "caddyfile"))
        else:
            check_units(cfg)
            run(*native_command(cfg, "healthcheck"))


def stopped(cfg):
    if cfg["mode"] == "docker":
        return not output(*compose(cfg, "ps", "-q"))
    return all(output("systemctl", "show", "-p", "ActiveState", "--value", unit)
               in ("inactive", "failed") for unit in units(cfg))


def password(confirm=False):
    if sys.stdin.isatty():
        value = getpass.getpass("Backup passphrase: ")
        if confirm:
            require(value == getpass.getpass("Repeat passphrase: "), "Passphrases do not match")
    else:
        value = sys.stdin.readline().rstrip("\r\n")
    require(len(value) >= 12, "Use a passphrase of at least 12 characters")
    return (value + "\n").encode()


def gpg(home, secret, source, target, decrypt=False):
    command = ["gpg", "--no-options", "--homedir", home, "--batch", "--no-symkey-cache",
               "--pinentry-mode", "loopback", "--passphrase-fd", "0", "--output", target]
    run(*command, *(["--decrypt"] if decrypt else ["--cipher-algo", "AES256", "--symmetric"]),
        source, input=secret)


def backup(folder, secret):
    info = manifest(CURRENT.resolve())
    require((DATA / "atlas.db").is_file() and not (DATA / "atlas.db").is_symlink(),
            "Installed database not found")
    backups = STATE / "backups"
    backups.mkdir(mode=0o700, exist_ok=True)
    metadata = {**json.loads(SETTINGS.read_text()), "storage": info["storage"], "version": info["version"]}
    (folder / "metadata.json").write_text(json.dumps(metadata))
    with tarfile.open(folder / "backup.tar", "w") as archive:
        archive.add(folder / "metadata.json", arcname="metadata.json")
        archive.add(DATA / "atlas.db", arcname="atlas.db")
    encrypted = folder / "backup.gpg"
    gpg(folder, secret, folder / "backup.tar", encrypted)
    destination = backups / f"atlas-{time.time_ns()}.tar.gpg"
    encrypted.rename(destination)
    print(destination, flush=True)


def restore(cfg, archive):
    require(archive.is_absolute() and archive.is_file(), "Set BACKUP=/absolute/path/to/archive")
    require(stopped(cfg), "Run make stop on a clean, isolated instance")
    run(*native_command(cfg, "empty"))
    info = manifest(CURRENT.resolve())
    with tempfile.TemporaryDirectory(dir=STATE) as private, tempfile.TemporaryDirectory(dir=DATA) as stage_dir:
        tmp, stage_dir = Path(private), Path(stage_dir)
        gpg(tmp, password(), archive, tmp / "backup.tar", decrypt=True)
        with tarfile.open(tmp / "backup.tar", "r:") as src:
            members = src.getmembers()
            require([m.name for m in members] == ["metadata.json", "atlas.db"]
                    and all(m.isfile() for m in members) and members[0].size < 4096,
                    "Invalid backup structure")
            meta = json.load(src.extractfile(members[0]))
            require(meta["domain"] == cfg["domain"] and meta["storage"] == info["storage"]
                    and meta["version"] == info["version"], "The domain, version, and storage format must match the backup")
            db = stage_dir / "atlas.db"
            with src.extractfile(members[1]) as source, db.open("xb") as target:
                shutil.copyfileobj(source, target)
        db.chmod(0o600)
        for path in (db, stage_dir):
            os.chown(path, *identity(SERVICE))
        run(*native_command(cfg, "recover", stage_dir))
        require(stopped(cfg), "The service started during recovery")
        db.replace(DATA / "atlas.db")
    print("Backup restored. Run make start, then confirm participant devices again.")


def change_version(cfg, target):
    current = CURRENT.resolve()
    require(manifest(target)["storage"] == manifest(current)["storage"], "Incompatible storage format")
    require(current != target, "This version is already installed")
    if cfg["mode"] == "native":
        for unit in units(cfg):
            require(sha(UNITS / unit) == sha(target / "deploy" / unit),
                    f"Unit file {unit} has changed. Compare the service settings before updating.")
    was_stopped = stopped(cfg)
    secret = password(confirm=True)
    if not was_stopped:
        service(cfg, "stop")
    try:
        with tempfile.TemporaryDirectory(dir=STATE) as tmp:
            backup(Path(tmp), secret)
        link(CURRENT, target)
        if not was_stopped:
            service(cfg, "start")
        link(PREVIOUS, current)
    except BaseException:
        if not was_stopped and CURRENT.resolve() == target:
            service(cfg, "stop")
        link(CURRENT, current)
        if not was_stopped:
            service(cfg, "start")
        raise


def admin(action, mode, domain, proxy, version, archive):
    fresh = not SETTINGS.exists()
    if action == "install":
        cfg = options(mode or "docker", domain, proxy or "caddy")
        if not fresh:
            require(json.loads(SETTINGS.read_text()) == cfg,
                    "The installation settings differ. Migration is not automatic.")
        manifest(BUNDLE)
        preflight(cfg, fresh)
        if fresh:
            configure(cfg)
        if not CURRENT.exists():
            link(CURRENT, stage(cfg))
        require(sha(CURRENT / "release.json") == sha(BUNDLE / "release.json"),
                "A different release is already installed. Use make update VERSION=…")
        service(cfg, "start")
        return
    require(not fresh and CURRENT.is_dir(), "Run make install first")
    cfg = options(**json.loads(SETTINGS.read_text()))
    if action == "restore":
        restore(cfg, Path(archive))
    elif action == "backup":
        secret = password(confirm=True)
        was_stopped = stopped(cfg)
        if not was_stopped:
            service(cfg, "stop")
        try:
            with tempfile.TemporaryDirectory(dir=STATE) as tmp:
                backup(Path(tmp), secret)
        finally:
            if not was_stopped:
                service(cfg, "start")
    elif action == "update":
        require(version and version == manifest(BUNDLE)["version"],
                "Run make update VERSION=… from the verified release matching that version")
        require(version != manifest(CURRENT.resolve())["version"], "This version is already installed")
        preflight(cfg, False)
        change_version(cfg, stage(cfg))
    elif action == "rollback":
        require(PREVIOUS.exists(), "No previous version is available")
        change_version(cfg, PREVIOUS.resolve())
    elif action == "restart":
        service(cfg, "stop")
        service(cfg, "start")
    elif action in ("stop", "start", "status", "logs", "pair"):
        service(cfg, action)
    else:
        raise SystemExit("Unknown command. Run make help")


def main():
    require(sys.platform == "linux" and ARCH, "Supported platforms are Linux amd64 and arm64")
    action = sys.argv[1]
    if action == "doctor":
        doctor()
        return
    args = sys.argv[2:] or [os.getenv(key, "") for key in ("MODE", "DOMAIN", "PROXY", "VERSION", "BACKUP")]
    if os.geteuid():
        os.execvp("sudo", ["sudo", "--", "/usr/bin/python3", "-I", str(Path(__file__).resolve()), action, *args])
    os.umask(0o022)
    os.environ.clear()
    os.environ.update(PATH="/usr/sbin:/usr/bin:/sbin:/bin", HOME="/root", LANG="C.UTF-8",
                      DOCKER_HOST="unix:///var/run/docker.sock")
    with open("/run/atlas-sync.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        admin(action, *args)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, tarfile.TarError, subprocess.CalledProcessError) as error:
        sys.exit(f"Operation stopped. {error}")
