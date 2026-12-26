"""Register the mobile selection tool in the real toolbar and preserve editor focus."""
import base64
import hashlib
import re


def patch(document):
    matches = list(re.finditer(r'<script>(.*?)</script>', document, re.S))
    if len(matches) != 1:
        raise ValueError('Cannot identify the app renderer')
    body = matches[0].group(1)
    edits = (
        ('E(N,P.left,P.bottom+4,!0);return}let H=!a.hidden',
         'E(N,P.left,P.bottom+4,Q.inkstoneMobileKeepFocus!==!0);return}let H=!a.hidden'),
        ('"Minus"],["insert"', '"Minus"],["mobileSelection","选区和块操作","Ellipsis"],["insert"'),
        ('["rule","table"]])', '["rule","table"],["mobileSelection","rule"]])'),
        ('if(t==="style")return`<button type="button" data-act="style" ${n}',
         'if(t==="mobileSelection")return `<button type="button" class="icon-btn" id="mobile-block-actions" data-act="mobileSelection" ${n} title="选区和块操作" aria-label="选区和块操作" aria-haspopup="menu" aria-controls="editor-menu" aria-expanded="false"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor"><circle cx="5" cy="12" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="19" cy="12" r="1.75"/></svg></button>`;if(t==="style")return`<button type="button" data-act="style" ${n}'),
    )
    patched = body
    for before, after in edits:
        if patched.count(before) != 1:
            raise ValueError('Cannot locate the exact editor toolbar landmark: ' + before)
        patched = patched.replace(before, after, 1)

    def csp(body):
        return "'sha256-" + base64.b64encode(hashlib.sha256(body.encode('utf-8')).digest()).decode('ascii') + "'"

    old_hash = csp(body)
    if document.count(old_hash) != 1 or not re.search(r'script-src [^;]*' + re.escape(old_hash), document):
        raise ValueError('Existing editor renderer differs from its unique CSP script digest')
    start, end = matches[0].span(1)
    return (document[:start] + patched + document[end:]).replace(old_hash, csp(patched), 1)

