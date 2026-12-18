"""Fast web entries are derived only from the verified static files."""
import base64
import gzip
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from accelerate import combine_css, workspace_entry
from verify_pages import fingerprint
from workspace_site import LIGHT_PL, light_entry


class TestStartup(unittest.TestCase):
    def test_only_compiler_output_names_can_be_requested_on_startup(self):
        css, js = 'entry-0123456789abcdef.css', 'entry-ABCDEFGH.js'
        for invalid in [[], [js], [css], [js, css], [css, js, js],
                        [css, '../'+js], [css, 'https://example.invalid/'+js],
                        [css, js+'?action=save'], [css, js, 'science-worker.mjs']]:
            with self.assertRaisesRegex(ValueError, 'preload list'):
                workspace_entry({}, None, invalid)

    def test_on_demand_decoder_preserves_program_and_offline_entry(self):
        with TemporaryDirectory() as directory:
            site = Path(directory)
            (site/'pl').mkdir()
            codec = base64.b64encode(gzip.compress(b'sample')).decode('ascii')
            app = b"const reply=await fetch('/workbook-codec.txt', {signal});"
            key = hashlib.sha256(app).hexdigest()[:16]
            html = (f'<script defer src="./workbench.js?v={key}"></script>'
                    f'<template id="offline-workbook-codec">{codec}</template>')
            (site/'pl/index.html').write_bytes(html.encode())
            (site/'pl/workbench.js').write_bytes(app)
            result = light_entry(site)
            self.assertEqual(tuple(result), LIGHT_PL)
            self.assertEqual(result['excel-codec.txt'], codec)
            self.assertNotIn(codec, result['pl-entry.html'])
            self.assertIn('../light-workbench.js?v=@@WORKSPACE@@', result['pl-entry.html'])
            url = '../excel-codec.txt?v=' + hashlib.sha256(codec.encode()).hexdigest()[:16]
            self.assertEqual(result['light-workbench.js'].replace(url, '/workbook-codec.txt').encode(), app)
            self.assertEqual((site/'pl/index.html').read_bytes(), html.encode())
            self.assertEqual((site/'pl/workbench.js').read_bytes(), app)
            (site/'pl/workbench.js').write_bytes(app + b' ')
            self.assertEqual(light_entry(site), {})

    def test_integrated_peak_import_resolves_from_the_moved_script(self):
        with TemporaryDirectory() as directory:
            site = Path(directory)
            pl = site/'pl'
            pl.mkdir()
            codec = base64.b64encode(gzip.compress(b'workbook')).decode('ascii')
            entry = "import('./app/main.js?v=1234567890abcdef')"
            def prepare(module):
                app = "fetch('/workbook-codec.txt', {signal});" + module
                key = hashlib.sha256(app.encode()).hexdigest()[:16]
                html = (f'<script defer src="./workbench.js?v={key}"></script>'
                        f'<template id="offline-workbook-codec">{codec}</template>'
                        '<template id="peaks-template"></template>')
                (pl/'index.html').write_bytes(html.encode())
                (pl/'workbench.js').write_bytes(app.encode())
                return light_entry(site)['light-workbench.js']

            light = prepare(entry)
            self.assertIn("import('./pl/app/main.js?v=1234567890abcdef')", light)
            self.assertNotIn(entry, light)
            self.assertIn(entry, (pl/'workbench.js').read_text(encoding='utf-8'))
            for changed in ('', entry + ';' + entry):
                with self.assertRaisesRegex(ValueError, 'dynamic peak entry'):
                    prepare(changed)

    def test_nested_stylesheets_keep_order_and_reject_unexpected_imports(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            a, b = root/'style.css', root/'theme.css'
            a.write_bytes(b"@import url('./theme.css');a{}")
            b.write_bytes(b'b{}')
            self.assertEqual(combine_css(root, ['style.css','theme.css']), b'b{}a{}\nb{}')
            for value in ["@import url('./style.css');", "@import url('../a.css');", "@import 'https://example.test/';"]:
                b.write_bytes(value.encode())
                with self.assertRaises(ValueError):
                    combine_css(root, ['style.css'])

    def test_fingerprint_binds_all_fast_assets_and_rejects_invalid_paths(self):
        path = 'releases/'+'1'*24+'/static/entry-ABCDEFGH.js'
        files = {'workspace/'+name: b'current' for name in LIGHT_PL}
        files['film/'+path] = b'module'
        files['version.json'] = json.dumps({'workspace_files':dict.fromkeys(LIGHT_PL,'a'*64)}).encode()
        def film_manifest(item):
            return json.dumps({'startup':[item], 'files':{item:{}}}).encode()
        files['film/film-manifest.json'] = film_manifest(path)
        targets = ('version.json','film/film-manifest.json')
        before = fingerprint(targets,files.__getitem__)
        for key in set(files)-set(targets):
            self.assertNotEqual(before, fingerprint(targets, {**files,key:b'changed'}.__getitem__))
        for key in ('../input.txt','https://example.test/x','releases/0/raw.bin',path+'?other=1'):
            files['film/film-manifest.json'] = film_manifest(key)
            with self.assertRaises(ValueError):
                fingerprint(targets, files.__getitem__)
        files['film/film-manifest.json'] = film_manifest(path)
        files['version.json'] = json.dumps({'workspace_files':{LIGHT_PL[0]:'c'*64}}).encode()
        with self.assertRaises(ValueError):
            fingerprint(targets, files.__getitem__)
