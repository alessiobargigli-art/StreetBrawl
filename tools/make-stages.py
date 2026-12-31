#!/usr/bin/env python3
"""Generates the stage 2-6 backdrops. Ground starts at FLOOR; fighters' feet stay between 512 and 668."""
import random
from pathlib import Path

W, H, FLOOR = 2400, 720, 492
OUT = Path(__file__).resolve().parent.parent / 'public/assets/stages'

def rect(x, y, w, h, fill, extra=''):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{fill}" {extra}/>'

def path(d, fill='none', extra=''):
    return f'<path d="{d}" fill="{fill}" {extra}/>'

def text(x, y, value, size, fill, extra=''):
    return f'<text x="{x}" y="{y}" font-family="Arial,sans-serif" font-weight="900" font-size="{size}" text-anchor="middle" fill="{fill}" {extra}>{value}</text>'

def glow(x, y, r, color, opacity=.55):
    return f'<circle cx="{x}" cy="{y}" r="{r}" fill="url(#g{color[1:]})" opacity="{opacity}"/>'

def gradient(name, stops):
    inner = ''.join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    return f'<linearGradient id="{name}" x2="0" y2="1">{inner}</linearGradient>'

def radial(color):
    return f'<radialGradient id="g{color[1:]}"><stop stop-color="{color}"/><stop offset="1" stop-color="{color}" stop-opacity="0"/></radialGradient>'

def neon(x, y, value, size, color):
    return (text(x, y, value, size, color, 'opacity=".35" stroke="%s" stroke-width="10"' % color)
            + text(x, y, value, size, '#fff', 'stroke="%s" stroke-width="2"' % color))

def floor(top, bottom, seam, kerb, rng, puddle=None):
    """Ground with perspective seams, a clear back edge and a foreground lip."""
    out = [rect(0, FLOOR, W, H - FLOOR, 'url(#floor)')]
    y, gap = FLOOR + 18, 16
    while y < 690:
        out.append(path(f'M0 {y}H{W}', extra=f'stroke="{seam}" stroke-width="2" opacity=".55"'))
        y += gap
        gap = int(gap * 1.45) + 2
    for x in range(0, W, 120):
        out.append(path(f'M{x + 40} {FLOOR + 14}L{x} 690', extra=f'stroke="{seam}" stroke-width="2" opacity=".35"'))
    for _ in range(220):
        out.append(rect(rng.randrange(0, W - 8), rng.randrange(FLOOR + 16, 686), rng.randrange(2, 7), 2, rng.choice([top, seam]), 'opacity=".6"'))
    if puddle:
        for _ in range(9):
            x, y = rng.randrange(120, W - 120), rng.randrange(540, 660)
            out.append(f'<ellipse cx="{x}" cy="{y}" rx="{rng.randrange(40, 100)}" ry="{rng.randrange(7, 14)}" fill="{puddle}" opacity=".2"/>')
    out.append(rect(0, FLOOR, W, 14, kerb))
    out.append(rect(0, FLOOR + 14, W, 6, '#000', 'opacity=".45"'))
    out.append(rect(0, 692, W, 28, '#000', 'opacity=".55"'))
    out.append(rect(0, 692, W, 4, kerb, 'opacity=".7"'))
    return ''.join(out)

def skyline(rng, color, window, base=360):
    out, x = [], 0
    while x < W:
        w, h = rng.randrange(80, 170), rng.randrange(120, 270)
        w = min(w, W - x)
        out.append(rect(x, base - h, w, h, color))
        for wx in range(x + 12, x + w - 12, 24):
            for wy in range(base - h + 14, base - 20, 28):
                if rng.random() < .22:
                    out.append(rect(wx, wy, 8, 11, window, 'opacity=".7"'))
        x += w + 4
    return ''.join(out)

def document(sky, ground, colors, body):
    defs = gradient('sky', sky) + gradient('floor', ground) + ''.join(radial(c) for c in colors)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">'
            f'<defs>{defs}</defs>{rect(0, 0, W, H, "url(#sky)")}{body}</svg>\n')

def market(rng):
    b = [skyline(rng, '#1d1530', '#ffc978', 300), rect(0, 280, W, FLOOR - 280, '#241a2c')]
    awnings = ['#c9344f', '#e0862c', '#2b8f8a', '#8c49b5']
    names = ['RAMEN', 'DUMPLING', 'ARCADE PARTS', 'SPICES', 'BLACK CIRCUIT', 'TEA HOUSE', 'PHONES', 'NOODLE BAR']
    for i in range(8):
        x, color = 20 + i * 298, awnings[i % 4]
        b.append(rect(x, 300, 260, 192, '#120c1a'))
        b.append(rect(x + 14, 392, 232, 62, '#4a3228'))
        b.append(rect(x + 14, 392, 232, 8, '#7a5340'))
        for gx in range(x + 30, x + 230, 26):
            b.append(f'<circle cx="{gx}" cy="{384 - rng.randrange(0, 5)}" r="{rng.randrange(7, 12)}" fill="{rng.choice(["#e8a13a", "#d4533f", "#86b94a", "#e9d8b8"])}"/>')
        b.append(path(f'M{x - 10} 330L{x + 20} 280H{x + 240}L{x + 270} 330Z', color))
        for s in range(x + 20, x + 240, 44):
            b.append(path(f'M{s} 280H{s + 22}L{s + 24} 330H{s - 4}Z', '#fff', 'opacity=".22"'))
        for s in range(x - 10, x + 260, 28):
            b.append(f'<circle cx="{s + 14}" cy="330" r="14" fill="{color}"/>')
        b.append(rect(x + 30, 236, 200, 34, '#0d0913', f'stroke="{color}" stroke-width="3" rx="6"'))
        b.append(neon(x + 130, 261, names[i], 22, color))
        for px in (x + 4, x + 250):
            b.append(rect(px, 330, 8, 162, '#2a1d1a'))
    for x0 in range(0, W, 600):
        b.append(path(f'M{x0} 150Q{x0 + 300} 232 {x0 + 600} 150', extra='stroke="#0b0811" stroke-width="3"'))
        for k in range(1, 8):
            t = k / 8
            x, y = x0 + 600 * t, 150 + 164 * t * (1 - t) + 14
            color = '#ff5a4d' if k % 2 else '#ffb338'
            b.append(glow(int(x), int(y), 44, color, .5))
            b.append(f'<ellipse cx="{x:.0f}" cy="{y:.0f}" rx="12" ry="15" fill="{color}"/>')
    b.append(floor('#6b4a58', '#160d14', '#160f18', '#8a6a70', rng, '#ff7a9c'))
    return document([(0, '#0c0a22'), (.6, '#3b1c46'), (1, '#1b1020')], [(0, '#4a3240'), (1, '#1f141c')], ['#ff5a4d', '#ffb338'], ''.join(b))

def train(rng):
    b = [rect(0, 0, W, FLOOR, '#1a2530')]
    for x in range(0, W, 48):
        for y in range(70, 250, 24):
            b.append(rect(x + (24 if (y // 24) % 2 else 0), y, 44, 20, rng.choice(['#8fa6ac', '#86a0a8', '#9ab0b4']), 'opacity=".55"'))
    b.append(rect(0, 100, W, 34, '#c2333f'))
    for x in range(300, W, 600):
        b.append(rect(x - 130, 92, 260, 50, '#eef2f3', 'rx="8"'))
        b.append(text(x, 126, 'LINEA 7 · MOLO', 26, '#14202a'))
    b.append(rect(0, 250, W, 215, '#0a1016'))
    for i in range(4):
        x = i * 600 + 20
        b.append(rect(x, 262, 560, 190, '#aab9c4', 'rx="22"'))
        b.append(rect(x, 262, 560, 26, '#7f909e', 'rx="12"'))
        b.append(rect(x, 396, 560, 22, '#d8c13c'))
        for wx in (x + 24, x + 154, x + 404):
            b.append(rect(wx, 296, 108, 82, '#132330', 'rx="10" stroke="#5b6b78" stroke-width="5"'))
            b.append(path(f'M{wx + 14} 372L{wx + 62} 302', extra='stroke="#cfe9ff" stroke-width="9" opacity=".18"'))
        b.append(rect(x + 278, 294, 108, 154, '#6c7d8b', 'rx="8"'))
        b.append(path(f'M{x + 332} 296V446', extra='stroke="#26333d" stroke-width="5"'))
        b.append(path(f'M{x + 40} 440q40-44 90-6t100-20', extra=f'stroke="{rng.choice(["#ff4fa0", "#56f0c4", "#ffd23c"])}" stroke-width="8" opacity=".8"'))
    b.append(neon(900, 410, 'BLACK CIRCUIT FREIGHT', 30, '#ff4a62'))
    b.append(rect(0, 0, W, 70, '#0d141b'))
    for x in range(120, W, 300):
        b.append(rect(x, 52, 130, 12, '#e8fbff'))
        b.append(glow(x + 65, 66, 150, '#bfefff', .35))
    for x in range(600, W, 600):
        b.append(rect(x - 14, 64, 28, FLOOR - 64, '#31404b'))
        for y in range(90, FLOOR, 56):
            b.append(f'<circle cx="{x}" cy="{y}" r="4" fill="#6d818e"/>')
    b.append(floor('#8b98a0', '#1b242c', '#121a20', '#e2c53a', rng, '#bfefff'))
    for x in range(0, W, 40):
        b.append(rect(x, FLOOR + 3, 20, 8, '#2a2a20'))
    return document([(0, '#0b1118'), (1, '#141d26')], [(0, '#46545f'), (1, '#222c35')], ['#bfefff'], ''.join(b))

def container(x, y, w, h, color, label, rng):
    out = [rect(x, y, w, h, color, 'stroke="#111" stroke-width="4"')]
    for s in range(x + 16, x + w - 8, 22):
        out.append(rect(s, y + 8, 8, h - 16, '#000', 'opacity=".22"'))
    out.append(rect(x, y, w, 8, '#fff', 'opacity=".18"'))
    if label:
        out.append(rect(x + w // 2 - 70, y + h // 2 - 22, 140, 36, '#10141a', 'opacity=".85"'))
        out.append(text(x + w // 2, y + h // 2 + 4, label, 20, '#f4e7c3'))
    return ''.join(out)

def depot(rng):
    b = [rect(0, 0, W, FLOOR, '#201d1c')]
    for x in range(0, W, 40):
        b.append(rect(x, 0, 18, FLOOR, '#2a2624'))
    for x in range(140, W, 480):
        b.append(rect(x, 70, 200, 110, '#3a5266', 'stroke="#111" stroke-width="8"'))
        b.append(path(f'M{x + 66} 70V180M{x + 132} 70V180M{x} 125H{x + 200}', extra='stroke="#111" stroke-width="5"'))
        b.append(path(f'M{x} 180L{x - 90} {FLOOR}H{x + 150}L{x + 200} 180Z', '#9ac7e8', 'opacity=".07"'))
    b.append(rect(0, 24, W, 22, '#8a6a2a'))
    for x in range(0, W, 60):
        b.append(path(f'M{x} 46L{x + 30} 24L{x + 60} 46', extra='stroke="#8a6a2a" stroke-width="5"'))
    for x in range(360, W, 800):
        b.append(path(f'M{x} 46V210', extra='stroke="#777" stroke-width="4"'))
        b.append(path(f'M{x - 14} 210h28v14q0 26-22 22', extra='stroke="#c9a13c" stroke-width="7"'))
    colors = ['#8d3f35', '#3d6173', '#7b6a34', '#4d5a45']
    labels = ['NEON CORNER', '', 'CONTAINER 08', '', 'MOLO 7', '']
    for i in range(8):
        x = i * 300 + 16
        b.append(container(x, 370, 260, 122, colors[i % 4], labels[i % 6], rng))
        if i % 3 != 1:
            b.append(container(x + 30, 262, 200, 106, colors[(i + 2) % 4], '', rng))
    b.append(neon(1200, 215, 'BLACK CIRCUIT DEPOT', 46, '#ff3b47'))
    for x in range(250, W, 500):
        b.append(path(f'M{x} 0V92', extra='stroke="#555" stroke-width="4"'))
        b.append(path(f'M{x - 30} 114L{x - 12} 90H{x + 12}L{x + 30} 114Z', '#4a4a4a'))
        b.append(glow(x, 130, 130, '#ffd27a', .45))
    b.append(floor('#76726c', '#1d1c1a', '#141312', '#c9a13c', rng))
    for x in range(0, W, 48):
        b.append(path(f'M{x} {FLOOR + 14}L{x + 14} {FLOOR}h14L{x + 14} {FLOOR + 14}Z', '#141312'))
    return document([(0, '#141211'), (1, '#201d1c')], [(0, '#4b4844'), (1, '#262422')], ['#ffd27a'], ''.join(b))

def harbor(rng):
    b = [f'<circle cx="1800" cy="120" r="52" fill="#f3f0d8"/>', glow(1800, 120, 190, '#cfe4ff', .4)]
    for _ in range(140):
        b.append(rect(rng.randrange(0, W - 3), rng.randrange(0, 250), 2, 2, '#fff', f'opacity="{rng.random() * .7:.2f}"'))
    b.append(skyline(rng, '#0d1e2c', '#ffd98a', 335))
    b.append(rect(0, 335, W, FLOOR - 335, '#10364a'))
    for _ in range(160):
        b.append(rect(rng.randrange(0, W - 50), rng.randrange(342, 470), rng.randrange(14, 50), 2, '#7fc4d8', 'opacity=".35"'))
    for x in (180, 1180):
        b.append(path(f'M{x} {FLOOR}V100H{x + 380}M{x + 60} {FLOOR}V100M{x} 190L{x + 60} 100M{x} 300H{x + 60}', extra='stroke="#e0ac2f" stroke-width="12"'))
        b.append(path(f'M{x} 100L{x + 60} 50L{x + 380} 100', extra='stroke="#e0ac2f" stroke-width="6"'))
        b.append(path(f'M{x + 300} 108V220', extra='stroke="#222" stroke-width="4"'))
        b.append(container(x + 240, 220, 130, 66, '#9a463a', '', rng))
    colors = ['#9a463a', '#2f6a7d', '#8b7430']
    for i, x in enumerate((520, 830, 1620, 1930)):
        b.append(container(x, 376, 290, 116, colors[i % 3], ['BLACK CIRCUIT', 'CONTAINER 08', '', 'PIER 7'][i], rng))
    for x in range(100, W, 400):
        b.append(rect(x, 436, 26, 56, '#20262b'))
        b.append(rect(x - 6, 430, 38, 12, '#4c565e'))
        b.append(path(f'M{x + 13} 448q200 40 400 0', extra='stroke="#8c7a55" stroke-width="5"'))
    b.append(floor('#7d6a55', '#1a1512', '#1c1410', '#6b5b45', rng, '#8fd0ee'))
    return document([(0, '#050d1c'), (.45, '#133252'), (1, '#0b2433')], [(0, '#4d3e30'), (1, '#2a2119')], ['#cfe4ff'], ''.join(b))

def cargo(rng):
    b = [skyline(rng, '#0f1b27', '#ffc36b', 330)]
    b.append(rect(0, 330, W, 80, '#0c2b3e'))
    b.append(rect(0, 380, W, FLOOR - 380, '#2c3a45'))
    b.append(path(f'M0 380H{W}M0 344H{W}', extra='stroke="#b9c4cc" stroke-width="7"'))
    for x in range(0, W, 80):
        b.append(rect(x, 340, 7, 60, '#8b98a2'))
    for x in (240, 1440):
        b.append(rect(x, 110, 520, 382, '#d5d9d6'))
        b.append(rect(x, 110, 520, 18, '#a23a34'))
        for wx in range(x + 34, x + 480, 96):
            b.append(f'<circle cx="{wx + 30}" cy="190" r="26" fill="#ffd98a" stroke="#4a545c" stroke-width="8"/>')
            b.append(glow(wx + 30, 190, 60, '#ffd98a', .5))
        b.append(rect(x + 196, 300, 128, 192, '#3a444d', 'rx="10"'))
        b.append(f'<circle cx="{x + 300}" cy="396" r="12" fill="none" stroke="#c9d2d8" stroke-width="5"/>')
        b.append(rect(x + 40, 255, 440, 32, '#1b2630'))
        b.append(text(x + 260, 279, 'M/V LAST SHIPMENT', 22, '#f4f1e4'))
    b.append(container(900, 372, 280, 120, '#8d3f35', 'CONTAINER 08', rng))
    b.append(container(2090, 372, 280, 120, '#2f6a7d', 'ARCADE', rng))
    b.append(container(940, 268, 220, 104, '#7b6a34', '', rng))
    b.append(neon(1040, 220, 'NEON CORNER', 40, '#46e6ff'))
    for x in range(120, W, 600):
        b.append(f'<circle cx="{x + 30}" cy="456" r="34" fill="none" stroke="#e8583f" stroke-width="16"/>')
        b.append(path(f'M{x + 30} 422v68M{x - 4} 456h68', extra='stroke="#f2efe6" stroke-width="4" opacity=".7"'))
    b.append(floor('#8ca0ab', '#172128', '#101a20', '#c9d2d8', rng, '#46e6ff'))
    for x in range(30, W, 90):
        b.append(f'<circle cx="{x}" cy="{FLOOR + 7}" r="3" fill="#4a545c"/>')
    return document([(0, '#07101b'), (.5, '#1a2c44'), (1, '#0c2b3e')], [(0, '#41535e'), (1, '#202c34')], ['#ffd98a'], ''.join(b))

for name, build in [('coop-stage2-market', market), ('coop-stage3-train', train), ('coop-stage4-depot', depot),
                    ('coop-stage5-harbor', harbor), ('coop-stage6-cargo', cargo)]:
    (OUT / f'{name}.svg').write_text(build(random.Random(name)))
    print(name)
