"""Build a short list of public compute dependencies from the verified release."""

from hashlib import sha256
import json
from pathlib import Path
import re


SLOT = 'const runtimeFiles=null;'
ASSETS = re.compile(r'pyodide(?:\.asm)?\.mjs|pyodide\.asm\.wasm|python_stdlib\.zip|'
                    r'pyodide-lock\.json|(?:numpy|scipy)-[a-zA-Z0-9_.+-]+\.whl')


def instrument_worker(source, directory, prefix):
    """Only bytes in the extracted static runtime directory can become cache entries."""
    if source.count(SLOT) != 1 or not re.fullmatch(r'(?:runtimes/[a-f0-9]{24}|pl/runtime)/', prefix):
        raise ValueError('Invalid runtime cache mount')
    catalog = {}
    for path in sorted(directory.glob('*')):
        if not ASSETS.fullmatch(path.name) or not path.is_file():
            continue
        body = path.read_bytes()
        if not 0 < len(body) <= 32 * 1024 * 1024:
            raise ValueError('Unexpected runtime resource size')
        catalog[prefix + path.name] = [len(body), sha256(body).hexdigest()]
    template = Path(__file__).with_name('runtime-cache.js').read_text(encoding='utf-8')
    args = json.dumps(catalog, sort_keys=True, separators=(',', ':'))
    return source.replace(SLOT, template + '\n\nconst runtimeFiles=createRuntimeCache(' + args + ');')
