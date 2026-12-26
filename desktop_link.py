"""Locate the running Atlas desktop library, starting the user's app if needed."""
import json
from pathlib import Path
import subprocess
import time
from urllib.parse import urlsplit
from urllib.request import build_opener, ProxyHandler, Request, HTTPRedirectHandler

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args):return None

def browser_url():
    record=Path.home()/'Library/Application Support/AtlasCanvas/address.json'
    client=build_opener(ProxyHandler({}),NoRedirect())
    def current():
        try:
            origin=json.loads(record.read_text())['origin']
            u=urlsplit(origin)
            if u.scheme!='http' or u.hostname!='127.0.0.1' or not u.port or origin!=f'http://127.0.0.1:{u.port}':return None
            req=Request(origin+'/api/status',headers={'X-Atlas-Client':'1'})
            with client.open(req,timeout=.6) as res:
                if json.loads(res.read(512)).get('app')=='local.artifactcanvas.Atlas':return origin
        except (OSError,ValueError,TypeError,KeyError):return None
    origin=current()
    if not origin:
        app=Path.home()/'Applications/Атлас.app'
        if not app.is_dir():raise ValueError('Приложение Атлас не установлено.')
        subprocess.run(['/usr/bin/open','-gj',str(app)],check=True,timeout=10)
        for _ in range(60):
            origin=current()
            if origin:break
            time.sleep(.15)
    if not origin:raise ValueError('Приложение пока не вернуло адрес локальной библиотеки.')
    return {'library':origin+'/library.html','examples':origin+'/examples/live.html','workspace':origin+'/index.html?workspace=1'}

