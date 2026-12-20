"""Draws the moving pictures of the README: python tools/readme.py [name ...]

Needs fonttools, brotli and uharfbuzz. Writes docs/readme/*.svg, each in light and dark, and one per language when it
holds words. Everything in them is invented: the discs, their names and the verses. The letters become outlines,
because a picture inside a README cannot bring its own font. Each begins at the moment that explains it best, which is
also the still for who asked for less motion.

A case is a box of 142 x 124 x 12.5 mm. The views take their numbers from src/views/, seen by the same lens,
and the words beside the case from src/verses.js: what the program does, the drawings do.
"""
import io
import math
import random
import sys
from pathlib import Path

import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'docs' / 'readme'
PINK, CREAM = '#E0568F', '#F5EBDD'
THEMES = {
    'light': {'ink': '#231A2E', 'soft': '#6A6270', 'line': '#CFC9D2', 'pink': '#CF3D7B', 'paper': '#F1EDF2'},
    'dark': {'ink': CREAM, 'soft': '#A79FA6', 'line': '#3B3542', 'pink': PINK, 'paper': '#1C1822'},
}
W, H, D = 142, 124, 12.5
CX, CY = 78.3, 62  # the middle of the disc
TAU = 2 * math.pi


# ---------------------------------------------------------------- letters
class Font:
    def __init__(self, weight):
        tt = instantiateVariableFont(TTFont(ROOT / 'public/font/schibsted-grotesk.woff2'), {'wght': weight})
        tt.flavor = None
        raw = io.BytesIO()
        tt.save(raw)
        self.hb = hb.Font(hb.Face(raw.getvalue()))
        self.glyphs, self.names, self.em = tt.getGlyphSet(), tt.getGlyphOrder(), tt['head'].unitsPerEm

    def line(self, text):
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        hb.shape(self.hb, buf)
        pen, x = SVGPathPen(self.glyphs, lambda v: str(round(v))), 0
        for info, at in zip(buf.glyph_infos, buf.glyph_positions):
            self.glyphs[self.names[info.codepoint]].draw(TransformPen(pen, (1, 0, 0, -1, x + at.x_offset, -at.y_offset)))
            x += at.x_advance
        return pen.getCommands(), x


FONTS = {}


def font(weight):
    if weight not in FONTS:
        FONTS[weight] = Font(weight)
    return FONTS[weight]


def width(s, size, weight=600):
    f = font(weight)
    return f.line(s)[1] * size / f.em


def text(s, x, y, size, weight=600, fill='#000', anchor='start'):
    f = font(weight)
    d, w = f.line(s)
    k = size / f.em
    x -= {'start': 0, 'middle': .5}[anchor] * w * k
    return f'<path transform="translate({x:.1f} {y:.1f}) scale({k:.4f})" d="{d}" fill="{fill}"/>'


# ---------------------------------------------------------------- movement
def clamp(x, a=0., b=1.):
    return max(a, min(b, x))


def ease(t, a, b):
    """0 before a, 1 after b, smooth between."""
    x = clamp((t - a) / (b - a))
    return x * x * x * (x * (6 * x - 15) + 10)


def mix(a, b, k):
    return a + (b - a) * k if isinstance(a, (int, float)) else tuple(mix(x, y, k) for x, y in zip(a, b))


def num(v, d):
    s = f'{v:.{d}f}'
    if '.' in s:
        s = s.rstrip('0').rstrip('.')
    if s in ('-0', ''):
        return '0'
    return s.replace('0.', '.', 1) if s.startswith(('0.', '-0.')) else s


KINDS = {  # the property, how its numbers are written, and how many pixels one unit of each is worth
    'matrix': ('transform', lambda v: f"matrix({','.join(num(x, 3) for x in v[:4])},{num(v[4], 1)},{num(v[5], 1)})", (142, 142, 124, 124, 1, 1)),
    'opacity': ('opacity', lambda v: num(v[0], 2), (40,)),
    'spin': ('transform', lambda v: f'rotate({num(v[0], 1)}deg)', (1,)),
    'dash': ('stroke-dashoffset', lambda v: num(v[0], 1), (4,)),
}


class Picture:
    def __init__(self, w, h, seconds, still, title, theme, screen=False):
        self.screen = screen  # what the program shows is seen on its own black, on any page
        self.w, self.h, self.T, self.still, self.title, self.c = w, h, seconds, still, title, THEMES[theme]
        self.css, self.defs, self.body, self.seen = [], [], [], {}
        self.near = .4  # how many pixels what is written may be from what was asked

    def add(self, *parts):
        self.body += parts

    def define(self, name, make):
        if name not in self.seen:
            self.seen[name] = True
            self.defs.append(f'<g id="{name}">{make()}</g>')
        return f'<use href="#{name}"/>'

    def move(self, kind, fn, rate=24):
        """The attributes of something that follows fn(seconds) -> numbers. Only the moments that matter are written."""
        prop, write, worth = KINDS[kind]
        n = round(self.T * rate)
        v = [tuple(fn(i / rate)) for i in range(n)]
        v.append(v[0] if kind != 'spin' else tuple(fn(self.T)))
        keep = {0, n}

        def split(a, b):
            worst, at = self.near, None
            for i in range(a + 1, b):
                k = (i - a) / (b - a)
                far = max(abs(mix(p, q, k) - r) * s for p, q, r, s in zip(v[a], v[b], v[i], worth))
                if far > worst:
                    worst, at = far, i
            if at:
                keep.add(at)
                split(a, at)
                split(at, b)

        split(0, n)
        base = write(tuple(fn(self.still)))
        first = f' transform="{base.replace("deg", "")}"' if prop == 'transform' else f' {prop}="{base}"'
        if all(write(x) == write(v[0]) for x in v):
            return first
        rules = ''.join(f'{num(i / n * 100, 2)}%{{{prop}:{write(v[i])}}}' for i in sorted(keep))
        name = self.seen.get(rules)
        if not name:
            name = self.seen[rules] = f'k{len(self.css)}'
            self.css.append(f'@keyframes {name}{{{rules}}}.{name}{{animation:{name} {self.T}s linear -{self.still:g}s infinite}}')
        return f' class="{name}"{first}'

    def save(self, name):
        style = f'@media (prefers-reduced-motion:no-preference){{{"".join(self.css)}}}'
        if self.screen:
            self.defs.append(f'<clipPath id="screen"><rect width="{self.w}" height="{self.h}" rx="14"/></clipPath>')
            self.body = [f'<g clip-path="url(#screen)"><path d="M0 0h{self.w}v{self.h}H0z" fill="#08070A"/>', *self.body, '</g>']
        s = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" width="{self.w}" height="{self.h}" role="img" aria-labelledby="t">'
             f'<title id="t">{self.title}</title><style>{style}</style><defs>{"".join(self.defs)}</defs>{"".join(self.body)}</svg>\n')
        (OUT / f'{name}.svg').write_text(s, encoding='utf8', newline='\n')
        print(f'{name:24}{len(s) / 1024:6.0f} KB')


# ---------------------------------------------------------------- the discs, all of them invented
def bars(seed, n, colours, thick):
    r = random.Random(seed)
    return ''.join(f'<rect x="{r.uniform(-20, 60):.0f}" y="{4 + i * 113 / n:.1f}" width="{r.uniform(30, 80):.0f}" height="{thick}" rx="1" fill="{r.choice(colours)}"/>' for i in range(n))


def rain():
    r = random.Random(4)
    d = ''.join(f'M{r.uniform(0, 113):.0f} {r.uniform(-5, 105):.0f}l-1.6 {r.uniform(5, 16):.0f}' for _ in range(60))
    return f'<path d="M0 0h113v113H0z" fill="#7E9A9C"/><path d="{d}" stroke="#F3F1E4" stroke-opacity=".7"/><path d="M0 34H113M34 0V113" stroke="#263A40" stroke-width="4"/>'


def windows():
    out = '<path d="M0 0h113v113H0z" fill="#16233E"/>'
    for i in range(7):
        for j in range(7):
            lit = (i, j) == (5, 2)
            out += f'<rect x="{5 + i * 15.2:.0f}" y="{5 + j * 15.2:.0f}" width="11" height="11" fill="{"#FFC65C" if lit else "#25385C"}"/>'
    return out


def garden():
    r = random.Random(8)
    out = '<path d="M0 0h113v113H0z" fill="#0F3B2E"/>'
    for i in range(26):
        x, h = 2 + i * 4.4, r.uniform(30, 95)
        colour = r.choice(['#7BC47F', '#E8E6A1', '#F08A5D', '#BFE3C0'])
        out += f'<path d="M{x:.0f} 113q{r.uniform(-6, 6):.0f} {-h / 2:.0f} {r.uniform(-4, 4):.0f} {-h:.0f}" fill="none" stroke="{colour}" stroke-width="2" stroke-dasharray="4 2"/>'
    return out


def rink():
    colours = ['#FF5E5B', '#FFB347', '#FFE066', '#3DCCC7', '#3A1C71', '#FF5E5B', '#FFB347']
    return '<path d="M0 0h113v113H0z" fill="#3A1C71"/>' + ''.join(f'<circle cx="56" cy="126" r="{122 - i * 14}" fill="{c}"/>' for i, c in enumerate(colours))


def jumps():
    balls = ''.join(f'<circle cx="{5 + i * 13}" cy="{98 - abs(math.sin(i * .62 + .5)) * 80:.0f}" r="7.5" fill="{"#D63A2F" if i == 6 else "#1D1B1A"}"/>' for i in range(9))
    return f'<path d="M0 0h113v113H0z" fill="#F2C230"/>{balls}<path d="M0 106h113v7H0z" fill="#1D1B1A"/>'


LIGHTHOUSE = ('<path d="M0 0h113v113H0z" fill="#EF8A6F"/><path d="M0 46h113v67H0z" fill="#A44C7B"/><circle cx="38" cy="36" r="19" fill="#FFE3A6"/>'
              '<path d="M0 78q30-5 59 3v32H0z" fill="#33477A"/><path d="M113 14C95 24 88 37 80 52S54 78 59 113h54z" fill="#2A1F45"/>'
              '<path d="M113 52C97 55 86 65 80 78s-5 22 0 35h18c-5-12-3-25 2-33s8-10 13-12z" fill="#F3D9B1"/><path d="M6 86h24M11 91h22M16 96h20M21 101h18" stroke="#F9C58F"/>')
SALT = ('<path d="M0 0h113v113H0z" fill="#EDE4DA"/><circle cx="80" cy="30" r="13" fill="#E4572E"/>'
        '<path d="M0 60L113 55M0 66L113 61M0 74L113 68M0 84L113 78M0 96L113 90" stroke="#B9A692" stroke-width="1.6"/><path d="M56 57L15 113H70z" fill="#8F7C6B"/>')
SHELF = '<path d="M0 0h113v113H0z" fill="#E0568F"/>' + bars(6, 12, ['#C43E77'], 6) + '<rect x="14" y="20" width="84" height="8" rx="1" fill="#F5EBDD" transform="rotate(-7 56 24)"/>'
BUS = '<path d="M0 0h113v113H0z" fill="#120D1C"/>' + bars(2, 22, ['#FF8A3D', '#FFD08A', '#E0568F', '#5B4B8A', '#B23A48'], 2.2)
ALBUMS = {  # cover (113 x 113), paper and ink of the spine, who and what in each language
    'lighthouse': (LIGHTHOUSE, '#5B2F5E', '#FFE3A6', {'en': ('Marta and the Tides', 'The Long Way to the Lighthouse'), 'es': ('Marta y las mareas', 'El camino largo al faro')}),
    'bus': (BUS, '#2A2233', '#FFB36B', {'en': ('Night Shift Choir', 'Last Bus, Front Seat'), 'es': ('Coro del turno noche', 'Último bus, primer asiento')}),
    'rain': (rain(), '#B9C4B6', '#263A40', {'en': ('Nobody in Particular', 'Rain on the Skylight'), 'es': ('Nadie en particular', 'Lluvia en la claraboya')}),
    'rink': (rink(), '#E9A23B', '#3A1C71', {'en': ('The Left Skates', 'Roller Rink Geometry'), 'es': ('Los patines zurdos', 'Geometría de la pista')}),
    'salt': (SALT, '#D9CBBB', '#A8391B', {'en': ('Ada Quill', 'Postcards from the Salt Flat'), 'es': ('Ada Pluma', 'Postales del salar')}),
    'garden': (garden(), '#1B5A45', '#E8E6A1', {'en': ('Moss & Daughters', 'The Garden Hums Back'), 'es': ('Musgo e hijas', 'El jardín tararea')}),
    'window': (windows(), '#1C2F4F', '#FFC65C', {'en': ('Third Floor', 'One Window Still Lit'), 'es': ('Tercer piso', 'Una ventana encendida')}),
    'jumps': (jumps(), '#D9AA22', '#1D1B1A', {'en': ('Small Hours Club', 'Nine Small Jumps'), 'es': ('Club de la madrugada', 'Nueve saltitos')}),
    'shelf': (SHELF, '#B8396F', '#F5EBDD', {'en': ('The Borrowers’ Band', 'Somebody Took One Out'), 'es': ('La banda prestada', 'Alguien sacó uno')}),
}
ROW = ['rain', 'jumps', 'bus', 'salt', 'lighthouse', 'garden', 'rink', 'window', 'shelf']
SHEEN = ('<clipPath id="cd"><circle r="56.5"/></clipPath><linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1"><stop offset=".12" stop-color="#fff" stop-opacity="0"/>'
         '<stop offset=".3" stop-color="#fff" stop-opacity=".34"/><stop offset=".42" stop-color="#fff" stop-opacity="0"/><stop offset=".62" stop-color="#fff" stop-opacity="0"/>'
         '<stop offset=".76" stop-color="#fff" stop-opacity=".2"/><stop offset=".9" stop-color="#fff" stop-opacity="0"/></linearGradient>')


def disc(p, a, spin=''):
    """The disc on its tray, round (CX, CY)."""
    if SHEEN not in p.defs:
        p.defs.append(SHEEN)
    art = p.define(f'a-{a}', lambda: ALBUMS[a][0])
    return (f'<g transform="translate({CX} {CY})"><g{spin}><g clip-path="url(#cd)"><g transform="translate(-56.5 -56.5)">{art}</g></g></g>'
            '<circle r="56.5" fill="url(#sheen)" stroke="#fff" stroke-opacity=".35" stroke-width=".8"/><circle r="15.7" fill="#2B2830" stroke="#fff" stroke-opacity=".4" stroke-width=".8"/>'
            '<circle r="11.4" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="1.6"/><circle r="6.6" fill="#0B090D" stroke="#fff" stroke-opacity=".45" stroke-width=".8"/></g>')


def spine(a, lang, w):
    paper, ink, titles = ALBUMS[a][1:]
    title = ''
    if lang:
        artist, name = titles[lang]
        size = min(8, 108 / (width(artist, 1, 700) + width(name, 1) + .6))
        title = (f'<g transform="translate({w / 2 - size * .35:.1f} 8) rotate(90)">{text(artist, 0, 0, size, 700, ink)}'
                 f'{text(name, (width(artist, 1, 700) + .6) * size, 0, size, 600, ink)}</g>')
    return f'<path d="M0 0h{w}v{H}H0z" fill="{paper}"/>{title}'


RIM = f'<rect x=".9" y=".9" width="{W - 1.8}" height="{H - 1.8}" rx="2.5" fill="none" stroke="#fff" stroke-opacity=".42" stroke-width="1.8"/>'


def tray(p):
    def make():
        corners = ''.join(f'<circle cx="{x}" cy="{y}" r="9.5"/>' for x in (25, 131.5) for y in (11, 113))
        return (f'<rect width="{W}" height="{H}" rx="2.5" fill="#0E0C11"/><circle cx="{CX}" cy="{CY}" r="59" fill="#17141B" stroke="#fff" stroke-opacity=".16"/>'
                f'<g fill="none" stroke="#fff" stroke-opacity=".2" stroke-width="1.2">{corners}</g>')
    return p.define('tray', make)


def plastic(p):
    return p.define('plastic', lambda: f'<path d="M2 0H58L10 {H}H2a2 2 0 0 1-2-2V2a2 2 0 0 1 2-2z" fill="#fff" opacity=".09"/>{RIM}<path d="M14 2V{H - 2}" stroke="#fff" stroke-opacity=".3"/>')


def front(p, a, lang):
    return p.define(f'f-{a}', lambda: f'{tray(p)}<g transform="translate(1.5 0)">{spine(a, lang, 11.5)}</g>{disc(p, a)}{plastic(p)}')


# ---------------------------------------------------------------- a case in space: x right, y up, z to the viewer
def turn(x, y, z, order='XYZ'):
    x, y, z = (math.radians(v) for v in (x, y, z))
    one = {'X': [[1, 0, 0], [0, math.cos(x), -math.sin(x)], [0, math.sin(x), math.cos(x)]],
           'Y': [[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]],
           'Z': [[math.cos(z), -math.sin(z), 0], [math.sin(z), math.cos(z), 0], [0, 0, 1]]}
    out = one[order[0]]
    for k in order[1:]:
        out = [[sum(out[i][n] * one[k][n][j] for n in range(3)) for j in range(3)] for i in range(3)]
    return out


# the corner each begins at, its direction across and its direction down, in halves of the case
FACES = {'left': ((-1, 1, -1), (0, 0, 1), (0, -1, 0)), 'right': ((1, 1, 1), (0, 0, -1), (0, -1, 0)), 'top': ((-1, 1, -1), (1, 0, 0), (0, 0, 1)),
         'bottom': ((-1, -1, 1), (1, 0, 0), (0, 0, -1)), 'front': ((-1, 1, 1), (1, 0, 0), (0, -1, 0))}


def face(name, pose, flat=False):
    """pose: x and y on the picture, pixels per millimetre, and the turn. When the face looks away: None, or folded where it is."""
    x, y, k, r = pose
    corner, across, down = FACES[name]

    def see(v):
        return k * sum(r[0][i] * v[i] for i in range(3)), -k * sum(r[1][i] * v[i] for i in range(3))
    o, a, b = see([c * h / 2 for c, h in zip(corner, (W, H, D))]), see(across), see(down)
    if a[0] * b[1] - a[1] * b[0] < .012 * k * k:
        if not flat:
            return None
        a, b = ((0, 0), b) if math.hypot(*a) < math.hypot(*b) else (a, (0, 0))
    if name in ('left', 'right'):  # browsers move between matrices by their first axis: let it be the long one, or thin sides fly off
        a, b = b, (-a[0], -a[1])
    return *a, *b, x + o[0], y + o[1]


def box(p, a, pose, lang=None, opacity=None, spin=None):
    """A closed case that follows pose(seconds). Its faces hide one another as those of any box do."""
    looks = {
        'left': lambda: p.define(f's-{a}', lambda: spine(a, lang, D) + f'<path d="M0 0h{D}v{H}H0z" fill="none" stroke="#fff" stroke-opacity=".35"/>'),
        'right': lambda: p.define('edge', lambda: f'<path d="M0 0h{D}v{H}H0z" fill="#4A4652"/><path d="M{D / 2} 0v{H}" stroke="#fff" stroke-opacity=".3"/>'),
        'top': lambda: p.define('lid', lambda: f'<path d="M0 0h{W}v{D}H0z" fill="#85808E"/><path d="M0 {D / 2}h{W}" stroke="#fff" stroke-opacity=".4"/>'),
        'bottom': lambda: p.define('foot', lambda: f'<path d="M0 0h{W}v{D}H0z" fill="#A9A4B2"/><path d="M0 {D / 2}h{W}" stroke="#fff" stroke-opacity=".5"/>'),
        'front': lambda: f'{tray(p)}<g transform="translate(1.5 0)">{spine(a, lang, 11.5)}</g>{disc(p, a, spin)}{plastic(p)}' if spin else front(p, a, lang),
    }
    out = ''
    for name in FACES:
        if any(face(name, pose(i / 12)) for i in range(round(p.T * 12))):
            out += f'<g{p.move("matrix", lambda t, name=name: face(name, pose(t), True))}>{f'<g transform="rotate(-90)">{looks[name]()}</g>' if name in ("left", "right") else looks[name]()}</g>'
    return f'<g{p.move("opacity", lambda t: (opacity(t),)) if opacity else ""}>{out}</g>'


def blend(a, b, k):
    return (*mix(a[:3], b[:3], k), [mix(tuple(u), tuple(v), k) for u, v in zip(a[3], b[3])])


# ---------------------------------------------------------------- 0. the name, and what it does
def hero(theme):
    p = Picture(760, 440, 16, 5.02, 'Shelfworn. Five music files turn, one after another, into five CDs in their cases.', theme)
    mark = (ROOT / 'web/static/wordmark.svg').read_text(encoding='utf8')
    paths = [line.strip() for line in mark.splitlines() if '<path' in line]

    def up(t):
        return ease(t, .4, 1.1) - ease(t, 1.5, 2.2)
    p.add('<g transform="translate(62 4) scale(.625)">')
    p.add(f'<g{p.move("matrix", lambda t: (1, 0, 0, 1, 10 * up(t), -14 * up(t)))}>{paths[0].replace(PINK, p.c["pink"])}</g>')
    p.add(*(s.replace(CREAM, p.c['ink']) for s in paths[1:]), '</g>')
    for i, (kind, album) in enumerate(zip(['.flac', '.mp3', '.m4a', '.ogg', '.wav'], ['jumps', 'bus', 'lighthouse', 'garden', 'shelf'])):
        x, y, go, home = 80 + i * 150, 320, 1.6 + i * 1.15, 13.6 + i * .25  # one at a time, so that between two of them nothing is half turned

        def done(t, go=go, home=home):
            return ease(t, go, go + 1.1) - ease(t, home, home + 1.1)

        def page(t, done=done, x=x, y=y):
            return max(.002, math.cos(math.pi * min(.5, done(t)))), 0, 0, 1, x, y - 26 * math.sin(math.pi * done(t))

        def letters(t, done=done):  # gone before the sheet is narrow
            return clamp((math.cos(math.pi * min(.5, done(t))) - .84) / .13),

        def pose(t, done=done, x=x, y=y, i=i):
            s, snake, a = done(t), ease(t, 8, 9) - ease(t, 11.8, 12.8), (t - 8) * TAU / 2.4 - i * 1.1
            return (x, y - 26 * math.sin(math.pi * s) + 26 * snake * math.sin(a), 1.02, turn(12 - 8 * snake * math.cos(a), 28 + 62 * clamp(2 - 2 * s), -7 * snake * math.cos(a)))
        p.add(f'<g{p.move("opacity", lambda t, done=done: (1 if done(t) < .5 else 0,))}><g{p.move("matrix", page)}>'
              f'<path d="M-40-62H24L48-38V54a8 8 0 0 1-8 8H-40a8 8 0 0 1-8-8V-54a8 8 0 0 1 8-8z" fill="{p.c["paper"]}" stroke="{p.c["soft"]}" stroke-width="2"/>'
              f'<path d="M24-62V-38H48" fill="none" stroke="{p.c["soft"]}" stroke-width="2"/><path d="M-28-28H6M-28-12H18" stroke="{p.c["line"]}" stroke-width="5" stroke-linecap="round"/>'
              f'<g{p.move("opacity", letters)}>{text(kind, 0, 33, 31, 700, p.c["ink"], "middle")}</g></g></g>')
        p.add(box(p, album, pose, None, lambda t, done=done: 1 if done(t) >= .5 else 0))
    p.save(f'0-shelfworn-{theme}')


# ---------------------------------------------------------------- the views, as in src/views/
NAMES = {'en': ['Cascade', 'Wave', 'Shelf', 'Arc', 'Crate', 'Floor'], 'es': ['Cascada', 'Ola', 'Estante', 'Arco', 'Batea', 'Piso']}
WAVE = ([-20.5, -11.4, -6.6, -2.5, 1.6, 3.9, 7.4, 10.4, 13.2], [20.5, 13.6, 8.7, 5.2, 1.9, -4.4, -6.9, -10.2, -13.6], [-41, -42, -42.2, -42.9, -45.3, -49, -54, -58, -62],
        [-40, -39, -38, -36, -39, -44, -42, -40, -40], [-36, -36, -36, -36, -40, -42, -40, -38, -38], [-44, -28, -11, 5, 26, 46, 62, 76, 90])
ARC = ([-53, -34.6, -17.5, -.25, 16.2, 31], [-15, -9.4, -4.9, .4, 5.2, 11], [-64, -57, -47.8, -33, -32.5, -38], [-20, -24, -28, -37, -29, -24], [22, 9, -7, -30, -53, -72], [2, 2, 1, -3, 0, 2])


def along(table, first, o):
    i = o - first
    a = int(clamp(math.floor(i), 0, len(table) - 2))
    return mix(table[a], table[a + 1], i - a)


def lens(at, r, fov=42.7):
    f = 185 / math.tan(math.radians(fov / 2))
    k = f / -at[2]
    return 380 + at[0] * k, 186 - at[1] * k, k / 10, r


def focus(o):
    t = max(0, 1 - abs(o))
    return t * t * (3 - 2 * t)


def seen(view, o):
    """Where the case o places from the one in focus is in a view, as in src/views/."""
    r = random.Random(round(o) * 7 + 100)
    a, b, c = (r.random() - .5 for _ in range(3))
    if view == 0:
        return lens((-.97 + 3.27 * o + 4 * focus(o), -.32 + 3.84 * o, -158.5 - 4.18 * o), turn(21.5, -24.6, -1.2), 11.2)
    if view == 1:
        v = [along(q, -4, o) for q in WAVE]
        return lens(v[:3], turn(*v[3:], 'YXZ'))
    if view == 2:
        return lens((4.27 * o, 0, -36.9 - .04 * o * o + 3.6 * focus(o)), turn(0, 90 - .7 * o, 0))
    if view == 3:
        if not -3 <= o <= 2:  # out of the picture
            end = clamp(o, -3, 2)
            x, y, k, way = seen(3, int(end))
            return x + (o - end) * 320, y - (o - end) * 70, k, way
        v = [along(q, -3, o) for q in ARC]
        return lens(v[:3], turn(*v[3:]))
    if view == 4:
        behind, loose, lean, above = o + 5, 1 if o > -5 else 0, math.radians(-8), math.radians(21)
        y, z = -6.2 + 6.2 * math.cos(lean), -4.1 * behind + 6.2 * math.sin(lean)
        return lens((a * .9 * loose, y * math.cos(above) - z * math.sin(above) - 3.4, y * math.sin(above) + z * math.cos(above) - 32.5), turn(13, b * 3 * loose, c * 1.6 * loose))
    i = o + 5
    row, x = (0, i - 1.5) if i < 4 else (1, i - 5) if i < 7 else (2, i - 8.5)
    return lens((x * 15.6 + a * 2, (1 - row) * 13.4 + b * 1.6, -44), turn(b * 6, a * 6, c * 24))


# ---------------------------------------------------------------- 1. take one out
def close(yaw, pitch=0., back=0., x=380., y=200., k=2.35):
    """The case close up: `back`, how far it still is, as it comes."""
    return x, y, k * (1 - .21 * back), turn(pitch + .5, yaw + 6.2 - 9 * back, 0)


def out_quint(t, a, long):
    return 1 - (1 - clamp((t - a) / long)) ** 4


def take(theme, lang):
    p = Picture(760, 400, 12, 5.6, {'en': 'Cases go by in a pile. One is chosen: it comes close, alone, and is turned to see its spine.',
                                    'es': 'Las cajas pasan en una pila. Una es elegida: viene cerca, sola, y se gira para ver su lomo.'}[lang], theme, True)
    cut, home = 3.2, 8.9  # the picture goes dark for a moment between one thing and the next

    def scroll(t):
        return sum(ease(t, .4 + i * .75, 1.2 + i * .75) for i in range(3)) - 3 * ease(t, 9.7, 11.5)

    def row(t):
        return 1 - clamp((t - cut) / .16) if t < home else clamp((t - home - .16) / .1)

    def alone(t):
        return clamp((t - cut - .16) / .1) * (1 - clamp((t - home) / .16))

    def mine(t):
        hand = math.sin(clamp((t - 4.5) / 4) * TAU)
        return close(34 * hand, 9 * math.sin(clamp((t - 4.5) / 4) * math.pi), 1 - out_quint(t, cut + .16, .85))
    p.add(f'<g{p.move("opacity", lambda t: (row(t),))}>')
    for slot in range(8, -6, -1):
        p.add(box(p, ROW[(slot + 1) % 9], lambda t, slot=slot: seen(0, slot - scroll(t)), lang))
    p.add('</g>', box(p, 'lighthouse', mine, lang, alone))
    p.save(f'1-take-{lang}-{theme}')


# ---------------------------------------------------------------- 2. the open case
TRACKS = {'en': ['Harbour Rain', 'A Name on the Bow', 'Every Lamp on the Hill', 'Low Tide, Loud Radio', 'The Long Way Round', 'The Keeper’s Light'],
          'es': ['Lluvia en el puerto', 'Un nombre en la proa', 'Cada lámpara de la loma', 'Marea baja, radio alta', 'El camino largo', 'La luz del farero']}
BIG, TOP = 2.5, 22
FADED, VIVID, RING = '#C9C1B4', '#FF9A7B', '#DAD5C8'  # the ink of the list, the cover's liveliest colour, and the ring


def tracklist(p, lang, sounds, on):
    out = f'<rect width="{W}" height="{H}" rx="2.5" fill="#17141B"/>'
    for i, s in enumerate(TRACKS[lang]):
        y = 25 + i * 17

        def line(colour, i=i, s=s, y=y):
            return text(str(i + 1), 14, y, 7.4, 600, colour, 'middle') + text(s, 22, y, 9.6, 600, colour)
        out += line(FADED)
        if i == sounds:
            out += f'<g{p.move("opacity", lambda t: (on(t),))}>{line(VIVID)}</g>'
    return out + RIM


def opened(theme, lang):
    p = Picture(760, 354, 17, 8.8, {'en': 'The case opens like a book: its six tracks on the left, the disc on the right. A click on the second track lights it and the disc turns. The pointer takes the bead on the ring round the disc and moves the song along.',
                                    'es': 'La caja se abre como un libro: sus seis temas a la izquierda, el disco a la derecha. Un clic en el segundo tema lo enciende y el disco gira. El puntero toma la cuenta del anillo que rodea al disco y adelanta la canción.'}[lang], theme, True)
    click, grab, drop = 3.7, 6.2, 9.6

    def lid(t):
        return ease(t, .9, 2.4) - ease(t, 14.8, 16.2)

    def left(t):
        return mix(380 - W * BIG / 2, 380, lid(t))

    def share(t):
        return .012 * max(0, t - click) if t < grab else mix(.03, .58, ease(t, grab, drop)) + .012 * max(0, t - drop)

    def ring(t):  # it shows while the hand moves
        return clamp((t - click) * 3) * (1 - clamp((t - 12.4) * 2))

    def bead(t):
        a = share(t) * TAU
        return 380 + (CX + 57.45 * math.sin(a)) * BIG, TOP + (CY - 57.45 * math.cos(a)) * BIG

    def hand(t):
        song, rest = (238, TOP + 40 * BIG), (560, 420)
        if t < click:
            return mix(rest, song, ease(t, 2.3, 3.5))
        if t < grab:
            return mix(song, bead(grab), ease(t, 4.1, 5.8))
        return bead(t) if t < drop else mix(bead(drop), rest, ease(t, 10.2, 11.6))

    def shut(t):  # the lid's outside, from the hinge to the free edge
        c, d = max(.002, math.cos(math.pi * lid(t))), math.sin(math.pi * lid(t))
        return c * BIG, d * .16 * BIG, 0, BIG, left(t), TOP

    def wide(t):  # its inside, from the free edge to the hinge
        c, d = max(.002, -math.cos(math.pi * lid(t))), math.sin(math.pi * lid(t))
        return c * BIG, -d * .16 * BIG, 0, BIG, left(t) - c * W * BIG, TOP + d * .16 * BIG * W

    def lit(t):
        return clamp((t - click) * 5) * (1 - clamp((t - 14.4) * 4))
    p.add(f'<g{p.move("matrix", lambda t: (BIG, 0, 0, BIG, left(t), TOP))}>{tray(p)}<g transform="translate(1.5 0)">{spine("lighthouse", lang, 11.5)}</g>'
          f'{disc(p, "lighthouse", p.move("spin", lambda t: (1800 * ease(t, click, 14.6),), 12))}{RIM}'
          f'<g{p.move("opacity", lambda t: (ring(t),))}><g transform="translate({CX} {CY})"><circle r="57.45" fill="none" stroke="{RING}" stroke-opacity=".25" stroke-width=".8"/>'
          f'<circle r="57.45" fill="none" stroke="{RING}" stroke-width="1.1" pathLength="100" stroke-dasharray="100 100" transform="rotate(-90)"{p.move("dash", lambda t: (100 - 100 * share(t),), 12)}/>'
          f'<g{p.move("spin", lambda t: (360 * share(t) if t < 13.2 else 0,))}><circle cy="-57.45" r="2.4" fill="#F2EEE4"/></g></g></g></g>')
    p.add(f'<g{p.move("opacity", lambda t: (1 if lid(t) < .5 else 0,))}><g{p.move("matrix", shut)}><rect width="{W}" height="{H}" rx="2.5" fill="#fff" fill-opacity=".05"/>{plastic(p)}</g></g>')
    p.add(f'<g{p.move("opacity", lambda t: (1 if lid(t) >= .5 else 0,))}><g{p.move("matrix", wide)}>{tracklist(p, lang, 1, lit)}</g></g>')
    p.add(f'<g{p.move("matrix", lambda t: (1, 0, 0, 1, *hand(t)))}><path d="M0 0L0 25L6 19.5L10 29L15 27L11 17.5L19 17z" fill="#fff" stroke="#15111A" stroke-width="1.6" stroke-linejoin="round"/></g>')
    p.save(f'2-open-{lang}-{theme}')


# ---------------------------------------------------------------- 3. the words beside the shut case: one object, that turns as one
VERSES = {'en': ['Paint a name on the bow,', 'leave the harbour to rain.', 'Every lamp on the hill', 'counts us home again.', '', 'Take the long way round', 'to the lighthouse, slow.', 'Someone left the light on', 'so the boats would know.'],
          'es': ['Pintale un nombre a la proa,', 'dejale el puerto a la lluvia.', 'Cada lámpara de la loma', 'nos cuenta a la vuelta.', '', 'Vamos por el camino largo', 'hasta el faro, despacio.', 'Alguien dejó la luz prendida', 'para que vuelvan los barcos.']}
ROOM = {'left': -276, 'top': 91, 'width': 184, 'height': 174}  # of src/verses.js, in millimetres from the middle of the case
PIVOT, NEAR = 102.5, 1.98


def lyrics(theme, lang):
    p = Picture(760, 400, 18, 6.6, {'en': 'A closed case with the words of the song floating at its left, with nothing behind them. The line that is sung is lit. The case and the words turn together, as one thing.',
                                    'es': 'Una caja cerrada, con la letra de la canción flotando a su izquierda, sin nada detrás. El verso que se canta está encendido. La caja y la letra giran juntas, como una sola cosa.'}[lang], theme, True)
    p.near = .6
    sung = [n for n, s in enumerate(VERSES[lang]) if s]
    size = min(13.6, (ROOM['width'] - 2) / max(width(s, 1) for s in VERSES[lang] if s))  # larger than the program's, to be read on a telephone
    long = [width(s, size) if s else 0 for s in VERSES[lang]]
    tops, y = [], 0
    for s in VERSES[lang]:
        tops.append(y)
        y += size * (1.5 if s else .75)

    def reading(t):  # L shows them, and L hides them
        return ease(t, .3, 1.2) - ease(t, 16.4, 17.3)

    def way(t):
        hand = math.cos((t - 1.2) / 15.2 * 2 * TAU) if 1.2 < t < 16.4 else 1
        return turn(.5 + 5 * math.sin(clamp((t - 1.2) / 15.2) * 2 * TAU), mix(6.2, 4 + 20 * hand, reading(t)), 0)

    def seat(t, u, v=0):
        x, y, near = loose(t, u, v)  # and the two together stay in the middle of the picture
        return x + reading(t) * (380 - (loose(t, ROOM['left'])[0] + loose(t, W / 2)[0]) / 2), y, near

    def loose(t, u, v=0):
        """A point of the plane they share, in millimetres from the middle of the case, and how large things are there."""
        m, k = way(t), reading(t)
        x = u + PIVOT * k
        near = mix(2.35, NEAR, k) / (1 - (m[2][0] * x + m[2][1] * v) / 480)
        return 380 + (m[0][0] * x + m[0][1] * v) * near, 200 - (m[1][0] * x + m[1][1] * v) * near, near

    def line(t, n):
        """The plane as it is at that line, so that the lines draw together where they are far."""
        u, v, half = ROOM['left'], ROOM['top'] + up(t) - tops[n] - size * 1.08, long[n] / 2
        (x0, y0, _), (x1, y1, _), (x2, y2, _), (x3, y3, _) = seat(t, u, v), seat(t, u + 2 * half, v), seat(t, u + half, v + 4), seat(t, u + half, v - 4)
        return (x1 - x0) / half / 2, (y1 - y0) / half / 2, (x3 - x2) / 8, (y3 - y2) / 8, x0, y0

    def at(n):
        return 1.9 + n * 1.72

    def up(t):
        """What is above the room: the line that is sung goes by its middle."""
        def stop(n):
            return tops[sung[n]] + size * .75 - ROOM['height'] * .44
        return stop(0) + sum((stop(n) - stop(n - 1)) * ease(t, at(n), at(n) + .6) for n in range(1, len(sung)))

    def edge(t, n):
        far = min(tops[n] - up(t), up(t) + ROOM['height'] - tops[n] - size * 1.5) / ROOM['height']
        x = clamp((far + .02) / .22)
        return x * x * (3 - 2 * x)
    p.add(box(p, 'lighthouse', lambda t: (*seat(t, 0), way(t)), lang, None, p.move('spin', lambda t: (72 * t,), 12)))
    p.add(f'<g{p.move("opacity", lambda t: (clamp(reading(t) * 5 - 4),))}>')
    for n, s in enumerate(VERSES[lang]):
        if s:
            begins = at(sung.index(n))

            def much(t, n=n, begins=begins):
                return (edge(t, n) * mix(.4, 1, clamp((t - begins) * 3) - clamp((t - begins - 1.72) * 3)),)
            p.add(f'<g{p.move("opacity", much)}><g{p.move("matrix", lambda t, n=n: line(t, n))}>{text(s, 0, 0, size, 600, CREAM)}</g></g>')
    p.add('</g>')
    p.save(f'3-lyrics-{lang}-{theme}')


# ---------------------------------------------------------------- 4. six ways to see them
def views(theme, lang):
    each = 2.8
    p = Picture(760, 430, round(each * 6, 1), each * 3 + 1, {'en': 'The same discs go from one view to another: Cascade, Wave, Shelf, Arc, Crate and Floor.',
                                                           'es': 'Los mismos discos pasan de una vista a otra: Cascada, Ola, Estante, Arco, Batea y Piso.'}[lang], theme, True)
    p.near = .9
    for o in range(5, -6, -1):  # the farthest first
        places = [seen(v, o) for v in range(6)]

        def pose(t, places=places, late=.035 * abs(o)):
            v = int(t / each + 1e-9) % 6
            k = ease(t - int(t / each + 1e-9) * each, each - 1 + late, each - .25 + late)
            return blend(places[v], places[(v + 1) % 6], k) if k > 0 else places[v]
        p.add(box(p, ROW[(o + 4) % 9], pose, lang))
    p.add('<rect x="250" y="372" width="260" height="46" rx="23" fill="#1B181F" stroke="#fff" stroke-opacity=".14"/>')
    for i, s in enumerate(NAMES[lang]):
        def shown(t, i=i):
            t = (t - i * each + .5) % p.T
            return (clamp((t - .3) * 5) * (1 - clamp((t - each) * 5)),)
        w = width(s, 27) + 30
        p.add(f'<g{p.move("opacity", shown)}>{text(str(i + 1), 380 - w / 2, 404, 27, 600, "#9D94A0")}{text(s, 380 - w / 2 + 30, 404, 27, 600, CREAM)}</g>')
    p.save(f'4-views-{lang}-{theme}')


# ---------------------------------------------------------------- 5. where it is going
GOING = {'en': (['Today', 'Next', 'Later'], ['CDs', 'PS1 and PS2|style looks', 'Cassettes', 'Vinyl'], ['Video', 'Books', 'Comics,|manga', 'Video|games', 'Android']),
         'es': (['Hoy', 'Lo próximo', 'Después'], ['CD', 'Aspecto estilo|PS1 y PS2', 'Casetes', 'Vinilos'], ['Video', 'Libros', 'Cómics,|manga', 'Video-|juegos', 'Android'])}


def blocky():
    """A disc as a machine with few pixels would draw it."""
    out = ''
    for x in range(-6, 7):
        for y in range(-6, 7):
            r = math.hypot(x, y)
            if 1.2 <= r <= 6.4:
                c = '#CFC8D6' if r < 2.3 else ['#E0568F', '#F08A5D', '#FFE066', '#3DCCC7', '#5B8DEF', '#8A63D2'][int((math.atan2(y, x) / TAU + 1) * 6) % 6]
                out += f'<path d="M{x * 8 - 4} {y * 8 - 4}h8.2v8.2h-8.2z" fill="{c}"/>'
    return out


def going(theme, lang):
    p = Picture(760, 496, 14, 0, {'en': 'Today, CDs. Next: looks in the style of PS1 and PS2, cassettes and vinyl. Later: video, books, comics and manga, video games and Android.',
                                  'es': 'Hoy, CD. Lo próximo: aspectos al estilo de PS1 y PS2, casetes y vinilos. Después: video, libros, cómics y manga, videojuegos y Android.'}[lang], theme)
    heads, near, far = GOING[lang]
    line = f'fill="{p.c["paper"]}" stroke="{p.c["soft"]}" stroke-width="3" stroke-linejoin="round"'
    thin = f'fill="none" stroke="{p.c["soft"]}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"'
    p.defs.append('<clipPath id="sleeve"><path d="M0 0h113v113H0z"/></clipPath>')
    now = [
        f'<g transform="translate(-64 -56) scale(.9)">{front(p, "lighthouse", None)}</g>',
        blocky(),
        f'<rect x="-64" y="-41" width="128" height="82" rx="7" fill="#4B3D5C"/><path d="M-54-32H54V16H-54z" fill="{CREAM}"/><path d="M-54-22H54" stroke="{PINK}" stroke-width="7"/><rect x="-34" y="-11" width="68" height="23" rx="11.5" fill="#2A2233"/>'
        f'<g fill="none" stroke="{CREAM}" stroke-width="4" stroke-dasharray="4.2 4.2"><circle cx="-21" r="6.6"/><circle cx="21" r="6.6"/></g><path d="M-36 41l7-17H29l7 17z" fill="#6A5980"/>',
        f'<circle cx="26" r="50" fill="#37303F" stroke="#fff" stroke-opacity=".45"/><g fill="none" stroke="#fff" stroke-opacity=".2"><circle cx="26" r="43"/><circle cx="26" r="36"/><circle cx="26" r="29"/></g><g transform="translate(-78 -54) scale(.955)" clip-path="url(#sleeve)">{rink()}</g>',
    ]
    later = [
        f'<rect x="-52" y="-32" width="104" height="64" rx="5" {line}/><path d="M-36-16h26v32h-26zM10-16h26v32H10zM-10 0h20" {thin}/>',
        f'<rect x="-44" y="-44" width="22" height="88" rx="2" {line}/><rect x="-22" y="-32" width="26" height="76" rx="2" {line}/><path d="M9-38l20-5L45 40l-20 5z" {line}/><path d="M-44-28h22M-44 28h22M-22-18H4" {thin}/>',
        f'<rect x="-38" y="-46" width="76" height="92" rx="3" {line}/><path d="M-28-36H28V-10H-28zM-28 0H-4V36H-28zM6 0H28V36H6z" {thin}/>',
        f'<path d="M-44-40H44V24H34V42H-34V24H-44z" {line}/><path d="M-28-28H28V8H-28zM-18 30v12M-6 30v12M6 30v12M18 30v12" {thin}/>',
        f'<rect x="-27" y="-48" width="54" height="96" rx="8" {line}/><path d="M-17-30H17V2H-17zM-6 38H6" {thin}/><circle cy="-14" r="9" {thin}/>',
    ]
    for x, y, s in ((10, 28, heads[0]), (200, 28, heads[1]), (10, 300, heads[2])):
        p.add(text(s, x, y, 27, 700, p.c['pink']))
    p.add(f'<path d="M180 12V232M0 264H760" stroke="{p.c["line"]}" stroke-width="2"/>')
    places = [(x, 112, a, s, p.c['ink']) for x, a, s in zip((82, 285, 475, 660), now, near)] + [(76 + i * 152, 366, a, s, p.c['soft']) for i, (a, s) in enumerate(zip(later, far))]
    for n, (x, y, a, label, colour) in enumerate(places):  # somebody lifts each in turn
        p.add(f'<g{p.move("matrix", lambda t, x=x, y=y, n=n: (1, 0, 0, 1, x, y - 14 * math.sin(math.pi * clamp((t - .6 - n * 1.4) / 1.5)) ** 2))}>{a}</g>')
        p.add(*(text(s, x, y + 92 + i * 28, 25, 600, colour, 'middle') for i, s in enumerate(label.split('|'))))
    p.save(f'5-going-{lang}-{theme}')


# ---------------------------------------------------------------- 6. back on the shelf
def back(theme, lang):
    p = Picture(760, 250, 10, 2.6, {'en': 'A shelf of spines. The case that plays stands a little out of the row, and goes back to its place when the music stops.',
                                    'es': 'Un estante de lomos. La caja que suena sobresale un poco de la fila, y vuelve a su lugar cuando la música para.'}[lang], theme, True)
    for o in range(10, -11, -1):
        def pose(t, o=o):
            out = ease(t, 8, 9.6) if t > 6 else 1 - ease(t, 3.6, 5.4)
            x, y, k, way = seen(2, o)
            return x, y - 53 - (out * 34 if o == 0 else 0), k, way
        p.add(box(p, ROW[(o + 4) % 9], pose, lang))
    p.save(f'6-back-{lang}-{theme}')


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    asked = sys.argv[1:]
    for colours in THEMES:
        if not asked or 'hero' in asked:
            hero(colours)
        for tongue in ('en', 'es'):
            for draw in (take, opened, lyrics, views, going, back):
                if not asked or draw.__name__ in asked:
                    draw(colours, tongue)
