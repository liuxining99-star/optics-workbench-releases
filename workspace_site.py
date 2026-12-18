"""One thin, separately versioned UI around the two verified public programs."""
from hashlib import sha256
from pathlib import Path
import base64
import json
import re
from runtime_assets import instrument_worker


FILES = ('index.html', 'workbench.css', 'app.mjs', 'panels.mjs', 'preferences.mjs',
         'tabs.css', 'isolation.js', 'flow.css', 'flow.mjs', 'origin-plot.mjs')
ROUTES = tuple('workspace/' + ('' if f == 'index.html' else f) for f in FILES)
LIGHT_PL = ('pl-entry.html', 'light-workbench.js', 'excel-codec.txt')


def light_entry(site):
    """Leave /pl/ byte exact. Only the integrated online tab can defer Excel."""
    html = (site/'pl/index.html').read_bytes().decode()
    app = (site/'pl/workbench.js').read_bytes()
    src = './workbench.js?v=' + sha256(app).hexdigest()[:16]
    url = "fetch('/workbook-codec.txt',"
    template = re.compile(r'<template id="offline-workbook-codec">([A-Za-z0-9+/=]+)</template>')
    codec = template.search(html)
    if not codec or html.count(src) != 1 or app.count(url.encode()) != 1:
        return {}  # Older editions use their original, complete entry point.
    if html.count('id="offline-workbook-codec"') != 1 or not base64.b64decode(codec[1], validate=True).startswith(b'\x1f\x8b'):
        raise ValueError('Unrecognized workbook decoder')
    key = sha256(codec[1].encode()).hexdigest()[:16]
    code = app.decode().replace(url, "fetch('../excel-codec.txt?v=" + key + "',")
    # import() resolves relative to the relocated script, whereas fetch()
    # resolves against the document in /workspace/pl/. Keep the peak engine
    # and its nested module workers under the original PL alias.
    entry = re.compile(r"""import\((['"])\./app/main\.js(\?v=[a-f0-9]{16})\1\)""")
    if 'id="peaks-template"' in html:
        code, count = entry.subn(r'import(\1./pl/app/main.js\2\1)', code)
        if count != 1:
            raise ValueError('Unrecognized dynamic peak entry')
    # The original runtime still checks the SHA-256 of the decompressed codec.
    html = template.sub('', html).replace(src, '../light-workbench.js?v=@@WORKSPACE@@')
    return dict(zip(LIGHT_PL, (html, code, codec[1])))


def install_workspace(site, release, film, pl, *, optimize=None):
    """Normalize only our UI sources. Never rewrite the engines or packaged projects."""
    src = Path(__file__).with_name('workspace')
    text = {name: (src/name).read_text(encoding='utf-8') for name in FILES}
    text['isolation.js'] = instrument_worker(text['isolation.js'], site/'pl/runtime', 'pl/runtime/')
    # Rollbacks may load the earlier two-workbench packages. Keep the old
    # switcher intact unless both mounted applications understand commands.
    film_ui = site/'film'/'releases'/film/'static/spectrum-workflow.js'
    pl_ui = site/'pl/workbench.js'
    unified = (film_ui.is_file() and pl_ui.is_file() and
               all(b'optics-workflow-ack' in path.read_bytes() for path in (film_ui,pl_ui)))
    lazy = light_entry(site) if unified else {}
    text.update(lazy)
    for file in ('app.mjs', 'index.html'):
        text[file] = text[file].replace('@@LIGHTPL@@','yes' if lazy else 'no')
    text['app.mjs'] = text['app.mjs'].replace('@@FLOW@@','yes' if unified else 'no')
    if not unified:
        text['index.html'] = text['index.html'].replace('href="./flow.css?', 'disabled href="./flow.css?')
    elif optimize:
        optimize(text)
    info = dict(release=release, film=film, pl=pl,
                files={n: sha256(v.encode()).hexdigest() for n, v in text.items()})
    rev = sha256(json.dumps(info, sort_keys=True, separators=(',', ':')).encode()).hexdigest()[:24]
    directory = site / 'workspace'
    directory.mkdir(exist_ok=bool(optimize))
    hashes = {}
    for name, source in text.items():
        body = source.replace('@@WORKSPACE@@', rev).replace('@@EDITION@@', release).replace('@@FILM@@', film)
        if '@@' in body:
            raise ValueError('Unresolved workspace marker in ' + name)
        data = body.encode()
        (directory / name).write_bytes(data)
        hashes[name] = sha256(data).hexdigest()
    return {'workspace_build': rev, 'workspace_files': hashes, 'spectrum_commands': unified}


def check_workspace(directory, manifest):
    rev = manifest.get('workspace_build', '')
    if not rev or len(rev) != 24 or any(c not in '0123456789abcdef' for c in rev):
        raise ValueError('Missing integrated workspace identity')
    files = manifest.get('workspace_files', {})
    if set(files) not in (set(FILES), set(FILES+LIGHT_PL)):
        raise ValueError('Unexpected workspace file list')
    for name in files:
        data = (directory/'workspace'/name).read_bytes()
        if not data or sha256(data).hexdigest() != manifest['workspace_files'][name]:
            raise ValueError('Workspace resource differs from manifest: ' + name)
    if 'pl-entry.html' in files:
        light = directory/'workspace/light-workbench.js'
        if b'id="peaks-template"' in (directory/'workspace/pl-entry.html').read_bytes():
            if b'./pl/app/main.js?v=' not in light.read_bytes() or not (directory/'pl/app/main.js').is_file():
                raise ValueError('Integrated PL peak module cannot be located')
    page = (directory / 'workspace/index.html').read_text(encoding='utf-8')
    root = (directory / 'index.html').read_text(encoding='utf-8')
    entry = './workspace/?v=' + rev
    if (not all(('href="' + entry + suffix + '"') in root for suffix in ('', '#film', '#pl'))
            or './app.mjs?v='+rev not in page or './workbench.css?v='+rev not in page
            or 'name="workspace-build" content="'+rev+'"' not in page
            or 'name="optics-release" content="'+manifest['release']+'"' not in page
            or not all('href="../'+name+'/"' in page for name in ('film','pl'))):
        raise ValueError('Workspace launch path or standalone recovery links missing')
