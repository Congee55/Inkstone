#!/usr/bin/env python3
"""Render Android overlay from the exact public counterpart source archive."""
import argparse
import base64
import hashlib
import re
import zipfile
from pathlib import Path

ZIP_SHA = '865d2ff034cc417c6b2861289cf08924e42c1e84b805923364f2ff9e5c8eea45'
MEMBER = 'Inkstone-0.2.23/dist/index.html'
here = Path(__file__).resolve().parent

V2_COMPONENTS = ('layout', 'editor', 'settings')
V4_COMPONENTS = ('editor', 'settings', 'sync', 'agent')

def tag_attachment_download(document):
    landmark = 'Ae.href=z,Ae.download=n.attrs.name,document.body.append(Ae)'
    scripts = list(re.finditer(r'<script>(.*?)</script>', document, re.S))
    if len(scripts) != 1 or scripts[0].group(1).count(landmark) != 1:
        raise ValueError('Cannot locate the exact upstream attachment-download adapter')
    main = scripts[0]
    before = main.group(1)
    digest = lambda body: base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()
    old_hash = 'sha256-' + digest(before)
    if document.count(old_hash) != 1:
        raise ValueError('Upstream script does not match CSP')
    changed = before.replace(landmark, 'Ae.href=z,Ae.download=n.attrs.name,Ae.dataset.inkDownloadKind="attachments",document.body.append(Ae)', 1)
    document = document[:main.start(1)] + changed + document[main.end(1):]
    return document.replace(old_hash, 'sha256-' + digest(changed), 1)


def patch_upstream(document, allow_incomplete=False):
    if (here / 'agent-v4.js').is_file() or not allow_incomplete:
        from agent_v4_patch import patch as patch_agent
        document = patch_agent(document)
    if (here / 'sync_v5_patch.py').is_file() or not allow_incomplete:
        from sync_v5_patch import patch as patch_sync
        document = patch_sync(document)
    if (here / 'editor_v5_patch.py').is_file() or not allow_incomplete:
        from editor_v5_patch import patch as patch_editor
        document = patch_editor(document)
    from reference_v8_patch import patch as patch_reference
    from share_credential_patch import patch as patch_share_credential
    from note_location_patch import patch as patch_note_location
    from sync_nav_patch import patch as patch_nav
    return patch_nav(patch_note_location(patch_share_credential(patch_reference(tag_attachment_download(document)))))


def build(source, out, components=V2_COMPONENTS, allow_incomplete=False):
    if hashlib.sha256(source.read_bytes()).hexdigest() != ZIP_SHA:
        raise ValueError('Not the exact Inkstone v0.2.23 corresponding source archive')
    with zipfile.ZipFile(source) as archive:
        document = archive.read(MEMBER).decode('utf-8')
    style = (here / 'mobile.css').read_text(encoding='utf-8')
    script = (here / 'mobile.js').read_text(encoding='utf-8')
    for component in components:
        style += '\n' + (here / (component + '-v2.css')).read_text(encoding='utf-8')
        script += '\n;\n' + (here / (component + '-v2.js')).read_text(encoding='utf-8')
    if tuple(components)==V2_COMPONENTS:
        style += '\n'+(here/'services-v3.css').read_text(encoding='utf-8')
        script += '\n;\n'+(here/'services-v3.js').read_text(encoding='utf-8')
        for component in V4_COMPONENTS:
            js, css = here / (component + '-v4.js'), here / (component + '-v4.css')
            if allow_incomplete and not (js.is_file() and css.is_file()):
                continue
            script += '\n;\n' + js.read_text(encoding='utf-8')
            style += '\n' + css.read_text(encoding='utf-8')
        for component in ('editor', 'sync'):
            js, css = here/(component+'-v5.js'), here/(component+'-v5.css')
            if not allow_incomplete or (js.is_file() and css.is_file()):
                script += '\n;\n' + js.read_text(encoding='utf-8')
                style += '\n' + css.read_text(encoding='utf-8')
        if not allow_incomplete or (here/'share-v6.js').is_file():
            script += '\n;\n' + (here/'share-v6.js').read_text(encoding='utf-8')
            style += '\n' + (here/'share-v6.css').read_text(encoding='utf-8')
        script += "\n;\n" + (here / "reference-v8.js").read_text(encoding="utf-8")
        for js_name, css_name in (
            ('ai-references-v8.js', 'ai-workbench-v8.css'),
            ('settings-v8.js', 'settings-v8.css'),
        ):
            js, css = here/js_name, here/css_name
            if not allow_incomplete or (js.is_file() and css.is_file()):
                script += '\n;\n' + js.read_text(encoding='utf-8')
                style += '\n' + css.read_text(encoding='utf-8')
        for name in ('workbench-v9.css', 'refs-v9.css'):
            file = here/name
            if not allow_incomplete or file.is_file():
                style += '\n' + file.read_text(encoding='utf-8')
        document = patch_upstream(document, allow_incomplete)
    bridge = here.parent / 'android-shell' / 'android-download.js'
    script = (here/'vendor/jsqr/jsQR.js').read_text(encoding='utf-8')+'\n;'+script
    script = bridge.read_text(encoding='utf-8') + '\n' + script
    if re.search(r'[\x00-\x08\x0b-\x1f\x7f]',style+script):
        raise ValueError('Overlay contains bytes normalized by the HTML parser')
    if re.search(r'</(?:style|script)', style + script, re.I):
        raise ValueError('Unexpected raw closing element in overlay')
    integrity = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    def replace_once(before, after):
        nonlocal document
        if document.count(before) != 1:
            raise ValueError(f'Ambiguous source landmark: {before}')
        document = document.replace(before, after, 1)
    # Keep downstream CSP offline; patched upstream script was separately rehashed.
    match = re.search(r"script-src [^;]+(?=; font-src data:; connect-src 'none';)", document)
    if not match:
        raise ValueError('No expected offline Content-Security-Policy')
    replace_once(match.group(), match.group() + f" 'sha256-{integrity}'")
    replace_once("\n</head>\n<body>\n",
                 '\n<style id="ink-mobile-css">' + style + '</style>\n</head>\n<body class="ink-mobile">\n')
    ending = "</body>\n</html>"
    before, marker, after = document.rpartition(ending)
    if not marker or after.strip():
        raise ValueError('No expected end of document')
    document = before + '<script id="ink-mobile-js">' + script + '</script>\n' + marker + after
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(document.encode('utf-8'))

if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('source', type=Path)
    p.add_argument('output', type=Path)
    p.add_argument('--only-v2', choices=V2_COMPONENTS, action='append',
                   help='Isolated workstream testing only; omit to build all mobile components')
    p.add_argument('--allow-incomplete-v4', action='store_true', help='Development only')
    a = p.parse_args()
    build(a.source, a.output, a.only_v2 or V2_COMPONENTS, a.allow_incomplete_v4)
