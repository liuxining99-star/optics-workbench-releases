import hashlib
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from film_pages import film_compatibility
from runtime_assets import instrument_worker, SLOT
import verify_pages
from previous import prior_identity, retain
from workspace_site import FILES, ROUTES, check_workspace, install_workspace

from prepare import (ADVANCED, FILM, REGULAR, SUMS, UNIFIED, WRAPPERS, UNIFIED_WRAPPERS,
                     asset_table, build, checksums, extract_advanced, extract_site)

REPO = 'example-lab/public-workbenches'
BASE = 'https://github.com/' + REPO + '/releases/'


def h(data):
    return hashlib.sha256(data).hexdigest()


def zip_fixture(extra=None, changed=False, unified=False, marker=True):
    entries={name:b'unit-test' for name in ['index.html','app/main.js','app/worker.js','runtime/pyodide.asm.wasm','engine/session.py']}
    if unified:
        entries.update({'workbench.js': b'main()', 'app/peaks.html': b'<main></main>'})
        if marker:
            entries['index.html'] = ('<a href="' + BASE + 'latest/download/' + UNIFIED + '">05</a>').encode()
    refs={k:{'size':len(v),'sha256':h(v)} for k,v in entries.items()}
    build=h(json.dumps(refs,sort_keys=True,separators=(',',':')).encode())
    out=io.BytesIO()
    with zipfile.ZipFile(out,'w') as archive:
        for name,data in entries.items():
            archive.writestr('site/'+name,b'changed' if name=='app/worker.js' and changed else data)
        for name in UNIFIED_WRAPPERS if unified else WRAPPERS:
            archive.writestr(name,b'wrapper')
        manifest = 'workbench-manifest.json' if unified else 'advanced-manifest.json'
        archive.writestr('site/'+manifest,json.dumps({'schema':1,'build':build,'files':refs}))
        if extra:
            archive.writestr(extra,b'not a public member')
    out.seek(0)
    return out


def film_fixture(rid='a'*24):
    buf=io.BytesIO()
    rt='/runtimes/'+'b'*24+'/'
    base='public/releases/'+rid+'/'
    with zipfile.ZipFile(buf,'w') as z:
        z.writestr('Open04.exe',b'not for web')
        data=dict(format=1,reader=1,writer=1,minReader=1,minWriter=1)
        z.writestr('public/release.json',json.dumps(dict(schema=1,id=rid,runtimeBase=rt,data=data)))
        z.writestr('public/index.html','<script type="module" src="/releases/'+rid+'/static/app.js"></script><p id="startup-status"></p>')
        z.writestr('public/validation.html','<a href="/">home</a>')
        for n in ('pyodide.mjs','pyodide.asm.wasm'):
            z.writestr('public'+rt+n,b'lib')
        for n in ('static/app.js','static/optics.js','science.zip','engine/houdu-simd.wasm','release-config.mjs','science-worker.mjs'):
            z.writestr(base+n,b'files')
        part=dict(file='origin-helper-000.bin',sha256=h(b'kit'),bytes=3)
        z.writestr('public/downloads/'+part['file'],b'kit')
        z.writestr('public/downloads/origin-helper.json',json.dumps(dict(
            helperVersion='0.3.3',protocolVersion=1,bytes=3,sha256=part['sha256'],parts=[part],
            archiveCompatibility=dict(format='houdu-qt-experiment',read=[1],write=1))))
    return buf.getvalue()

def fixture_release(folder, unified=True, marker=True):
    files = {FILM:film_fixture()}
    if unified:
        files[UNIFIED] = zip_fixture(unified=True, marker=marker).getvalue()
    else:
        files[ADVANCED] = zip_fixture().getvalue()
        files[REGULAR] = (b'<head></head><a id="advanced-workbench" href="https://example.invalid/advanced/">'
                          b'<a id="advanced-offline" href="https://example.invalid/legacy.zip">'
                          b'<a href="" download="PL05-Workbench.html"><a id="advanced-host-fit">'
                          b'<a id="transfer-selection"><button id="save-selection"><script>start()</script>')
    files[SUMS] = ''.join(h(data)+'  '+name+'\n' for name,data in files.items()).encode()
    assets = []
    for name,data in files.items():
        if unified or name != FILM:
            (folder/name).write_bytes(data)
        assets.append({'name':name, 'state':'uploaded', 'size':len(data), 'digest':'sha256:'+h(data),
                       'browser_download_url':BASE+'download/v1/'+name})
    meta = {'tag_name':'v1','draft':False,'prerelease':False,'published_at':'2026-01-01T00:00:00Z',
            'html_url':BASE+'tag/v1','assets':assets}
    (folder/'release.json').write_text(json.dumps(meta),encoding='utf-8')
    return meta


class Packages(unittest.TestCase):
    def test_runtime_catalog_uses_only_known_public_program_files(self):
        with tempfile.TemporaryDirectory() as d:
            directory = Path(d)
            allowed = ('pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'pyodide-lock.json',
                       'python_stdlib.zip', 'numpy-2-cp314-any.whl', 'scipy-1-cp314-any.whl')
            for name in allowed + ('project.houduqt', 'other.whl', 'experiment.json', 'foo.mjs', 'lib.zip'):
                (directory / name).write_bytes(name.encode())
            source = instrument_worker(SLOT, directory, 'pl/runtime/')
            self.assertNotIn(SLOT, source)
            table = json.loads(source.split('const runtimeFiles=createRuntimeCache(')[-1].split(');')[0])
            self.assertEqual(table, {'pl/runtime/'+n: [len(n), h(n.encode())] for n in allowed})
            for bad in ('../', 'pl/', 'runtimes/xxx/', '/api/'):
                with self.assertRaises(ValueError):
                    instrument_worker(SLOT, directory, bad)
            with self.assertRaises(ValueError):
                instrument_worker(SLOT*2, directory, 'pl/runtime/')
            (directory/'pyodide.asm.wasm').write_bytes(b'')
            with self.assertRaises(ValueError):
                instrument_worker(SLOT, directory, 'pl/runtime/')

    def test_published_worker_and_reader_are_bound_to_the_release(self):
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d), Path(d)/'pages'
            fixture_release(src)
            manifest = build(src,dst,REPO)
            paths = [('workspace','pl/runtime/',b'unit-test'),('film','runtimes/'+'b'*24+'/',b'lib')]
            for directory, prefix, content in paths:
                sw = (dst/directory/'isolation.js').read_text(encoding='utf-8')
                self.assertNotIn(SLOT, sw)
                self.assertIn('"'+prefix+'pyodide.asm.wasm":['+str(len(content))+',"'+h(content)+'"]', sw)
                self.assertNotIn('science.zip', sw)
            reader = (dst/'workspace/app.mjs').read_text(encoding='utf-8')
            self.assertIn('film/releases/'+manifest['film_build']+'/science-worker.mjs', reader)
            entry=(dst/'film/index.html').read_text(encoding='utf-8')
            self.assertNotIn('rel="modulepreload"',entry)
            self.assertEqual(entry.count('/static/app.js"'),1)
            self.assertEqual(entry.count('import(entry.dataset.main)'),1)

    def test_previous_build_survives_refresh_and_rollback_without_replacing_the_entry(self):
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d), Path(d)/'pages'
            fixture_release(src)
            candidate=build(src,dst,REPO)
            old=src/'previous.zip'
            old.write_bytes(film_fixture('c'*24))
            live=dict(film_build='c'*24,release='v2',download_sha256={FILM:h(old.read_bytes())})
            previous=prior_identity(live,candidate)
            self.assertEqual(prior_identity(dict(candidate,previous_film=previous),candidate),previous)
            with self.assertRaises(ValueError):
                retain(dst,dict(previous,sha256='0'*64),old)
            with self.assertRaises(ValueError):
                retain(dst,dict(previous,build='d'*24),old)
            entry=(dst/'film/index.html').read_bytes()
            retain(dst,previous,old)
            self.assertEqual((dst/'film/index.html').read_bytes(),entry)
            manifest=json.loads((dst/'film/film-manifest.json').read_bytes())
            self.assertEqual(manifest['build'],'a'*24)
            self.assertIn('releases/'+'c'*24+'/static/optics.js',manifest['files'])
            self.assertFalse(any(dst.rglob('*.exe')))
            film,signature=verify_pages.local(dst)
            def get(name):
                return (dst/(name+'index.html' if not name or name.endswith('/') else name)).read_bytes()
            verify_pages.verify('',film,signature,get=get,delays=(0,),previous='c'*24)
            with self.assertRaises(RuntimeError):
                verify_pages.verify('',film,signature,get=lambda n:b'error' if n.endswith('optics.js') else get(n),
                                    delays=(0,),previous='c'*24)

    def test_unified_site_matches_offline_and_has_only_one_entry(self):
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d), Path(d)/'pages'
            fixture_release(src)
            receipt = build(src,dst,REPO)
            self.assertEqual(receipt,json.loads((dst/'version.json').read_bytes()))
            self.assertEqual(receipt['download_sha256'],{k:h((src/k).read_bytes()) for k in (UNIFIED,FILM)})
            self.assertIn('href="./film/"',(dst/'index.html').read_text())
            film_page = (dst/'film/index.html').read_text(encoding='utf-8')
            self.assertNotIn('src="/public-workbenches/film/boot.js"',film_page)
            self.assertEqual(film_page.count('id="film-entry"'),1)
            self.assertIn((dst/'film/boot.js').read_text(encoding='utf-8'),film_page)
            self.assertIn("status.dataset.loadError = 'entry'",film_page)
            self.assertNotIn('latest/download/',(dst/'pl/index.html').read_text())
            self.assertIn(BASE+'download/v1/'+UNIFIED,(dst/'pl/index.html').read_text())
            self.assertEqual(receipt['film_build'],'a'*24)
            self.assertEqual(receipt['film_compatibility']['protocol'],1)
            self.assertNotIn(b'\r',(dst/'version.json').read_bytes())
            self.assertEqual(receipt['film_manifest_sha256'],h((dst/'film/film-manifest.json').read_bytes()))
            manifest=json.loads((dst/'pl/workbench-manifest.json').read_bytes())
            self.assertEqual(receipt['workbench_build'],manifest['build'])
            for name, ref in manifest['files'].items():
                self.assertEqual(h((dst/'pl'/name).read_bytes()),ref['sha256'])
            self.assertEqual(receipt['online_html_sha256'],h((dst/'pl/index.html').read_bytes()))
            self.assertEqual(list((dst/'advanced').iterdir()),[dst/'advanced/index.html'])
            self.assertIn('url=../pl/',(dst/'advanced/index.html').read_text(encoding='utf-8'))
            self.assertFalse(any(dst.rglob('*.exe')))
            self.assertFalse(any(dst.rglob('*.cs')))
            landing=(dst/'index.html').read_text(encoding='utf-8')
            self.assertIn('href="./pl/"',landing)
            self.assertIn('name="optics-release" content="v1"',landing)
            self.assertIn('./version.json?check=',landing)
            self.assertNotIn('advanced/',landing)
            self.assertNotIn('@@',landing)
            for name in [FILM,UNIFIED]:
                self.assertIn(BASE+'download/v1/'+name,landing)

    def test_public_check_rejects_stale_and_incomplete_service(self):
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d), Path(d)/'pages'
            fixture_release(src)
            build(src,dst,REPO)
            film, expected = verify_pages.local(dst)
            def serve(name):
                return (dst / (name+'index.html' if not name or name.endswith('/') else name)).read_bytes()
            verify_pages.verify('', film, expected, get=serve, delays=(0,))
            for missing in ('film/', 'pl/', 'film/isolation.js', 'version.json'):
                with self.subTest(missing=missing), self.assertRaises(RuntimeError):
                    verify_pages.verify('', film, expected,
                                        get=lambda name: b'previous release' if name==missing else serve(name),
                                        delays=(0,))

    def test_existing_public_bookmarks_are_required_before_deployment(self):
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d), Path(d)/'pages'
            fixture_release(src)
            build(src,dst,REPO)
            repo = 'liuxining99-star/optics-workbench-releases'
            verify_pages.check_bookmarks(dst, repo)
            with self.assertRaises(ValueError):
                verify_pages.check_bookmarks(dst, 'other/renamed')
            index = dst / 'index.html'
            page = index.read_text(encoding='utf-8')
            for token in ('./film/', './pl/', 'name="optics-release"'):
                index.write_text(page.replace(token,'other'),encoding='utf-8')
                with self.assertRaises(ValueError):
                    verify_pages.check_bookmarks(dst, repo)

    def test_workspace_uses_only_reviewed_assets_and_checks_every_response(self):
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d), Path(d)/'pages'
            fixture_release(src)
            manifest = build(src,dst,REPO)
            check_workspace(dst,manifest)
            self.assertEqual({f.name for f in (dst/'workspace').iterdir()},set(FILES))
            self.assertTrue(set(ROUTES).issubset(verify_pages.paths(manifest['film_build'])))
            for key in FILES:
                path = dst/'workspace'/key
                original = path.read_bytes()
                self.assertNotIn(b'@@',original)
                self.assertNotIn(b'\r',original)
                path.write_bytes(original+b' ')
                with self.assertRaises(ValueError):
                    verify_pages.local(dst)
                path.write_bytes(original)
            page = dst/'index.html'
            template = page.read_text(encoding='utf-8')
            for suffix in ('','#film','#pl'):
                token = './workspace/?v='+manifest['workspace_build']+suffix+'"'
                page.write_text(template.replace(token,'bad"'),encoding='utf-8')
                with self.assertRaises(ValueError):
                    check_workspace(dst,manifest)

    def test_workspace_version_is_deterministic_and_tracks_both_applications(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            def version(i, film='a'*24, pl='b'*64, tag='v1'):
                path = root/str(i)
                path.mkdir()
                return install_workspace(path,tag,film,pl)['workspace_build']
            self.assertEqual(version(1),version(2))
            self.assertEqual(len({version(3),version(4,film='c'*24),version(5,pl='d'*64),
                                  version(6,tag='v2')}),4)

    def test_helper_must_be_complete_and_compatible(self):
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d), Path(d)/'pages'
            fixture_release(src)
            build(src,dst,REPO)
            root=dst/'film'
            path=root/'downloads/origin-helper.json'
            meta=json.loads(path.read_bytes())
            for change in (dict(sha256='0'*64),dict(protocolVersion=2),dict(parts=[])):
                path.write_bytes(json.dumps({**meta,**change}).encode())
                with self.assertRaises(ValueError):
                    film_compatibility(root)
            path.write_bytes(json.dumps(meta).encode())
            (root/'downloads/origin-helper-000.bin').write_bytes(b'bad')
            with self.assertRaisesRegex(ValueError,'Invalid helper part'):
                film_compatibility(root)

    def test_old_two_workbench_release_can_be_restored(self):
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d), Path(d)/'pages'
            fixture_release(src,unified=False)
            receipt=build(src,dst,REPO)
            self.assertIn('advanced_build',receipt)
            self.assertIsNone(prior_identity(receipt, dict(film_build='a'*24)))
            self.assertIsNone(prior_identity(dict(film_build='a'*24), receipt))
            self.assertEqual((dst/'advanced/downloads/PL05-Advanced.zip').read_bytes(),(src/ADVANCED).read_bytes())
            self.assertIn('href="../advanced/"',(dst/'pl/index.html').read_text(encoding='utf-8'))
            self.assertIn('href="./advanced/"',(dst/'index.html').read_text(encoding='utf-8'))

    def test_missing_download_marker_is_not_published(self):
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d), Path(d)/'pages'
            fixture_release(src,marker=False)
            with self.assertRaisesRegex(ValueError,'download link'):
                build(src,dst,REPO)
            self.assertFalse(dst.exists())

    def test_required_film_kit(self):
        for action in ('missing','modification'):
            with tempfile.TemporaryDirectory() as d:
                src=Path(d)
                fixture_release(src)
                if action=='missing':(src/FILM).unlink()
                else:(src/FILM).write_bytes(b'123')
                with self.assertRaisesRegex(ValueError,'size mismatch'):
                    build(src,src/'pages',REPO)
                self.assertFalse((src/'pages').exists())

    def test_reject_mixed_or_incomplete_release(self):
        with tempfile.TemporaryDirectory() as d:
            meta=fixture_release(Path(d))
            legacy=fixture_release(Path(d),unified=False)
            for assets in [[a for a in meta['assets'] if a['name'] != FILM],
                           meta['assets']+[a for a in legacy['assets'] if a['name']==ADVANCED]]:
                with self.assertRaises(ValueError):
                    asset_table({**meta,'assets':assets},REPO)

    def test_archive_profiles_and_integrity_are_not_interchangeable(self):
        for archive,unified in [(zip_fixture(),True), (zip_fixture(unified=True),False),
                                (zip_fixture(unified=True,changed=True),True),
                                (zip_fixture(unified=True,extra='site/root.txt'),True)]:
            with tempfile.TemporaryDirectory() as d, self.assertRaises(ValueError):
                extract_site(archive,Path(d),unified=unified)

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
