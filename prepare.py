"""Prepare a Pages artifact from public release downloads; no application checkout is needed."""
import argparse
import hashlib
import html
import json
import re
import shutil
import stat
import tempfile
import zipfile
from workspace_site import install_workspace
from film_pages import extract_film, film_compatibility
from pathlib import Path, PurePosixPath

REGULAR, ADVANCED, FILM, SUMS = "05-Workbench.html", "05-Advanced-Windows.zip", "04-Web-Windows.zip", "SHA256SUMS.txt"
UNIFIED = "05-Workbench-Windows.zip"
WRAPPERS = {"PL05-Advanced.exe", "使用说明.txt", "source/LocalWorkbench.cs"}
UNIFIED_WRAPPERS = {"Open05.exe", "使用说明.txt", "source/LocalWorkbench.cs"}
ALLOWED = re.compile(r'(?:index\.html|app/[a-zA-Z0-9_-]+\.(?:js|css)|shared/[a-zA-Z0-9_-]+\.js|'
                     r'engine/(?:[a-zA-Z0-9_]+/)*[a-zA-Z0-9_]+\.py|licenses/[a-zA-Z0-9_.-]+|'
                     r'runtime/(?:pyodide(?:\.asm)?\.mjs|pyodide\.asm\.wasm|pyodide-lock\.json|python_stdlib\.zip|(?:numpy|scipy)-[a-zA-Z0-9_.-]+\.whl))')
REQUIRED = {"index.html", "app/main.js", "app/worker.js", "engine/session.py", "runtime/pyodide.asm.wasm"}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def asset_table(meta, repo):
    require(re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9-]*/[a-zA-Z0-9_.-]+', repo), "Invalid repository")
    tag = meta["tag_name"]
    require(re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}', tag), "Unexpected release tag")
    require(meta["draft"] is False and meta["prerelease"] is False and meta.get("published_at"), "A published stable release is required")
    base = "https://github.com/" + repo + "/releases/"
    require(meta["html_url"] == base + "tag/" + tag, "Release belongs to another repository")
    files = {}
    for a in meta["assets"]:
        name = a["name"]
        if name not in {REGULAR, ADVANCED, UNIFIED, FILM, SUMS}:
            continue
        require(a["state"] == "uploaded" and name not in files and a["size"] > 0, "Invalid or duplicated release asset")
        require(a["browser_download_url"] == base + "download/" + tag + "/" + name, "Unexpected asset origin")
        require(re.fullmatch(r'sha256:[a-f0-9]{64}', a.get("digest") or ''), "Missing GitHub SHA-256 for " + name)
        files[name] = a
    if UNIFIED in files:
        require(files.keys() == {UNIFIED, FILM, SUMS}, "Unified releases must have exactly one 05 workbench and the 04 package")
    else:
        require({REGULAR, ADVANCED, SUMS} <= files.keys(), "Release lacks a required download")
    return files


def read_checked(folder, name, entry):
    p = folder / name
    require(p.is_file() and not p.is_symlink() and p.stat().st_size == entry["size"], "Asset size mismatch: " + name)
    data = p.read_bytes()
    require("sha256:" + digest(data) == entry["digest"], "Asset digest mismatch: " + name)
    return data


def checksums(data):
    values = {}
    for line in data.decode("utf-8-sig").splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        m = re.fullmatch(r'([a-fA-F0-9]{64})[ \t]+\*?([^/\\\s]+)', line.strip())
        require(m and m[2] not in values, "Invalid or duplicate SHA256SUMS entry")
        values[m[2]] = m[1].lower()
    return values


def extract_site(archive, dest, *, unified=False):
    manifest_name = "workbench-manifest.json" if unified else "advanced-manifest.json"
    wrappers = UNIFIED_WRAPPERS if unified else WRAPPERS
    required = REQUIRED | {"workbench.js"} if unified else REQUIRED
    additions = {"workbench.js", "app/peaks.html"} if unified else set()
    with zipfile.ZipFile(archive) as z:
        infos=z.infolist()
        require(len(infos) <= 512 and sum(i.file_size for i in infos) <= 256 * 1024**2, "Unexpected archive size")
        names=set()
        for i in infos:
            n=i.filename
            require(n.casefold() not in names and not i.flag_bits & 1 and n==PurePosixPath(n).as_posix()
                    and '\\' not in n and ':' not in n and not n.startswith('/') and not any(c.startswith('.') for c in n.split('/'))
                    and i.file_size <= 64 * 1024**2 and stat.S_IFMT(i.external_attr >> 16) in {0,stat.S_IFREG}, "Unsafe archive member")
            names.add(n.casefold())
        require('site/' + manifest_name in z.namelist(), "Missing expected static manifest")
        manifest=json.loads(z.read('site/' + manifest_name))
        entries=manifest['files']
        require(manifest['schema']==1 and required <= entries.keys() and
                all(n in additions or ALLOWED.fullmatch(n) for n in entries), "Unexpected static inventory")
        require(set(z.namelist()) == {'site/'+n for n in entries} | {'site/'+manifest_name} | wrappers, "Unlisted archive member")
        expected_build = digest(json.dumps(entries,sort_keys=True,separators=(',',':')).encode())
        require(manifest['build']==expected_build, "Static build identity mismatch")
        for n,ref in entries.items():
            data=z.read('site/'+n)
            require(ref=={'size':len(data),'sha256':digest(data)}, "Static asset mismatch: "+n)
            target=dest.joinpath(*n.split('/'));target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
        (dest/manifest_name).write_bytes(z.read('site/'+manifest_name))
        return manifest['build']


def extract_advanced(archive, dest):
    return extract_site(archive, dest, unified=False)


def once(value,old,new):
    require(value.count(old)==1,"Published workbench structure changed; update and re-test its Pages integration")
    return value.replace(old,new)


def regular_page(data,download,advanced_zip):
    page=data.decode('utf-8')
    scripts=re.findall(r'<script\b[^>]*>.*?</script>',page,flags=re.S|re.I)
    require(len(scripts)==1, "Expected one self-contained workbench script")
    # Patch the site's navigation only. Links in the original downloadable HTML remain untouched.
    matches = re.findall(r'<a id="advanced-workbench" href="(https://[^"<>]+/advanced/)"',page)
    require(len(matches)==1,"Expected public advanced entry is missing")
    advanced=matches[0]
    offline=re.findall(r'<a id="advanced-offline" href="(https://[^"<>]+)"',page)
    require(len(offline)==1,"Expected public advanced download is missing")
    page=once(page,'id="advanced-offline" href="'+offline[0]+'"','id="advanced-offline" href="'+html.escape(advanced_zip,quote=True)+'"')
    page=once(page,'href="'+advanced+'"','href="../advanced/"')
    page=once(page,'href="" download="PL05-Workbench.html"','href="'+html.escape(download,quote=True)+'" download="PL05-Workbench.html"')
    # A Pages project and the Windows pairing service run on separate browser origins.
    # Browser BroadcastChannel works between the two local 05 pages, never across those origins.
    for key in ("advanced-host-fit","transfer-selection"):
        require(page.count('id="'+key+'"')==1,"Host transfer control changed")
    page=once(page,'</head>','<style>#transfer-selection,#advanced-host-fit{display:none!important}</style></head>')
    page=once(page,'<button id="save-selection">','<p>连接 Origin 时，先保存选区工程，再在已配对主机中打开。</p><button id="save-selection">')
    require(re.findall(r'<script\b[^>]*>.*?</script>',page,flags=re.S|re.I)==scripts, "Workbench JavaScript changed")
    return page


def build(folder,dest,repo):
    meta=json.loads((folder/'release.json').read_bytes())
    files=asset_table(meta,repo)
    sums=checksums(read_checked(folder,SUMS,files[SUMS]))
    unified = UNIFIED in files
    downloads = [UNIFIED] if unified else [REGULAR, ADVANCED]
    for name in downloads + ([FILM] if FILM in files else []):
        require(sums.get(name)==files[name]['digest'][7:], "Checksum list differs from release metadata: "+name)
    if unified or ((folder/FILM).exists() and FILM in files):
        read_checked(folder,FILM,files[FILM])
    for name in downloads:
        read_checked(folder,name,files[name])
    require(not dest.exists(),"Output must be a new directory")
    dest.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as temporary:
        tree=Path(temporary)/'site';tree.mkdir()
        advanced, pl = tree/'advanced', tree/'pl'
        advanced.mkdir()
        pl.mkdir()
        def url(name):
            return html.escape(files[name]['browser_download_url'], quote=True)
        film_build=None
        film_links='<a class="open" href="'+url(FILM)+'">下载 Windows 版</a>' if FILM in files else ''
        if unified:
            film_build=extract_film(folder/FILM,tree/'film',repo,meta['tag_name'])
            film_links=('<a class="open" href="./film/">独立入口</a>'
                        '<a href="'+url(FILM)+'">下载 Windows 离线包</a>')
            # The Pages workbench must match the offline manifest byte for byte.
            build_id=extract_site(folder/UNIFIED,pl,unified=True)
            page=(pl/'index.html').read_text(encoding='utf-8')
            legacy='https://github.com/'+repo+'/releases/latest/download/'+UNIFIED
            if legacy in page:
                # Older ZIPs used latest. Adjust only that link during a rollback and
                # recompute the served manifest without mutating the archived kit.
                page=once(page,legacy,url(UNIFIED))
                data=page.encode()
                (pl/'index.html').write_bytes(data)
                record=pl/'workbench-manifest.json'
                manifest=json.loads(record.read_bytes())
                manifest['files']['index.html']={'size':len(data),'sha256':digest(data)}
                build_id=manifest['build']=digest(json.dumps(manifest['files'],sort_keys=True,separators=(',',':')).encode())
                record.write_bytes(json.dumps(manifest,indent=2).encode())
            require(url(UNIFIED) in page, 'Missing unified download link')
            redirect = ('<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
                        '<meta http-equiv="refresh" content="0;url=../pl/"><title>退火光谱分析</title>'
                        '<p>分峰与残差已并入 <a href="../pl/">退火光谱工作台</a>。</p></html>')
            (advanced/'index.html').write_bytes(redirect.encode())
            links = '<a class="open" href="./pl/">独立入口</a><a href="'+url(UNIFIED)+'">下载 Windows 离线包</a>'
        else:
            # Old tags retain their original handoff, dedicated tools and downloads.
            build_id=extract_advanced(folder/ADVANCED,advanced)
            (advanced/'downloads').mkdir()
            shutil.copyfile(folder/ADVANCED,advanced/'downloads'/'PL05-Advanced.zip')
            workbench=regular_page((folder/REGULAR).read_bytes(),files[REGULAR]['browser_download_url'],files[ADVANCED]['browser_download_url'])
            (pl/'index.html').write_bytes(workbench.encode())
            links = ('<a class="open" href="./pl/">打开常规工作台</a><a href="./advanced/">打开高级工作台</a>'
                     '<a href="'+url(REGULAR)+'">下载离线 HTML</a><a href="'+url(ADVANCED)+'">下载高级离线包</a>')
        suite = install_workspace(tree, meta['tag_name'], film_build, build_id) if unified else {}
        landing=Path(__file__).with_name('index.html').read_text(encoding='utf-8')
        if not suite.get('spectrum_commands'):
            # A rollback must not suggest direct T or raw-count routes that
            # the selected release cannot open.
            landing=once(landing,'<body data-workspace=', '<body class="paired" data-workspace=')
            landing=landing.replace('<h1>选择光谱类型</h1>', '<h1>选择工作台</h1>')
            landing=landing.replace('打开反射率测厚', '打开膜厚分析').replace('<h2>反射率</h2>','<h2>膜厚分析</h2>')
        if FILM not in files:
            landing=once(landing,'<section id="film">','<section id="film" hidden>')
        if film_build and (tree/'film/releases'/film_build/'static/origin-link.js').is_file():
            landing=once(landing,'<div id="origin-helper" hidden>', '<div id="origin-helper">')
        for name,value in {'@@PORTAL_RELEASE@@':meta['tag_name'],
                           '@@FILM_LINKS@@':film_links, '@@FILM_BUILD@@':film_build or '', '@@LINKS@@':links,
                           '@@RELEASE@@':html.escape(meta['html_url'],quote=True),'@@TAG@@':meta['tag_name']}.items():
            landing=once(landing,name,value)
        if not suite:
            landing=re.sub(r'<a [^>]*class="suite-link".*?</a>', '', landing)
        landing=landing.replace('@@WORKSPACE@@',suite.get('workspace_build',''))
        (tree/'index.html').write_bytes(landing.encode())
        (tree/'.nojekyll').touch()
        packages=downloads+([FILM] if FILM in files else [])
        receipt={'release':meta['tag_name'],'download_sha256':{n:files[n]['digest'][7:] for n in packages},
                 'downloads':{n:files[n]['browser_download_url'] for n in packages},
                 'online_html_sha256':digest((pl/'index.html').read_bytes()),
                 ('workbench_build' if unified else 'advanced_build'):build_id}
        if film_build:
            receipt.update(suite)
            receipt['film_build']=film_build
            receipt['film_compatibility']=film_compatibility(tree/'film')
            receipt['film_manifest_sha256']=digest((tree/'film/film-manifest.json').read_bytes())
            receipt['pl_manifest_sha256']=digest((pl/'workbench-manifest.json').read_bytes())
        (tree/'version.json').write_bytes((json.dumps(receipt,indent=2)+'\n').encode('utf-8'))
        tree.rename(dest)
    return receipt


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input',type=Path);parser.add_argument('output',type=Path);parser.add_argument('--repository',required=True)
    args=parser.parse_args(); print(json.dumps(build(args.input,args.output,args.repository),indent=2))
