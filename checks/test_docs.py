"""Check internal guide links and reproduce the offline walkthrough with disposable files."""
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
GUIDES = [ROOT / 'README.md', ROOT / 'server/PROTOCOL.md', *sorted((ROOT / 'docs').glob('*.md'))]


class Guides(unittest.TestCase):
    def test_links_and_snippets(self):
        for guide in GUIDES:
            md = guide.read_text()
            paths = re.findall(r'\]\(([^\s)]+)\)', md)
            paths.extend(re.findall(r'(?:href|src|srcset)="([^"]+)"',md))
            self.assertEqual(md.count('```') % 2,0,guide.name)
            for raw in paths:
                uri = urlsplit(raw)
                if uri.scheme or uri.netloc:
                    continue
                target = (guide.parent / unquote(uri.path)).resolve() if uri.path else guide
                with self.subTest(page=guide.name,path=raw):
                    self.assertTrue(target.is_relative_to(ROOT) and target.exists())
                    if uri.fragment:
                        headings = re.findall(r'^#{1,6} (.*)$',target.read_text(),re.M)
                        self.assertIn(uri.fragment,[re.sub(r'[^\w -]','',s.lower()).replace(' ','-') for s in headings])
            for example in re.findall(r'```json\n(.*?)\n```',md,re.S):
                self.assertIsInstance(json.loads(example),dict)

    def test_folder_walkthrough(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            board = directory / 'example'
            def bridge(*args):
                return subprocess.check_output(
                    [sys.executable,'-B',ROOT/'bridge.py','--project',board,*args],text=True,cwd=directory)
            bridge('init','--name','Review')
            for name,html in (('address','<title>Address</title><button data-proto-goto="review">Continue</button>'),
                              ('review','<title>Review</title><h1>Ready</h1>')):
                path=directory/(name+'.html')
                path.write_text(html)
                bridge('add',path,'--id',name,'--flow','Delivery')
            self.assertEqual(len(json.loads(bridge('list'))),2)
            self.assertEqual(json.loads(bridge('links')),[{'from':'address','to':'review'}])
            bridge('check')
            output=directory/'demo.html'
            bridge('pack',output)
            self.assertIn('<script id="seed"',output.read_text())
            bridge('focus','address')
            bridge('play','review')
            bridge('fit')
            self.assertEqual(json.loads(bridge('status'))['screens'],2)


if __name__ == '__main__':
    unittest.main()
