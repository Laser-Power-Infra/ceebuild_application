"""Straight members (channels, fish plates) for Lanarsy PO 112 – holes / slots from the SBPDCL approved drawings
(Puja 20-12-2026 'complete set')."""
import sys
from reportlab.lib.pagesizes import A3, landscape
from reportlab.pdfgen import canvas
from reportlab.lib.units import mm
sys.path.insert(0, '/home/claude/vca')
from clamp import txt, dim, vdim, table  # noqa: E402


def sheet(c, p):
    W, H = landscape(A3)
    L = p['L']
    c.setLineWidth(1); c.rect(8 * mm, 8 * mm, W - 16 * mm, H - 16 * mm)
    txt(c, 12 * mm, H - 16 * mm, 'CEEBUILD COMPANY PRIVATE LIMITED', 13, True)
    txt(c, 12 * mm, H - 21 * mm, 'Clipcon Complex, NH-6, Dhulagore, Sankrail, Howrah 711302 · Lanarsy PO 112 dt 13-11-2026 · CEE-000532', 7.5)
    txt(c, W - 12 * mm, H - 16 * mm, f"PART DRAWING  {p['mark']}", 13, True, 'r')
    txt(c, W - 12 * mm, H - 21 * mm, f"{p['desc']} · {p['section']} · cut length {L} mm", 8, a='r')
    sc = min(0.5, 230 / L) * mm
    x0 = 22 * mm
    X = lambda q: x0 + q * sc
    y = H - 60 * mm
    feats = []
    for face, depth in p['faces']:
        hs = [h for h in p['holes'] if h[0] == face]
        txt(c, x0, y + depth * sc + 10 * mm, f"{face.upper()} – {len(hs)} nos", 9, True)
        c.setLineWidth(0.9); c.rect(X(0), y, L * sc, depth * sc)
        for _, pos, kind, d, g in hs:
            cy = y + (g if g is not None else depth / 2) * sc
            if kind == 'slot':
                c.roundRect(X(pos) - d[1] / 2 * sc, cy - d[0] / 2 * sc, d[1] * sc, d[0] * sc, d[0] / 2 * sc)
            else:
                c.circle(X(pos), cy, max(d / 2 * sc, 0.8))
            feats.append((pos, f"Ø{d[0]}x{d[1]} slot" if kind == 'slot' else f'Ø{d} hole', face, g if g is not None else depth / 2))
        pts = sorted({0, L, *[h[1] for h in hs]})
        for a, b in zip(pts, pts[1:]):
            dim(c, X(a), X(b), y - 6 * mm, f'{b - a:g}', 6.5)
        vdim(c, X(L) + 6 * mm, y, y + depth * sc, f'{depth:g}')
        txt(c, X(0) - 2 * mm, y + depth / 2 * sc - 1, 'A', 9, True, 'r'); txt(c, X(L) + 2 * mm, y + depth / 2 * sc - 1, 'B', 9, True)
        y -= depth * sc + 34 * mm
    dim(c, X(0), X(L), y + 18 * mm, f'{L} (cut length, ±2)')
    txt(c, x0, y + 8 * mm, p.get('note', ''), 7.5)
    xr = W * 0.62
    yy = H - 30 * mm
    yy = table(c, xr, yy, [('Item', 40 * mm), ('Value', 100 * mm)], [
        ('Approved drawing', p['appr']), ('Mark', p['mark']), ('Description', p['desc']), ('Section / cut length', f"{p['section']} · {L} mm (±2)"),
        ('Qty (PO)', f"{p['qty']} nos"), ('Material / finish', 'IS 2062 E250 · HDG IS 2629 / 4759'), ('Mates with', p.get('mate', '–')),
        ('Rev / status', 'R1 – holes from the approved drawing, validated by Puja'), ('Part drawing no.', p['drg']),
    ])
    yy -= 6 * mm
    rows = [(f, f'{pos:g}', face, f'{g:g}') for pos, f, face, g in sorted(feats)]
    yy = table(c, xr, yy, [('Feature', 34 * mm), ('From A', 22 * mm), ('Face', 30 * mm), ('From edge / back', 54 * mm)], rows[:24], 6.8)
    yy -= 6 * mm
    yy = table(c, xr, yy, [('#', 8 * mm), ('Stage', 40 * mm), ('Check', 92 * mm)], [
        ('1', 'Cutting', f'{L} ±2, square cut'), ('2', 'Punching / drilling', 'all holes / slots per the table, jig, first piece checked'),
        ('3', 'Marking', 'stamp drawing no. + mark'), ('4', 'Stage inspection', 'hole positions ±1 vs approved'), ('5', 'Galvanising', 'HDG, coating mass'),
    ])
    if p.get('flag'):
        c.setFillColorRGB(0.75, 0.1, 0.1); txt(c, xr, yy - 8 * mm, p['flag'], 7.5, True); c.setFillGray(0)
    txt(c, 12 * mm, 11 * mm, f"{p['drg']} · R1 · 20-12-2026 · Validated: Puja Agarwal (Admin) – holes from the SBPDCL approved drawing", 6.5)


def r01_holes():
    h = [('web', x, 'slot', (18, 36), None) for x in (245, 455, 1745, 1955)]
    return h + [('flange', x, 'hole', 18, 25) for x in (30, 1100, 2170)]


def h902_holes():
    h = []
    for x in (210, 460, 1740, 1990):
        h.append(('web', x, 'hole', 18, None))
    for x in (280, 390, 1810, 1920):
        h.append(('web', x, 'slot', (18, 36), None))
    return h + [('flange', x, 'hole', 18, 25) for x in (30, 1100, 2170)]


TYPES = {
    'R01': dict(L=2200, section='ISMC 100x50', faces=[('web', 100), ('flange', 50)], holes=r01_holes(), desc='TOP CHANNEL',
                mate='pole clamps (web slots) · pin insulators (flange Ø18 at 30 / 1100 / 2170)', note='Approved item 10 (HT-010): web slots Ø18x36 at 245 / 455 / 1745 / 1955; flange Ø18 at 30, 1070 c/c.'),
    '902': dict(L=2200, section='ISMC 100x50', faces=[('web', 100), ('flange', 50)], holes=h902_holes(), desc='TOP CHANNEL',
                mate='back clamps (web) · pin insulators (flange)', note='Approved item 09 (HT-025..029): web Ø18 at 210 / 460, slots Ø18x36 at 280 / 390 (each end); flange Ø18 at 30, 1070 c/c.'),
    'R12': dict(L=264, section='FL 50x8', faces=[('face', 50)], holes=[('face', 27, 'slot', (18, 36), None), ('face', 132, 'hole', 22, None), ('face', 237, 'slot', (18, 36), None)],
                desc='FISH PLATE', mate='belting angles', note='Approved item 16 (HT-010): slots Ø18x36 at 27 from each end, Ø22 at centre (105 / 105).'),
    '928': dict(L=300, section='FL 50x8 (approved 60x8)', faces=[('face', 60)], holes=[('face', 31.5, 'slot', (18, 36), None), ('face', 150, 'hole', 22, None), ('face', 268.5, 'slot', (18, 36), None)],
                desc='FISH PLATE-A', mate='belting angles', note='Approved item 15 (HT-029): 297 long, slots at 30 + 118.5 + 118.5 + 30, Ø22 centre (positions on the BOM 300).',
                flag='BOM 50x8 / 300 vs approved 60x8 / 297 – confirm the flat size before cutting'),
}


if __name__ == '__main__':
    out, lst = sys.argv[1], sys.argv[2]
    for line in open(lst):
        if not line.strip():
            continue
        mark, kind, qty = line.split('|')
        p = dict(TYPES[kind]); p.update(mark=mark, qty=qty.strip(), appr=mark.split('/')[0], drg=f'CB/CEE-000532/PD/P-{mark}')
        fn = f"{out}/STR_{mark.replace('EPC-PD-2023-', '').replace('/', '_')}_R1.pdf"
        c = canvas.Canvas(fn, pagesize=landscape(A3)); sheet(c, p); c.showPage(); c.save(); print(fn)
