"""Recognize both install locations without opening any application."""
from pathlib import Path
import plistlib
import tempfile
import unittest

from desktop_link import installed_app


class DesktopLinkTests(unittest.TestCase):
    def test_selects_an_atlas_bundle_in_either_location(self):
        with tempfile.TemporaryDirectory() as tmp:
            locations = [Path(tmp)/'user',Path(tmp)/'system']
            self.assertIsNone(installed_app(locations))
            for folder,name in zip(locations,('Atlas.app','Атлас.app')):
                path=folder/name/'Contents'
                (path/'MacOS').mkdir(parents=True)
                (path/'MacOS/Atlas').touch()
                (path/'Info.plist').write_bytes(plistlib.dumps({
                    'CFBundleIdentifier':'local.artifactcanvas.Atlas' if folder==locations[1] else 'another.app',
                    'CFBundleExecutable':'Atlas'}))
            self.assertEqual(installed_app(locations),locations[1]/'Атлас.app')
            info=locations[0]/'Atlas.app/Contents/Info.plist'
            info.write_bytes((locations[1]/'Атлас.app/Contents/Info.plist').read_bytes())
            self.assertEqual(installed_app(locations),locations[0]/'Atlas.app')
