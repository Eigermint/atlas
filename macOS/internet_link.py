"""An explicitly enabled route to one pinned Atlas endpoint, never a generic proxy."""
import atexit
import json
import os
from pathlib import Path
import re
import secrets
import select
import subprocess
import threading
from urllib.parse import urlsplit

from direct import Direct
from team_store import local, require, save_local

DISABLED = 'Пробный обмен через интернет выключен на этом Mac.'
UNAVAILABLE = 'Для пробной связи нужен комплект Атласа с модулем интернет-соединения.'
FAILED = 'Не удалось открыть пробное соединение. Проверьте сеть и повторите попытку.'


def port(value):
    require(type(value) is int and 1 <= value <= 65535, FAILED)
    return value


class Link:
    def __init__(self, binary, config):
        self.process = subprocess.Popen([binary], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.DEVNULL, env={'PATH': '/usr/bin:/bin'})
        try:
            self.process.stdin.write(json.dumps(config).encode() + b'\n')
            self.process.stdin.flush()
            require(select.select([self.process.stdout], [], [], 16)[0], FAILED)
            info = json.loads(self.process.stdout.readline(1024))
            require(isinstance(info, dict), FAILED)
            if config['mode'] == 'host':
                self.id = info.get('id')
                require(isinstance(self.id, str) and re.fullmatch('[a-f0-9]{64}', self.id), FAILED)
                self.port = port(info.get('port')) if config['test'] else None
            else:
                self.port = port(info.get('port'))
        except (OSError, ValueError, TypeError):
            self.close()
            raise ValueError(FAILED) from None
        atexit.register(self.close)

    def alive(self):
        return self.process.poll() is None

    def close(self):
        atexit.unregister(self.close)
        self.process.stdin.close()
        try:
            self.process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()
        self.process.stdout.close()


class Internet:
    """Identity and consent are local. Peers never choose the listener or the destination port."""
    def __init__(self, store):
        self.store = store
        self.binary = os.environ.get('ATLAS_INTERNET_BINARY')
        self.relay = os.environ.get('ATLAS_RELAY_BINARY')
        self.test = os.environ.get('ATLAS_TESTING') == '1'
        self.available = bool(self.binary and self.relay and all(
            Path(p).is_absolute() and os.access(p, os.X_OK) for p in (self.binary, self.relay)))
        self.lock = threading.RLock()
        self.service = self.host = None
        self.guests = {}
        with store.db(False) as db:
            self.enabled = local(db, 'internet-enabled', False) is True
            self.url = local(db, 'internet-url', '')

    def settings(self):
        running = bool(self.host and self.host.alive())
        result = dict(available=self.available, enabled=self.enabled, hosting=bool(self.url),
                      url=self.url, running=running)
        if self.test and running:
            result['test_port'] = self.host.port
        return result

    def enable(self):
        require(self.available, UNAVAILABLE)
        with self.lock:
            self._set(True)

    def _set(self, enabled):
        with self.store.db() as db:
            save_local(db, 'internet-enabled', enabled)
        self.enabled = enabled
        self.store.notify()

    def serve(self):
        with self.lock:
            require(self.enabled and not self.store.stopping.is_set(), DISABLED)
            require(self.available, UNAVAILABLE)
            with self.store.db() as db:
                encrypted = local(db, 'internet-secret')
                if not encrypted:
                    require(not self.url, 'Не найден ключ устройства. Восстановите доступ.')
                    encrypted = self.store.vault.seal(secrets.token_hex(32))
                    save_local(db, 'internet-secret', encrypted)
                secret = self.store.vault.open(encrypted)
            if self.host and not self.host.alive():
                self.host.close()
                self.host = None
            if not self.service:
                self.service = Direct(self.store.path.parent / 'Internet', Path(self.relay),
                                      '127.0.0.1', urlsplit(self.url).port if self.url else 0)
            try:
                local_server = self.service.start()
                number = port(urlsplit(local_server['url']).port)
                if not self.host:
                    self.host = Link(self.binary, dict(mode='host', secret=secret, port=number, test=self.test))
                url = f'iroh://{self.host.id}:{number}'
                require(not self.url or url == self.url, 'Адрес этого Mac изменился. Проверьте данные подключения.')
                if not self.url:
                    with self.store.db() as db:
                        save_local(db, 'internet-url', url)
                    self.url = url
                return dict(url=url, pin=local_server['pin'])
            except (OSError, ValueError):
                self._stop_host()
                raise

    def route(self, url):
        with self.lock:
            require(self.enabled and not self.store.stopping.is_set(), DISABLED)
            require(self.available, UNAVAILABLE)
            if url == self.url:
                if not self.host or not self.host.alive():
                    self.serve()
                return port(urlsplit(self.url).port)
            current = self.guests.get(url)
            if not current or not current.alive():
                if current:
                    current.close()
                target = urlsplit(url)
                config = dict(mode='guest', peer=target.hostname, test=self.test)
                if self.test:
                    config['test_port'] = port(int(os.environ.get('ATLAS_INTERNET_TEST_PORT', '0')))
                self.guests[url] = Link(self.binary, config)
            return self.guests[url].port

    def forget(self, url):
        with self.lock:
            guest = self.guests.pop(url, None)
            if guest:
                guest.close()

    def _stop_host(self):
        if self.host:
            self.host.close()
            self.host = None
        if self.service:
            self.service.stop()
            self.service = None

    def close(self, pause=False):
        with self.lock:
            if pause:
                self._set(False)
            for url in list(self.guests):
                self.forget(url)
            self._stop_host()
