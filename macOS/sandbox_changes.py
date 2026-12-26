"""Подготовка локального сравнения без доступа модели к рабочей папке."""
import difflib
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import unicodedata


_MAX_FILE = 96 * 1024
_MAX_TOTAL = 256 * 1024
_SOURCE = frozenset("""
    html htm css scss less js jsx cjs mjs ts tsx vue svelte py swift go rs rb php
    kt kts c cc cpp h hpp m mm java cs lua luau sh sql md txt json yaml yml toml xml
""".split())
_PRIVATE = re.compile(r"(?:^|[._-])(?:env|secrets?|credentials?|tokens?|passwords?|"
                      r"private[-_]?key|id_rsa|id_ed25519|keychain|kubeconfig|netrc)(?:[._-]|$)", re.I)
_KEY = re.compile(
    r"-----BEGIN [\w ]*PRIVATE KEY-----|"
    r"\b(?:sk-[a-zA-Z0-9_-]{16,}|gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_\w{20,}|AKIA[A-Z0-9]{16})|"
    r"(?i:\b(?:api[_-]?key|[\w-]*token|password|passwd|secret|authorization)['\" ]*\s*[:=]\s*['\"]?\S{4,}|"
    r"\bbearer\s+[a-z0-9._~-]{8,}|://[^/\s:@]+:[^/\s@]+@)"
)
_DIR = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


def _check(ok, message):
    if not ok:
        raise ValueError(message)


def _path(value):
    _check(isinstance(value, (str, Path)) and Path(value).is_absolute()
           and ".." not in Path(value).parts and "\0" not in str(value),
           "Выберите локальную папку по полному пути.")
    path = Path(value)
    # В macOS системные каталоги /var и /tmp являются ссылками на /private.
    if len(path.parts) > 1 and path.parts[1] in ("tmp", "var") and Path("/", path.parts[1]).is_symlink():
        path = Path("/private", *path.parts[1:])
    _check(path != Path("/") and path.resolve(strict=False) == path, "Ссылки на каталоги не допускаются.")
    return path


def _source_name(name):
    _check(isinstance(name, str) and 0 < len(name) <= 400 and not any(
        c in "\\:" or unicodedata.category(c).startswith("C") for c in name),
        "Недопустимое имя исходника.")
    parts = name.split("/")
    _check(all(part and part == part.strip() and not part.startswith(".") and not _PRIVATE.search(part)
               for part in parts) and Path(name).suffix[1:].lower() in _SOURCE,
           "Нужны относительные пути к выбранным исходникам без скрытых или служебных файлов.")
    return parts


def _text(value):
    _check(isinstance(value, str) and "\0" not in value, "Поддерживаются только текстовые файлы UTF-8.")
    size = len(value.encode("utf-8"))
    _check(size <= _MAX_FILE, "Один исходник превышает 96 КиБ.")
    _check(not _KEY.search(value), "В исходнике обнаружен возможный секрет. Исключите этот файл.")
    return size


def _read(directory, parts):
    fd = os.dup(directory)
    try:
        for part in parts[:-1]:
            child = os.open(part, _DIR, dir_fd=fd)
            os.close(fd)
            fd = child
        entry = os.stat(parts[-1], dir_fd=fd, follow_symlinks=False)
        _check(stat.S_ISREG(entry.st_mode) and entry.st_nlink == 1, "Нужен обычный файл без ссылок.")
        handle = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
        with os.fdopen(handle, "rb") as stream:
            meta = os.fstat(handle)
            _check(os.path.samestat(entry, meta) and meta.st_size <= _MAX_FILE,
                   "Исходник изменился или превышает 96 КиБ.")
            raw = stream.read(_MAX_FILE + 1)
            _check(meta.st_mtime_ns == os.fstat(handle).st_mtime_ns and len(raw) == meta.st_size,
                   "Исходник изменился во время чтения.")
            return raw.decode("utf-8")
    finally:
        os.close(fd)


def context(root, paths):
    _check(isinstance(paths, list) and 1 <= len(paths) <= 12, "Выберите от одного до 12 исходников.")
    try:
        files, names, size = {}, set(), 0
        directory = os.open(_path(root), _DIR)
        try:
            for name in paths:
                parts = _source_name(name)
                canonical = unicodedata.normalize("NFC", name).casefold()
                _check(canonical not in names, "Файл указан дважды.")
                names.add(canonical)
                files[name] = _read(directory, parts)
                size += _text(files[name])
                _check(size <= _MAX_TOTAL, "Общий размер исходников превышает 256 КиБ.")
        finally:
            os.close(directory)
        content = json.dumps(files, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
        return {"files": files, "revision": hashlib.sha256(content).hexdigest()}
    except (OSError, RuntimeError, UnicodeError):
        raise ValueError("Исходники недоступны. Проверьте права, ссылки и кодировку UTF-8.") from None


def _diff(before, after):
    for name in sorted(before):
        lines = difflib.unified_diff(before[name].splitlines(True), after[name].splitlines(True),
                                     "a/" + name, "b/" + name)
        for line in lines:
            yield line
            if not line.endswith("\n"):
                yield "\n\\ No newline at end of file\n"


def propose(root, paths, revision, files, destination):
    snapshot = context(root, paths)
    _check(snapshot["revision"] == revision, "Исходники изменились. Запросите новое сравнение.")
    before = snapshot["files"]
    _check(isinstance(files, dict) and files and files.keys() <= before.keys(),
           "Разрешено менять только выбранные исходники.")
    after = {**before, **files}
    try:
        _check(sum(_text(value) for value in after.values()) <= _MAX_TOTAL, "Результат превышает 256 КиБ.")
        changed = sorted(name for name in before if before[name] != after[name])
        _check(changed, "Изменений в выбранных исходниках нет.")
        diff = "".join(_diff(before, after))
        dest = _path(destination)
        _check(not any(parent.samefile(root) for parent in dest.parents),
               "Папка сравнения должна быть вне рабочей папки.")
        dest.mkdir(mode=0o700)
        try:
            for folder, contents in (("original", before), ("changed", after)):
                for name, value in contents.items():
                    target = dest / folder / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with target.open("xb") as stream:
                        stream.write(value.encode())
            (dest / "changes.diff").write_text(diff, encoding="utf-8")
        except BaseException:
            shutil.rmtree(dest, ignore_errors=True)
            raise
        return {"files": changed, "diff": diff, "directory": str(dest)}
    except (OSError, RuntimeError, UnicodeError):
        raise ValueError("Не удалось создать отдельную копию. Проверьте папку назначения.") from None
