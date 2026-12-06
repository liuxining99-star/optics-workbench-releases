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
from pathlib import Path, PurePosixPath

REGULAR, ADVANCED, FILM, SUMS = "05-Workbench.html", "05-Advanced-Windows.zip", "04-Web-Windows.zip", "SHA256SUMS.txt"
WRAPPERS = {"PL05-Advanced.exe", "使用说明.txt", "source/LocalWorkbench.cs"}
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
        if name not in {REGULAR, ADVANCED, FILM, SUMS}:
            continue
        require(a["state"] == "uploaded" and name not in files and a["size"] > 0, "Invalid or duplicated release asset")
        require(a["browser_download_url"] == base + "download/" + tag + "/" + name, "Unexpected asset origin")
        require(re.fullmatch(r'sha256:[a-f0-9]{64}', a.get("digest") or ''), "Missing GitHub SHA-256 for " + name)
        files[name] = a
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


def extract_advanced(archive, dest):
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
        manifest=json.loads(z.read('site/advanced-manifest.json'))
        entries=manifest['files']
        require(manifest['schema']==1 and REQUIRED <= entries.keys() and all(ALLOWED.fullmatch(n) for n in entries), "Unexpected static inventory")
        require(set(z.namelist()) == {'site/'+n for n in entries} | {'site/advanced-manifest.json'} | WRAPPERS, "Unlisted archive member")
        expected_build = digest(json.dumps(entries,sort_keys=True,separators=(',',':')).encode())
        require(manifest['build']==expected_build, "Static build identity mismatch")
        for n,ref in entries.items():
            data=z.read('site/'+n)
            require(ref=={'size':len(data),'sha256':digest(data)}, "Static asset mismatch: "+n)
            target=dest.joinpath(*n.split('/'));target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
        (dest/'advanced-manifest.json').write_bytes(z.read('site/advanced-manifest.json'))
        return manifest['build']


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
    for name in [REGULAR, ADVANCED] + ([FILM] if FILM in files else []):
        require(sums.get(name)==files[name]['digest'][7:], "Checksum list differs from release metadata: "+name)
    html_bytes=read_checked(folder,REGULAR,files[REGULAR])
    read_checked(folder,ADVANCED,files[ADVANCED])
    require(not dest.exists(),"Output must be a new directory")
    dest.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as temporary:
        tree=Path(temporary)/'site';tree.mkdir()
        advanced=tree/'advanced'
        build_id=extract_advanced(folder/ADVANCED,advanced)
        (advanced/'downloads').mkdir()
        shutil.copyfile(folder/ADVANCED,advanced/'downloads'/'PL05-Advanced.zip')
        (tree/'pl').mkdir()
        workbench=regular_page(html_bytes,files[REGULAR]['browser_download_url'],files[ADVANCED]['browser_download_url'])
        (tree/'pl'/'index.html').write_bytes(workbench.encode())
        landing=Path(__file__).with_name('index.html').read_text(encoding='utf-8')
        optional04=''
        if FILM in files:
            optional04='<section><h2>04 · 膜厚分析</h2><p>完整解压后双击 Open04.exe，在 Windows 电脑上打开膜厚工作台。</p><a href="'+html.escape(files[FILM]['browser_download_url'],quote=True)+'">下载 Windows 版</a></section>'
        for name,value in {'@@REGULAR@@':files[REGULAR]['browser_download_url'],'@@ADVANCED@@':files[ADVANCED]['browser_download_url'],
                           '@@RELEASE@@':meta['html_url'],'@@TAG@@':meta['tag_name'],'@@OPTIONAL04@@':optional04}.items():
            landing=once(landing,name,value if name=='@@OPTIONAL04@@' else html.escape(value,quote=True))
        (tree/'index.html').write_bytes(landing.encode())
        (tree/'.nojekyll').touch()
        receipt={'release':meta['tag_name'],'download_sha256':{n:files[n]['digest'][7:] for n in [REGULAR,ADVANCED]},
                 'online_html_sha256':digest(workbench.encode()),'advanced_build':build_id}
        (tree/'version.json').write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8')
        tree.rename(dest)
    return receipt


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input',type=Path);parser.add_argument('output',type=Path);parser.add_argument('--repository',required=True)
    args=parser.parse_args(); print(json.dumps(build(args.input,args.output,args.repository),indent=2))
