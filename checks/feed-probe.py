"""Run the native Atlas feed delegate against a private, signed, loopback-only release."""
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import platform
import plistlib
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid

from nacl.signing import SigningKey

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from macOS import release_feed

REGISTRY = Path('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        if not self.server.files or self.path.split('?')[0] != self.server.files[0][0]:
            self.send_error(404)
            return
        _,body = self.server.files.pop(0)
        self.send_response(200)
        self.send_header('Content-Type','application/xml')
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.end_headers()
        self.wfile.write(body)


def run(tools, root):
    key = SigningKey.generate()
    data, product = release_feed.release()
    arch = platform.machine()
    code = root/'FeedProbe'
    subprocess.run(['xcrun','--sdk','macosx','swiftc','-swift-version','5','-target',arch+'-apple-macos14.0',
                    '-F',tools,'-framework','Sparkle','-Xlinker','-rpath','-Xlinker','@executable_path/../Frameworks',
                    '-module-cache-path',os.environ.get('CLANG_MODULE_CACHE_PATH',root/'cache'),
                    ROOT/'macOS/Updates.swift',Path(__file__).with_suffix('.swift'),'-o',code],check=True)
    def sign(path):
        return subprocess.check_output([tools/'bin/sign_update','--ed-key-file','-','-p',path],
            input=base64.b64encode(bytes(key))+b'\n',timeout=10).decode().strip()
    dummy = root/'example.dmg'
    dummy.write_bytes(b'Not installed. This test checks metadata only.')
    sig = sign(dummy)
    with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
        server.files = []
        threading.Thread(target=server.serve_forever,daemon=True).start()
        for same in (False,True):
            ident='local.atlas.probe.'+uuid.uuid4().hex
            stable=f'/latest/download/atlas-{arch}.xml'
            info=dict(product,CFBundleIdentifier=ident,CFBundleExecutable='FeedProbe',CFBundleName='FeedProbe',
                      CFBundleDisplayName='FeedProbe',LSUIElement=True,
                      SUPublicEDKey=base64.b64encode(bytes(key.verify_key)).decode(),
                      SUFeedURL=f'http://127.0.0.1:{server.server_port}{stable}')
            info.pop('CFBundleURLTypes',None)
            if not same:
                info.update(CFBundleVersion='1',CFBundleShortVersionString='0.1.0')
            def feed(cpu,release=data):
                path=root/'feed.xml'
                path.write_bytes(release_feed.appcast(release,info,cpu,dummy.stat().st_size,sig,1760000000))
                sign(path)
                return path.read_bytes()
            real = feed(arch)
            server.files=[(stable,real)]
            if not same:
                preview=dict(data,version='99.0.2',build=data['build']+2)
                beta=f'/download/v99.0.2/atlas-{arch}.xml'
                earlier=dict(data,version='99.0.1',build=data['build']+1)
                server.files.extend([(stable,real.replace(b'Atlas for macOS',b'Other publisher')),
                                     (stable,feed(next(cpu for cpu in release_feed.ARCHS if cpu!=arch))),
                                     (beta,real),(beta,feed(arch,preview)),
                                     (f'/download/v99.0.1/atlas-{arch}.xml',feed(arch,earlier)),
                                     (stable,real)])
            bundle=root/(ident+'.app')
            exe=bundle/'Contents/MacOS/FeedProbe'
            exe.parent.mkdir(parents=True)
            shutil.copy2(code,exe)
            shutil.copytree(tools/'Sparkle.framework',bundle/'Contents/Frameworks/Sparkle.framework',symlinks=True)
            (bundle/'Contents/Info.plist').write_bytes(plistlib.dumps(info))
            subprocess.run(['codesign','--force','--sign','-','--timestamp=none',bundle],check=True)
            try:
                subprocess.run([exe,ROOT/'macOS/ReleaseNotes.json'],check=True,timeout=44,
                    env=dict(os.environ,HOME=str(root),CFFIXED_USER_HOME=str(root),TMPDIR=str(root)))
                if server.files:raise RuntimeError('Unconsumed feed fixtures')
            finally:
                if REGISTRY.is_file():
                    subprocess.run([REGISTRY,'-u',bundle],check=False,timeout=10)
        server.shutdown()


if __name__ == '__main__':
    if sys.platform != 'darwin' or os.environ.get('ATLAS_TESTING')!='1':
        raise SystemExit('Use ATLAS_TESTING=1 in a Mac GUI session.')
    with tempfile.TemporaryDirectory(prefix='atlas-feed-') as name:
        run(Path(sys.argv[1]).resolve(strict=True),Path(name))
