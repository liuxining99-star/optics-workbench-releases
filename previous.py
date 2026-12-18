"""Keep only the last live film build's immutable dependencies, also on rollback."""
from pathlib import Path
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time

from film_pages import extract_film, film_compatibility
from prepare import FILM, asset_table, digest, require
from verify_pages import PUBLIC_REPOSITORY, download


def prior_identity(live, candidate):
    # Historical PL-only editions have no film tree to retain or to populate.
    if 'film_build' not in live or 'film_build' not in candidate:
        return None
    # Re-deployment of the same release must not discard the previous bundle.
    if live['film_build'] == candidate['film_build']:
        prior = live.get('previous_film')
        if not prior:
            return None
    else:
        prior = dict(build=live['film_build'], release=live['release'],
                     sha256=live['download_sha256'][FILM])
    require(re.fullmatch('[a-f0-9]{24}', prior['build']) and
            re.fullmatch(r'v[0-9][0-9a-zA-Z.-]{0,95}', prior['release']) and
            re.fullmatch('[a-f0-9]{64}', prior['sha256']), 'Invalid prior identity')
    return {name: prior[name] for name in ('build','release','sha256')}


def retain(site, prior, archive):
    site = Path(site)
    if not prior:
        return
    require(archive.is_file() and not archive.is_symlink() and
            digest(archive.read_bytes()) == prior['sha256'], 'Prior package digest mismatch')
    film = site / 'film'
    vr, mr = site / 'version.json', film / 'film-manifest.json'
    version = json.loads(vr.read_bytes())
    manifest = json.loads(mr.read_bytes())
    with tempfile.TemporaryDirectory(dir=site.parent) as tmp:
        old = Path(tmp) / 'source'
        old_id = extract_film(archive, old, PUBLIC_REPOSITORY, prior['release'])
        require(old_id == prior['build'] and old_id != manifest['build'], 'Prior build mismatch')
        film_compatibility(old)
        config = json.loads((old/'release.json').read_bytes())
        rt = config['runtimeBase'].rstrip('/').split('/')[-1]
        files = json.loads((old/'film-manifest.json').read_bytes())['files']
        if (old/'releases'/old_id/'static/transmission-view.js').is_file():
            page = (old/'index.html').read_text(encoding='utf8')
            manifest['prior_styles'] = re.findall(r'<link rel="stylesheet" href="[^"]+/releases/'+old_id+
                                                   r'/static/([a-z-]+\.css)"\s*/?>',page)
        require('releases/'+old_id+'/static/optics.js' in files, 'Missing prior optical module')
        for name, item in files.items():
            if not name.startswith(('releases/'+old_id+'/', 'runtimes/'+rt+'/')):
                continue
            target = film / name
            if target.exists():
                require(manifest['files'].get(name)==item, 'Immutable runtime changed: '+name)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(old/name, target)
            manifest['files'][name] = item
    version['previous_film'] = prior
    mr.write_bytes((json.dumps(manifest, indent=2, sort_keys=True)+'\n').encode())
    version['film_manifest_sha256'] = digest(mr.read_bytes())
    vr.write_bytes((json.dumps(version, indent=2)+'\n').encode())


def read_live():
    root = 'https://liuxining99-star.github.io/optics-workbench-releases/'
    for delay in (0, 3, 10, 20):
        if delay:
            time.sleep(delay)
        try:
            query = '?deployment=' + str(time.time_ns())
            live = json.loads(download(root+'version.json'+query))
            if ('film_build' not in live and 'advanced_build' in live and
                    'workbench_build' not in live and live.get('release')):
                return live
            film = json.loads(download(root+'film/release.json'+query))
            if film['id']==live['film_build'] and film['distribution']==live['release']:
                return live
        except (OSError, ValueError, KeyError):
            pass
    raise RuntimeError('Live build is ambiguous. Keep the current deployment intact.')


if __name__ == '__main__':
    root = Path(sys.argv[1])
    prior = prior_identity(read_live(), json.loads((root/'version.json').read_bytes()))
    if prior:
        tag = prior['release']
        metadata = json.loads(subprocess.check_output(
            ['gh','api','repos/'+PUBLIC_REPOSITORY+'/releases/tags/'+tag]))
        entry = asset_table(metadata, PUBLIC_REPOSITORY)[FILM]
        require(metadata['tag_name']==tag and entry['digest']=='sha256:'+prior['sha256'],
                'Live and archived film package do not agree')
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(['gh','release','download',tag,'--repo',PUBLIC_REPOSITORY,
                            '--pattern',FILM,'--dir',tmp],check=True)
            retain(root, prior, Path(tmp)/FILM)
        print('Retained previous release',tag,prior['build'])
