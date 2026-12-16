"""One thin, separately versioned UI around the two verified public programs."""
from hashlib import sha256
from pathlib import Path
import json
from runtime_assets import instrument_worker


FILES = ('index.html', 'workbench.css', 'app.mjs', 'panels.mjs', 'preferences.mjs',
         'tabs.css', 'isolation.js')
ROUTES = tuple('workspace/' + ('' if f == 'index.html' else f) for f in FILES)


def install_workspace(site, release, film, pl):
    """Normalize only our UI sources. Never rewrite the engines or packaged projects."""
    src = Path(__file__).with_name('workspace')
    text = {name: (src/name).read_text(encoding='utf-8') for name in FILES}
    text['isolation.js'] = instrument_worker(text['isolation.js'], site/'pl/runtime', 'pl/runtime/')
    info = dict(release=release, film=film, pl=pl,
                files={n: sha256(v.encode()).hexdigest() for n, v in text.items()})
    rev = sha256(json.dumps(info, sort_keys=True, separators=(',', ':')).encode()).hexdigest()[:24]
    directory = site / 'workspace'
    directory.mkdir()
    hashes = {}
    for name, source in text.items():
        body = source.replace('@@WORKSPACE@@', rev).replace('@@EDITION@@', release).replace('@@FILM@@', film)
        if '@@' in body:
            raise ValueError('Unresolved workspace marker in ' + name)
        data = body.encode()
        (directory / name).write_bytes(data)
        hashes[name] = sha256(data).hexdigest()
    return {'workspace_build': rev, 'workspace_files': hashes}


def check_workspace(directory, manifest):
    rev = manifest.get('workspace_build', '')
    if not rev or len(rev) != 24 or any(c not in '0123456789abcdef' for c in rev):
        raise ValueError('Missing integrated workspace identity')
    if set(manifest.get('workspace_files', {})) != set(FILES):
        raise ValueError('Unexpected workspace file list')
    for name in FILES:
        data = (directory/'workspace'/name).read_bytes()
        if not data or sha256(data).hexdigest() != manifest['workspace_files'][name]:
            raise ValueError('Workspace resource differs from manifest: ' + name)
    page = (directory / 'workspace/index.html').read_text(encoding='utf-8')
    root = (directory / 'index.html').read_text(encoding='utf-8')
    entry = './workspace/?v=' + rev
    if (not all(('href="' + entry + suffix + '"') in root for suffix in ('', '#film', '#pl'))
            or './app.mjs?v='+rev not in page or './workbench.css?v='+rev not in page
            or 'name="workspace-build" content="'+rev+'"' not in page
            or 'name="optics-release" content="'+manifest['release']+'"' not in page
            or not all('href="../'+name+'/"' in page for name in ('film','pl'))):
        raise ValueError('Workspace launch path or standalone recovery links missing')
