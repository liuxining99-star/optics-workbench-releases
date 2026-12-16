"""Mount the browser-only files from a verified Windows kit under the Pages project."""
from pathlib import Path, PurePosixPath
import hashlib
import json
import re
import stat
from zipfile import ZipFile
from runtime_assets import instrument_worker

def require(ok, why):
    if not ok:
        raise ValueError(why)

def film_compatibility(dest):
    """Validate the same transport and project formats that this client accepts."""
    data = json.loads((dest/'release.json').read_bytes()).get('data')
    require(isinstance(data, dict) and
            all(type(data.get(k)) is int and data[k] >= 1 for k in
                ('format', 'reader', 'writer', 'minReader', 'minWriter')) and
            data['reader'] >= data['minReader'] and data['writer'] >= data['minWriter'],
            'Invalid film data format')
    downloads = dest/'downloads'
    helper = json.loads((downloads/'origin-helper.json').read_bytes())
    archive = helper.get('archiveCompatibility')
    require(helper.get('protocolVersion') == 1 and type(helper['protocolVersion']) is int and
            re.fullmatch(r'\d+\.\d+\.\d+(?:[-+][\w.-]+)?', helper.get('helperVersion','')) and
            isinstance(archive, dict) and archive.get('format') == 'houdu-qt-experiment' and
            isinstance(archive.get('read'), list) and all(type(x) is int for x in archive['read']) and
            1 in archive['read'] and type(archive.get('write')) is int and archive['write'] == 1,
            'Incompatible film helper')
    parts = helper.get('parts')
    require(isinstance(parts, list) and 0 < len(parts) < 900, 'Invalid helper parts')
    names = [f'origin-helper-{i:03}.bin' for i in range(len(parts))]
    require({p.name for p in downloads.glob('*.bin')} == set(names), 'Incomplete helper files')
    checksum, total = hashlib.sha256(), 0
    for name, part in zip(names, parts):
        payload = (downloads/name).read_bytes()
        require(part.get('file') == name and len(payload) == part.get('bytes') and
                hashlib.sha256(payload).hexdigest() == part.get('sha256'), 'Invalid helper part')
        checksum.update(payload)
        total += len(payload)
    require(total > 0 and total == helper.get('bytes') and checksum.hexdigest() == helper.get('sha256'),
            'Invalid assembled helper')
    return dict(data=data, archive=archive, helper=helper['helperVersion'], protocol=helper['protocolVersion'])

def mount_text(text, prefix, build):
    # Keep virtual API paths, scientific inputs, third-party URLs and licence text intact.
    text = re.sub(r'''(["'])(/)(?=(?:static/|validation[.]html|release[.]json|releases/|downloads/|[?]project=))''',
                  lambda m:m[1]+prefix+'/',text)
    text = text.replace('href="/"','href="'+prefix+'/"')
    if 'id="startup-status"' in text:
        entry = prefix+'/releases/'+build+'/static/app.js'
        old = '<script type="module" src="'+entry+'"></script>'
        require(text.count(old)==1, 'Unexpected film entry point')
        # Ship our small bootstrap with the page. A failed extra script request
        # must not strand the inert controls before error handling even starts.
        # Keep serving boot.js separately for browsers with an older HTML shell.
        loader=Path(__file__).with_name('boot.js').read_text(encoding='utf-8')
        require('</script' not in loader.lower(), 'Unsafe bootstrap terminator')
        # Failed preloads can outlive the entire iframe in WebKit. A direct
        # import lets a fresh frame actually request the entry again.
        text=text.replace(old, '<script type="module" id="film-entry" data-main="'+entry+'">'+loader+'</script>')
    return text

def extract_film(archive, target, repo, tag):
    prefix='/'+repo.split('/')[1]+'/film'
    with ZipFile(archive) as z:
        files=z.infolist()
        require(len(files)<900 and sum(f.file_size for f in files)<512*1024**2, 'Film size limit')
        seen=set()
        for f in files:
            n=f.filename
            require(n.casefold() not in seen and not f.flag_bits&1 and not n.startswith('/') and
                    n==PurePosixPath(n).as_posix() and '\\' not in n and ':' not in n and
                    not any(s.startswith('.') for s in n.split('/')) and f.file_size<=64*1024**2 and
                    stat.S_IFMT(f.external_attr>>16) in {0,stat.S_IFREG}, 'Unsafe film member')
            seen.add(n.casefold())
        cfg=json.loads(z.read('public/release.json'))
        build=cfg['id']
        require(cfg['schema']==1 and re.fullmatch('[a-f0-9]{24}',build) and
                re.fullmatch('/runtimes/[a-f0-9]{24}/',cfg['runtimeBase']), 'Invalid film version')
        version='releases/'+build+'/'
        runtime=cfg['runtimeBase'][1:]
        cfg.update(publicOrigin='https://'+repo.split('/')[0].lower()+'.github.io',
                   runtimeBase=prefix+'/'+runtime,distribution=tag)
        dest=Path(target)
        dest.mkdir()
        inventory={}
        def emit(name,data):
            require(name not in inventory,'Duplicate film path')
            p=dest/name
            p.parent.mkdir(parents=True,exist_ok=True)
            p.write_bytes(data)
            inventory[name]={'size':len(data),'sha256':hashlib.sha256(data).hexdigest()}
        for f in files:
            if not f.filename.startswith('public/'):
                continue
            name=f.filename[7:]
            if not (name in ('index.html','validation.html','release.json') or
                    re.fullmatch('static/[a-z-]+[.]html',name) or
                    name.startswith((version,runtime,'licenses/')) or
                    re.fullmatch(r'downloads/origin-helper(?:[.]json|-[0-9]{3}[.]bin)',name)):
                continue
            require(re.fullmatch(r'[a-zA-Z0-9_./+-]+',name),'Invalid resource path')
            ext=Path(name).suffix.lower()
            require(ext in {'.js','.mjs','.css','.html','.svg','.txt','.json','.woff','.woff2','.wasm','.whl','.zip','.bin','.png','.ico'} or name.startswith('licenses/'),'Unexpected film resource')
            data=z.read(f)
            if name=='release.json' or name==version+'release-config.mjs':
                meta=json.dumps(cfg,ensure_ascii=False,sort_keys=True,indent=2)
                data=((meta if name=='release.json' else 'export const RELEASE = '+meta+';')+'\n').encode()
            elif name.endswith('.html') or (name.startswith(version) and name.endswith(('.js','.mjs')) and '/engine/' not in name):
                data=mount_text(data.decode('utf8'),prefix,build).encode('utf8')
            emit(name,data)
        for name in ['boot.js','isolation.js']:
            source=Path(__file__).with_name(name).read_text(encoding='utf-8')
            if name=='isolation.js':
                source=instrument_worker(source, dest/runtime, runtime)
            emit(name,source.encode('utf-8'))
        required={'index.html','validation.html','release.json',runtime+'pyodide.mjs',runtime+'pyodide.asm.wasm',
                  'downloads/origin-helper.json',version+'engine/houdu-simd.wasm',version+'science.zip',
                  version+'science-worker.mjs',version+'release-config.mjs',version+'static/app.js'}
        require(required<=inventory.keys(),'Incomplete film site')
        for page in dest.rglob('*.html'):
            for url in re.findall(r'''(?:src|href|data-main)=["'](/[^"']*)''',page.read_text(encoding='utf8')):
                require(url.startswith(prefix+'/') and (url==prefix+'/' or url[len(prefix)+1:] in inventory),
                        'Broken film link '+url)
        receipt={'build':build,'release':tag,'files':inventory}
        (dest/'film-manifest.json').write_text(json.dumps(receipt,indent=2,sort_keys=True)+'\n',encoding='utf8',newline='\n')
        return build
