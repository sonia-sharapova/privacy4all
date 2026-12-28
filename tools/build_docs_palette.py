"""Generate style/docs-palette.css: the classic stylesheets' colours, remapped
to the docs style's palette variables.

The classic look (styles.css + style/p4a-blocks.css) hard-codes its colours:
frosted whites, greys, a blue accent. The docs style (style/docs.css) needs the
same rules in light and dark, so this script copies every rule that sets a
colour, keeps only its colour properties, maps each colour to a variable
(--text, --muted, --surface, --border, --accent ...) and scopes the rule to
html[data-style="docs"]. Layout lives in style/docs.css, written by hand.

Night/contrast/backdrop rules of the classic style are skipped: the docs style
has its own dark mode and never sets those attributes.

Re-run after changing colours in the classic stylesheets:

    python3 tools/build_docs_palette.py
"""
import colorsys, os, re

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCES = ['styles.css', 'style/p4a-blocks.css']
OUT = os.path.join(HERE, 'style', 'docs-palette.css')
SCOPE = 'html[data-style="docs"]'
SKIP_SEL = re.compile(r'data-(night|contrast|backdrop|glass)|::selection|@')
NAMED = {'white': (255, 255, 255), 'black': (0, 0, 0), '#fff': (255, 255, 255)}
COLOR_RE = re.compile(r'#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\bwhite\b|\bblack\b')


def parse(c):
    c = c.strip()
    if c.lower() in NAMED:
        return NAMED[c.lower()] + (1.0,)
    if c.startswith('#'):
        h = c[1:]
        if len(h) in (3, 4):
            h = ''.join(x * 2 for x in h)
        r, g, b = (int(h[i:i + 2], 16) for i in (0, 2, 4))
        a = int(h[6:8], 16) / 255 if len(h) == 8 else 1.0
        return r, g, b, a
    nums = re.findall(r'[\d.]+%?', c)
    r, g, b = (float(n.rstrip('%')) for n in nums[:3])
    a = nums[3] if len(nums) > 3 else '1'
    a = float(a.rstrip('%')) / 100 if a.endswith('%') else float(a)
    return r, g, b, a


def kind(c):
    """Classify a colour: white/dark/grey/accent/hue, with its lightness."""
    r, g, b, a = parse(c)
    h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
    if s > 0.25 and 0.12 < l < 0.92:
        if 0.55 < h < 0.7:
            return 'accent', l, a
        return 'hue', l, a
    return ('light' if l > 0.8 else 'dark' if l < 0.3 else 'grey'), l, a


def map_fg(c):
    k, l, a = kind(c)
    if k == 'accent':
        return 'var(--accent)'
    if k == 'dark':
        return 'var(--text)'
    if k == 'grey':
        return 'var(--text-2)' if l < 0.42 else 'var(--muted)'
    if k == 'light' and l < 0.97:
        return 'var(--muted)'
    return None  # white text on a coloured fill, or a hue: keep


def map_bg(c):
    k, l, a = kind(c)
    if k == 'light':
        if a < 0.3:
            return 'var(--surface-hover)'
        return 'var(--surface)' if l > 0.97 else 'var(--surface-2)'
    if k == 'accent':
        return 'var(--accent-bg)' if a < 0.5 else 'var(--accent)'
    if k == 'dark':
        return 'var(--hover)' if a < 0.2 else 'var(--strong)'
    if k == 'grey':
        return 'var(--surface-2)'
    return None


def map_border(c):
    k, l, a = kind(c)
    if k == 'accent':
        return 'var(--accent-border)' if a < 0.6 else 'var(--accent)'
    if k == 'dark' and a > 0.6:
        return 'var(--border-strong)'
    if k == 'hue':
        return None
    return 'var(--border)'


def sub(value, fn):
    changed = [False]

    def rep(m):
        new = fn(m.group(0))
        if new is None:
            return m.group(0)
        changed[0] = True
        return new
    out = COLOR_RE.sub(rep, value)
    return out, changed[0]


def shadow(value):
    # Glow-style white shadows go; dark drop shadows become the theme shadow.
    if value.strip() == 'none':
        return None
    parts = re.split(r',(?![^(]*\))', value)
    keep = [p for p in parts if 'inset' not in p and not re.search(r'rgba\(255,\s*255,\s*255', p)]
    if not keep:
        return 'none'
    return 'var(--shadow)' if len(keep) == len(parts) and 'inset' not in value else 'var(--shadow)'


def convert(prop, value):
    prop = prop.strip().lower()
    v = value.strip()
    imp = ' !important' if '!important' in v else ''
    v = v.replace('!important', '').strip()
    if prop == 'color':
        new, ch = sub(v, map_fg)
        return (prop, new + imp) if ch else None
    if prop in ('background', 'background-color'):
        if 'url(' in v:
            return None  # images are handled by hand in docs.css
        if 'gradient' in v:
            cols = COLOR_RE.findall(v)
            if cols:
                m = map_bg(cols[0])
                return ('background', (m or 'transparent') + imp) if m else None
            return None
        new, ch = sub(v, map_bg)
        return ('background-color' if prop == 'background' and re.fullmatch(r'var\([^)]*\)', new) else prop, new + imp) if ch else None
    if prop.startswith('border') or prop.startswith('outline') and 'color' in prop or prop == 'outline':
        new, ch = sub(v, map_border)
        return (prop, new + imp) if ch else None
    if prop == 'box-shadow':
        new = shadow(v)
        return (prop, new + imp) if new else None
    if prop in ('fill', 'stroke', 'caret-color', 'text-decoration-color', 'accent-color'):
        new, ch = sub(v, map_fg)
        return (prop, new + imp) if ch else None
    return None


def scope(sel):
    out = []
    for s in re.split(r',(?![^(]*\))', sel):
        s = s.strip()
        if not s:
            continue
        if re.match(r'^html\b', s):
            out.append(SCOPE + s[4:])
        elif re.match(r'^body\b', s):
            out.append(SCOPE + ' ' + s)
        else:
            out.append(SCOPE + ' ' + s)
    return ',\n'.join(out)


def rules(css):
    """Yield (media, selector, body) for every plain rule, one level of @media."""
    css = re.sub(r'/\*.*?\*/', '', css, flags=re.S)
    i, n = 0, len(css)
    while i < n:
        m = re.compile(r'\s*([^{}]+)\{').match(css, i)
        if not m:
            break
        head = m.group(1).strip()
        j = m.end()
        if head.startswith('@media') or head.startswith('@supports'):
            depth, k = 1, j
            while k < n and depth:
                depth += {'{': 1, '}': -1}.get(css[k], 0)
                k += 1
            inner = css[j:k - 1]
            for _, s, b in rules(inner):
                yield head, s, b
            i = k
            continue
        k = css.index('}', j)
        if not head.startswith('@'):
            yield None, head, css[j:k]
        i = k + 1


def main():
    out = ['/* GENERATED by tools/build_docs_palette.py — do not edit by hand.',
           '   The classic stylesheets\' colours, mapped to the docs palette. */', '']
    for src in SOURCES:
        css = open(os.path.join(HERE, src), encoding='utf-8').read()
        out.append('/* ---- from ' + src + ' ---- */')
        for media, sel, body in rules(css):
            if SKIP_SEL.search(sel) or 'print' in (media or ''):
                continue
            decls = []
            for d in re.split(r';(?![^(]*\))', body):
                if ':' not in d:
                    continue
                prop, val = d.split(':', 1)
                if '{' in val:
                    continue
                c = convert(prop, val)
                if c:
                    decls.append('  %s: %s;' % c)
            if not decls:
                continue
            rule = scope(sel) + ' {\n' + '\n'.join(decls) + '\n}'
            out.append(media + ' {\n' + rule + '\n}' if media else rule)
    open(OUT, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
    print('wrote', os.path.relpath(OUT, HERE), sum(l.count(' {\n') for l in out), 'rules')


if __name__ == '__main__':
    main()
