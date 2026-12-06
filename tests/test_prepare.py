import hashlib
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from prepare import ADVANCED, FILM, REGULAR, SUMS, WRAPPERS, asset_table, checksums, extract_advanced


def h(data):
    return hashlib.sha256(data).hexdigest()


def zip_fixture(extra=None, changed=False):
    entries={name:b'unit-test' for name in ['index.html','app/main.js','app/worker.js','runtime/pyodide.asm.wasm','engine/session.py']}
    refs={k:{'size':len(v),'sha256':h(v)} for k,v in entries.items()}
    build=h(json.dumps(refs,sort_keys=True,separators=(',',':')).encode())
    out=io.BytesIO()
    with zipfile.ZipFile(out,'w') as archive:
        for name,data in entries.items():
            archive.writestr('site/'+name,b'changed' if name=='app/worker.js' and changed else data)
        for name in WRAPPERS:
            archive.writestr(name,b'wrapper')
        archive.writestr('site/advanced-manifest.json',json.dumps({'schema':1,'build':build,'files':refs}))
        if extra:
            archive.writestr(extra,b'not a public member')
    out.seek(0)
    return out


class Packages(unittest.TestCase):
    def test_validate_origin(self):
        repo='example-lab/public-workbenches'
        base='https://github.com/'+repo+'/releases/'
        meta={'tag_name':'v1','draft':False,'prerelease':False,'published_at':'2026-01-01T00:00:00Z','html_url':base+'tag/v1',
              'assets':[{'name':n,'browser_download_url':base+'download/v1/'+n,'size':10,'state':'uploaded','digest':'sha256:'+'a'*64}
                        for n in [REGULAR,ADVANCED,FILM,SUMS]]}
        self.assertEqual(set(asset_table(meta,repo)),{REGULAR,ADVANCED,SUMS,FILM})
        for update in [{'tag_name':'../other'},{'draft':True},{'prerelease':True}]:
            with self.subTest(update=update), self.assertRaises(ValueError):
                asset_table({**meta,**update},repo)
        meta['assets'][0]['browser_download_url']='https://another.invalid/file'
        with self.assertRaises(ValueError):
            asset_table(meta,repo)

    def test_checksums(self):
        with self.assertRaises(ValueError):
            checksums(b'a'*64+b'  ../outside\n')
        with self.assertRaises(ValueError):
            checksums((b'a'*64+b'  data.zip\n')*2)
        self.assertEqual(checksums(b'a'*64+b' *data.zip\n'),{'data.zip':'a'*64})

    def test_rejects_unlisted_and_unsafe_members(self):
        for variant in ['site/app/../secret.js','site/study.plproj','site/.git/config','site/APP/WORKER.js','C:/outside','site/app\\test.js']:
            with self.subTest(variant=variant),tempfile.TemporaryDirectory() as d,self.assertRaises(ValueError):
                extract_advanced(zip_fixture(variant),Path(d))
        symlink=zipfile.ZipInfo('site/app/link.js');symlink.external_attr=0o120777<<16
        with tempfile.TemporaryDirectory() as d,self.assertRaises(ValueError):
            extract_advanced(zip_fixture(symlink),Path(d))

    def test_fails_changed_bytes(self):
        with tempfile.TemporaryDirectory() as d,self.assertRaises(ValueError):
            extract_advanced(zip_fixture(changed=True),Path(d))

    def test_extracts_only_web_runtime(self):
        with tempfile.TemporaryDirectory() as d:
            target=Path(d)
            extract_advanced(zip_fixture(),target)
            self.assertTrue((target/'engine/session.py').is_file())
            self.assertFalse((target/'source/LocalWorkbench.cs').exists())
            self.assertFalse((target/'PL05-Advanced.exe').exists())


if __name__=='__main__':
    unittest.main()
