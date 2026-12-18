"""Bundle the verified browser entry, leaving solvers, workers and exports lazy."""
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

from prepare import require, once
from workspace_site import install_workspace, check_workspace

VERSION = '0.28.1'
ENTRY = re.compile(r'(?:entry|part)-[A-Z0-9]{8}\.js')
STYLES = re.compile(r'entry-[0-9a-f]{16}\.css')
IMPORT = re.compile(r"""@import\s+url\(['"]\./([a-z-]+\.css)['"]\);""")
PARENT_URL = re.compile(r"""new URL\((['"])\./(science-worker\.mjs|diagnostics-worker\.mjs|science-build\.json)\1,\s*import\.meta\.url\)""")


def combine_css(root, names):
    def stylesheet(name, visited):
        require(name not in visited and re.fullmatch(r'[a-z-]+\.css', name), 'Invalid stylesheet reference')
        text = (root / name).read_text(encoding='utf8')
        text = IMPORT.sub(lambda m: stylesheet(m[1], visited | {name}), text)
        require('@import' not in text, 'Unrecognized nested stylesheet in ' + name)
        return text
    return '\n'.join(stylesheet(name, set()) for name in names).encode()


def film_styles(root, order):
    # The startup chart controller normally appends this sheet after paint.
    # Keep that cascade order without the extra layout pass.
    sheet = 'chart-workbench.css'
    require((root/sheet).is_file(), 'Missing chart styles')
    return combine_css(root, order if sheet in order else [*order, sheet])


def bundle(root, compiler):
    # Compile exclusively from the mounted release. Move only the parent-level
    # worker URLs one directory up when those modules join the static entry.
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        (base / 'static').mkdir()
        for src in [*root.glob('*.mjs'), *(root/'static').glob('*.js')]:
            dest = base / src.relative_to(root)
            text = src.read_text(encoding='utf8')
            if dest.parent == base:
                if src.name in ('local-service.mjs', 'diagnostics.mjs'):
                    text = PARENT_URL.sub(r'new URL("../\2",import.meta.url)', text)
            dest.write_text(text, encoding='utf8', newline='\n')
        (base/'static/start.mjs').write_bytes(b"import './interface-style.js';import './app.js';\n")
        subprocess.run([str(compiler), 'static/start.mjs', '--bundle', '--format=esm',
            '--platform=browser', '--target=chrome110,edge110', '--charset=utf8',
            '--minify-whitespace', '--legal-comments=inline', '--splitting', '--log-level=warning',
            '--entry-names=entry-[hash]', '--chunk-names=part-[hash]', '--outdir=build',
            '--metafile=inputs.json'], check=True, timeout=30, cwd=base)
        meta = json.loads((base/'inputs.json').read_bytes())
        for name in meta['inputs']:
            require(re.fullmatch(r'(?:[\w-]+\.mjs|static/[\w-]+\.(?:m?js))', name),
                    'Unexpected source in entry bundle: '+name)
            if '/' not in name and name not in ('local-service.mjs', 'diagnostics.mjs'):
                require('import.meta.url' not in (base/name).read_text(encoding='utf8'),
                        'Parent relative URL needs explicit relocation')
        outputs, preload = {}, []
        for path, info in sorted(meta['outputs'].items()):
            name = Path(path).name
            require(ENTRY.fullmatch(name) and path=='build/'+name, 'Unexpected entry point')
            require(not any(dep.get('external') or dep['path'] not in meta['outputs']
                            for dep in info['imports']), 'Untracked import')
            data = (base/path).read_bytes()
            require(0 < len(data) < 2000000 and b'sourceMappingURL=' not in data and
                    str(base).encode() not in data, 'Invalid application bundle')
            outputs[name] = data
        def initial(path):
            if Path(path).name in preload:
                return
            preload.append(Path(path).name)
            for dep in meta['outputs'][path]['imports']:
                if dep['kind']=='import-statement':
                    initial(dep['path'])
        initial(next(path for path,v in meta['outputs'].items() if v.get('entryPoint')=='static/start.mjs'))
        return outputs, preload


def workspace_entry(text, compiler, names):
    """Compile the four UI modules. The Origin integration remains a lazy import."""
    require(len(names) == len(set(names)) and 1 < len(names) <= 8 and
            STYLES.fullmatch(names[0]) and all(ENTRY.fullmatch(n) for n in names[1:]),
            'Unexpected workspace preload list')
    assets = ['static/'+name for name in names]+['science-build.json']
    page = once(text['index.html'], 'const filmAssets=[];', 'const filmAssets='+json.dumps(assets)+';')
    files = ['app.mjs', 'preferences.mjs', 'panels.mjs', 'flow.mjs']
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        for name in files:
            (base/name).write_bytes(text[name].encode())
        subprocess.run([str(compiler), 'app.mjs', '--bundle', '--format=esm', '--charset=utf8',
            '--platform=browser', '--target=chrome110,edge110', '--minify-whitespace',
            '--external:./origin-plot.mjs*', '--outfile=shell.mjs', '--metafile=inputs.json'],
            cwd=base, check=True, timeout=30)
        meta = json.loads((base/'inputs.json').read_bytes())
        require(set(meta['inputs']) == {'app.mjs', *(x+'?v=@@WORKSPACE@@' for x in files[1:])}
                and list(meta['outputs']) == ['shell.mjs'], 'Unexpected workspace module')
        deps = meta['outputs']['shell.mjs']['imports']
        require(len(deps)==1 and deps[0].get('external') and deps[0]['kind']=='dynamic-import'
                and deps[0]['path']=='./origin-plot.mjs?v=@@WORKSPACE@@', 'Unexpected lazy import')
        code = (base/'shell.mjs').read_bytes().decode()
        require(0<len(code)<250000 and str(base) not in code and 'sourceMappingURL=' not in code,
                'Invalid workspace bundle')
    for name in files[1:]:
        page = once(page, '<link rel="modulepreload" href="./'+name+'?v=@@WORKSPACE@@">', '')
    text['app.mjs'] = code
    text['workbench.css'] = text['flow.css']+'\n'+text['workbench.css']
    text['index.html'] = once(page, '<link rel="stylesheet" href="./flow.css?v=@@WORKSPACE@@">', '')


def accelerate(site, compiler):
    site, compiler = Path(site), Path(compiler).resolve()
    version_file = site/'version.json'
    version = json.loads(version_file.read_bytes())
    if 'film_build' not in version:
        return
    film = site/'film'
    mf = film/'film-manifest.json'
    require(sha256(mf.read_bytes()).hexdigest()==version['film_manifest_sha256'], 'Film metadata changed')
    index = json.loads(mf.read_bytes())
    require(subprocess.check_output([str(compiler), '--version'], text=True, timeout=10).strip() == VERSION,
            'Unexpected static asset compiler')
    current = version['film_build']
    require(current==index['build'] and re.fullmatch('[0-9a-f]{24}', current), 'Invalid build ID')
    html = (film/'index.html').read_text(encoding='utf8')
    assets = index['files']
    # Keep the immutable modules and styles for standalone pages, for cached
    # HTML, and for a browser that is still running the prior version.
    added, startup = [], []
    for build in [current, version.get('previous_film',{}).get('build')]:
        if not build:
            continue
        require(re.fullmatch('[0-9a-f]{24}', build), 'Invalid previous build')
        folder = 'releases/'+build+'/'
        root = film / folder
        if not (root/'static/transmission-view.js').is_file():
            continue  # Old editions and rollbacks retain their own startup.
        for name, item in assets.items():
            if name.startswith(folder) and name.endswith(('.css','.js','.mjs')):
                require(sha256((film/name).read_bytes()).hexdigest()==item['sha256'], 'Source changed: '+name)
        generated, preload = bundle(root, compiler)
        if build==current:
            prefix = re.search(r'data-main="(/[^"]+/film/releases/'+build+r'/static/)app\.js"',html)[1]
            style = re.compile(r'<link rel="stylesheet" href="'+re.escape(prefix)+r'([a-z-]+\.css)"\s*/?>')
            names = style.findall(html)
            require(len(names)>1 and len(set(names))==len(names), 'Expected the public film stylesheets')
            css = film_styles(root/'static', names)
            sheet = 'entry-'+sha256(css).hexdigest()[:16]+'.css'
            generated[sheet] = css
            startup = [sheet, *preload]
            links = ['<link rel="stylesheet" data-chart-workbench href="'+prefix+sheet+'">'] + [
                '<link rel="modulepreload" href="'+prefix+js+'">' for js in preload]
            html = style.sub('', html)
            html = once(html,'<script type="module" src="'+prefix+'interface-style.js"></script>',
                        '\n    '.join(links))
            html = once(html,'data-main="'+prefix+'app.js"', 'data-main="'+prefix+preload[0]+'"')
        else:
            # Keep the exact former stylesheet even when the order changes.
            archive_styles = index.pop('prior_styles', None)
            require(archive_styles, 'Missing prior stylesheet order')
            css = film_styles(root/'static', archive_styles)
            generated['entry-'+sha256(css).hexdigest()[:16]+'.css'] = css
        for name, data in generated.items():
            key = folder+'static/'+name
            require((ENTRY.fullmatch(name) or STYLES.fullmatch(name)) and key not in assets,
                    'Duplicate generated asset')
            (film/key).write_bytes(data)
            assets[key] = {'size':len(data),'sha256':sha256(data).hexdigest()}
            added.append(key)
    if not added:
        return
    page = html.encode()
    (film/'index.html').write_bytes(page)
    assets['index.html'] = {'size':len(page),'sha256':sha256(page).hexdigest()}
    index['startup'] = sorted(added)
    mf.write_bytes((json.dumps(index,indent=2,sort_keys=True)+'\n').encode())
    version['film_manifest_sha256'] = sha256(mf.read_bytes()).hexdigest()
    if startup and version.get('spectrum_commands'):
        # Use the exact verified list, including only static imports. A cold
        # start no longer needs to download and parse the film page first.
        folder = 'releases/'+current+'/'
        require(folder+'science-build.json' in assets and
                all(folder+'static/'+name in added for name in startup), 'Unpinned startup resources')
        check_workspace(site, version)
        old = version['workspace_build']
        version.update(install_workspace(site, version['release'], current, version['workbench_build'],
            optimize=lambda text: workspace_entry(text, compiler, startup)))
        portal = site/'index.html'
        portal.write_bytes(portal.read_bytes().replace(old.encode(), version['workspace_build'].encode()))
        check_workspace(site, version)
    version_file.write_bytes((json.dumps(version,indent=2)+'\n').encode())
    print('Bound',len(added),'startup assets to the verified site.')


if __name__=='__main__':
    accelerate(*sys.argv[1:])
