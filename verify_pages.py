"""Compare public entry points with the exact Pages artifact from this run."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from http.client import HTTPException
from html.parser import HTMLParser
from pathlib import Path
from workspace_site import ROUTES, LIGHT_PL, check_workspace
from time import sleep
from urllib.request import Request, urlopen
import argparse
import json
import re

BASE = ('', 'pl/', 'advanced/', 'version.json')
PUBLIC_REPOSITORY = 'liuxining99-star/optics-workbench-releases'
UNIFIED = ('film/', 'film/release.json', 'film/film-manifest.json',
           'film/boot.js', 'film/isolation.js', 'film/downloads/origin-helper.json',
           'pl/workbench.js', 'pl/workbench-manifest.json')


def paths(film, previous=''):
    if not film:
        return BASE
    if not re.fullmatch('[0-9a-f]{24}', film):
        raise ValueError('Invalid film build')
    root = 'film/releases/' + film + '/'
    targets = BASE + UNIFIED + ROUTES + (root + 'static/app.js', root + 'science-worker.mjs')
    if previous:
        if not re.fullmatch('[0-9a-f]{24}', previous) or previous == film:
            raise ValueError('Invalid previous build')
        prior = 'film/releases/' + previous + '/'
        targets += tuple(prior + item for item in ('static/app.js','static/optics.js','science-worker.mjs'))
    return targets


def fingerprint(targets, read):
    extra = []
    def measure(name):
        data = read(name)
        if not data:
            raise ValueError('Empty response at /' + name)
        if name == 'version.json':
            files = json.loads(data).get('workspace_files', {})
            if set(LIGHT_PL).intersection(files):
                if not set(LIGHT_PL).issubset(files):
                    raise ValueError('Incomplete integrated PL entry')
                extra.extend('workspace/'+item for item in LIGHT_PL)
        if name == 'film/film-manifest.json':
            manifest = json.loads(data)
            for path in manifest.get('startup', []):
                if (not re.fullmatch(r'releases/[0-9a-f]{24}/static/(?:(?:entry|part)-[A-Z0-9]{8}\.js|entry-[0-9a-f]{16}\.css)',path)
                        or path not in manifest['files'] or len(extra) >= 48):
                    raise ValueError('Invalid startup file list')
                extra.append('film/'+path)
        return name, sha256(data).hexdigest()
    with ThreadPoolExecutor(max_workers=4) as pool:
        measured = dict(pool.map(measure, targets))
        measured.update(pool.map(measure, extra))
    return sha256(json.dumps(measured, sort_keys=True).encode()).hexdigest()


class EntryCheck(HTMLParser):
    """Bookmarks are part of the public contract, independently of the build fingerprint."""
    def __init__(self):
        super().__init__()
        self.links = []
        self.version = None

    def handle_starttag(self, tag, attrs):
        attr = dict(attrs)
        if tag == 'base' or (tag == 'meta' and attr.get('http-equiv', '').lower() == 'refresh'):
            raise ValueError('The workbench chooser may not redirect bookmarks')
        if tag == 'meta' and attr.get('name') == 'optics-release':
            self.version = attr.get('content')
        if tag == 'a' and 'open' in attr.get('class', '').split():
            self.links.append(attr.get('href'))


def check_bookmarks(directory, repository):
    if repository != PUBLIC_REPOSITORY:
        raise ValueError('Unexpected public workbench host or path')
    identity = json.loads((directory / 'version.json').read_bytes())
    if identity.get('film_build'):
        check_workspace(directory, identity)
    portal = EntryCheck()
    portal.feed((directory / 'index.html').read_text(encoding='utf-8'))
    portal.close()
    if (not identity.get('film_build') or not identity.get('workbench_build')
            or not portal.version or portal.version != identity['release']
            or sorted(portal.links) != ['./film/', './pl/']):
        raise ValueError('Both permanent web entry points are required on the original chooser')


def local(directory):
    manifest = json.loads((directory / 'version.json').read_bytes())
    film = manifest.get('film_build', '')
    if ('workbench_build' in manifest) != bool(film):
        raise ValueError('Missing paired build identity')
    if film:
        check_workspace(directory, manifest)
    def read(name):
        path = name if name and not name.endswith('/') else name + 'index.html'
        return (directory / path).read_bytes()
    return film, fingerprint(paths(film, manifest.get('previous_film',{}).get('build','')), read)


def download(url):
    request = Request(url, headers={'Cache-Control': 'no-cache', 'User-Agent': 'Optics-release-check'})
    with urlopen(request, timeout=15) as response:
        if response.status != 200 or response.geturl() != url:
            raise ValueError('Unexpected response at ' + url)
        data = response.read(12 * 1024**2 + 1)
        if len(data) > 12 * 1024**2:
            raise ValueError('Oversized startup file at ' + url)
        return data


def verify(root, film, expected, get=download, delays=(0, 8, 15, 30, 60), previous=''):
    targets = paths(film, previous)
    for delay in delays:
        if delay:
            sleep(delay)
        try:
            actual = fingerprint(targets, lambda n: get(root + n))
            if actual == expected:
                print(f'Verified {len(targets)} public responses against this deployment.')
                return
            print('The public site does not yet match the uploaded Pages artifact.', flush=True)
        except (OSError, HTTPException, ValueError) as error:
            print('Public check failed:', error, flush=True)
    raise RuntimeError('Public Pages did not serve this deployment. Inspect the site before announcing it.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    prepare = sub.add_parser('prepare')
    prepare.add_argument('directory', type=Path)
    prepare.add_argument('--repository', required=True)
    check = sub.add_parser('check')
    check.add_argument('repository')
    check.add_argument('fingerprint')
    check.add_argument('--film', default='')
    check.add_argument('--previous', default='')
    opts = parser.parse_args()
    if opts.command == 'prepare':
        check_bookmarks(opts.directory, opts.repository)
        film, signature = local(opts.directory)
        prior = json.loads((opts.directory/'version.json').read_bytes()).get('previous_film',{})
        print('previous=' + prior.get('build',''))
        print(f'film={film}\nfingerprint={signature}')
    else:
        if not re.fullmatch('[a-zA-Z0-9-]+/[a-zA-Z0-9._-]+', opts.repository):
            raise ValueError('Invalid repository')
        owner, project = opts.repository.split('/')
        verify('https://' + owner.lower() + '.github.io/' + project + '/', opts.film, opts.fingerprint,
               previous=opts.previous)
