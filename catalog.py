"""Index local Atlas canvases and standalone HTML in the library folders."""
import json
import re
import sys
import tempfile
import os
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent
SEED = re.compile(r'<script id="seed" type="application/json">(.*?)</script>', re.S)

class Title(HTMLParser):
    def __init__(self):
        super().__init__()
        self.inside=False
        self.title=''
    def handle_starttag(self,tag,attrs):
        if tag=='title': self.inside=True
    def handle_endtag(self,tag):
        if tag=='title': self.inside=False
    def handle_data(self,value):
        if self.inside:self.title+=value

def index_file(root,path):
    raw=path.read_text(encoding='utf-8-sig')
    match=SEED.search(raw)
    rel=path.relative_to(root).as_posix()
    row={'id':'disk:'+rel,'time':int(path.stat().st_mtime*1000)}
    if match:
        data=json.loads(match[1])
        screens=data['screens']
        if data.get('schema')!=1 or not isinstance(screens,list):raise ValueError('Unknown Atlas format')
        # Thumbnails need at most three screens and their local styles and assets.
        cover=screens[:3]
        files={s['file']:data['files'][s['file']] for s in cover}
        files.update({p:v for p,v in data['files'].items() if p.endswith('.css')})
        text='\n'.join(files.values())
        files.update({p:v for p,v in data['files'].items() if isinstance(v,str) and v.startswith('data:') and Path(p).name in text})
        row.update(kind='board',title=data.get('name') or path.stem,count=len(screens),href=quote(rel,safe='/'),
                   index=[{k:s.get(k,'') for k in ('id','title','page','section','flow')} for s in screens],
                   preview={'screens':cover,'files':files,'css':data.get('css',[])})
        if rel in ('index.html','examples/live.html'):
            row['seedKey']=data.get('key')
    else:
        title=Title();title.feed(raw)
        pkg={'schema':1,'key':row['id'],'name':title.title or path.stem,'files':{path.name:raw},'screens':[{'id':'main','file':path.name,'title':title.title or path.stem}]}
        row.update(kind='artifact',title=pkg['name'],count=1,package=pkg)
    return row

def refresh(root=ROOT, destination=None):
    destination=destination or root/'library-data.js'
    files=[root/'index.html',root/'examples'/'live.html']
    demo_root=root/'examples'/'screens'; demo_manifest=demo_root/'screens.json'
    sizes={}
    if demo_manifest.is_file():
        for screen in json.loads(demo_manifest.read_text())['screens']:
            p=(demo_root/screen['file']).resolve()
            if p.is_relative_to(demo_root) and p.is_file():
                files.append(p);sizes[p]={k:screen[k] for k in ('width','height') if k in screen}
    for folder in ('exports','artifacts'):
        directory=root/folder
        if directory.is_dir():
            files.extend(sorted(p for p in directory.rglob('*') if p.suffix.lower() in ('.html','.htm')))
    rows=[]
    for p in files:
        if p.is_file() and p.resolve()==p:
            try:
                row=index_file(root,p)
                if p in sizes and row['kind']=='artifact':row['package']['screens'][0].update(sizes[p])
                rows.append(row)
            except (OSError,ValueError,TypeError,KeyError) as err:print(f'Пропущен {p.name}: {err}',file=sys.stderr)
    content='globalThis.atlasDiskCatalog='+json.dumps(rows,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c')+';\n'
    with tempfile.NamedTemporaryFile(dir=destination.parent,delete=False,mode='w',encoding='utf-8') as out:
        out.write(content)
    os.replace(out.name,destination)
    return len(rows)
if __name__=='__main__':print('В каталоге:',refresh())
