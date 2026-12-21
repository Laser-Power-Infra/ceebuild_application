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


def ang(L, slots, holes18, holes10=(), g=None):
    return [('leg', x, 'slot', (18, 36), g) for x in slots] + [('leg', x, 'hole', 18, g) for x in holes18] + [('leg', x, 'hole', 10, g) for x in holes10]


TYPES = {
    '838': dict(L=1300, section='ISMC 100x50', faces=[('web', 100), ('flange', 50)], holes=[('web', 529.5, 'slot', (18, 36), None), ('web', 770.5, 'slot', (18, 36), None), ('flange', 75, 'hole', 22, 20), ('flange', 150, 'hole', 18, 20), ('flange', 1150, 'hole', 18, 20), ('flange', 1225, 'hole', 22, 20)],
                desc='CUTPOINT CHANNEL 8M PSC POLE', mate='back clamp 839 (241 c/c)', note='PSC-001 item 1: web slots Ø18x36 241 c/c about the centre; flange 75 | 75 | 500 | 500 | 75 | 75 (Ø22 at 75 / 1225, Ø18 at 150 / 1150).'),
    '937': dict(L=1300, section='ISMC 100x50', faces=[('web', 100), ('flange', 50)], holes=[('web', 509, 'slot', (18, 36), None), ('web', 791, 'slot', (18, 36), None), ('flange', 75, 'hole', 22, 20), ('flange', 150, 'hole', 18, 20), ('flange', 1150, 'hole', 18, 20), ('flange', 1225, 'hole', 22, 20)],
                desc='CUTPOINT CHANNEL 9M PSC POLE', mate='back clamp 938 (282 c/c)', note='PSC-001 item 2: web slots Ø18x36 282 c/c about the centre; flange 75 | 75 | 500 | 500 | 75 | 75 (Ø22 at 75 / 1225, Ø18 at 150 / 1150).'),
    '930': dict(L=338, section='FL 65x6', faces=[('face', 65)], holes=[('face', 50, 'slot', (18, 36), None), ('face', 288, 'slot', (18, 36), None)], desc='FLAT FOR V CROSS ARM TIE', mate='V-cross arm', note='HT-022C item 19: 65x6 x 338, Ø18x36 slots 238 c/c, 50 from each end.'),
    'EH': dict(L=236, section='16 Dia round', faces=[('bar', 16)], holes=[], desc='EYE HOOK / BOLT Ø16', mate='guarding cross arm', note='HT-023 item 6: Ø16 round, eye Ø40 (inside), 35 + 89 + 75 threaded M16 with nut + flat washer; blank 236 as BOM.'),
    '903': dict(L=1300, section='ISMC 100x50', faces=[('web', 100), ('flange', 50)], holes=[('web', 559.5, 'slot', (18, 36), None), ('web', 740.5, 'slot', (18, 36), None)] + [('flange', 40, 'hole', 18, 20), ('flange', 100, 'hole', 22, 20), ('flange', 650, 'hole', 18, 20), ('flange', 710, 'hole', 22, 20), ('flange', 1200, 'hole', 18, 20), ('flange', 1260, 'hole', 22, 20)],
                desc='TAPPING CROSS ARM', mate='back clamp 918A (181 c/c) · pin insulators Ø22', note='Approved item 04 (HT-024): web slots 559.5 | 181 | 559.5; flange 40 | 60 | 550 | 60 | 490 | 60 | 40 (Ø18 + Ø22 pairs).'),
    'R02': dict(L=1300, section='ISMC 100x50', faces=[('web', 100), ('flange', 50)], holes=[('web', 532.5, 'slot', (18, 36), None), ('web', 767.5, 'slot', (18, 36), None)] + [('flange', 40, 'hole', 18, 20), ('flange', 100, 'hole', 22, 20), ('flange', 710, 'hole', 22, 20), ('flange', 1200, 'hole', 18, 20), ('flange', 1260, 'hole', 22, 20)],
                desc='HORIZONTAL CROSS ARM FOR TAPPING', mate='back clamp R19 (235 c/c) · pin insulators Ø22', note='Approved HT-009: flange holes 40 / 100 / 710 / 1200 / 1260 (650 = centre line, no hole – Puja 21-12-2026); web slots Ø18x36 235 c/c about the centre 650.'),
    'R05': dict(L=2210, section='ISMC 75x40', faces=[('web', 75), ('flange', 40)], holes=[('web', 30, 'hole', 18, None), ('web', 80, 'hole', 18, None), ('web', 984, 'slot', (18, 36), None), ('web', 1227, 'slot', (18, 36), None), ('web', 2130, 'hole', 18, None), ('web', 2180, 'hole', 18, None)],
                desc='GUARDING CROSS ARM', mate='back clamp R18 (243 c/c) · eye bolts Ø16', note='Approved item 4 (HT-008): Ø18 at 30 + 50 from each end; slots Ø18x36 2 nos 984 | 243 | 984 (web only).'),
    '906': dict(L=2210, section='ISMC 75x40', faces=[('web', 75), ('flange', 40)], holes=[('web', 30, 'hole', 18, None), ('web', 80, 'hole', 18, None), ('web', 966, 'slot', (18, 36), None), ('web', 1105, 'slot', (18, 36), None), ('web', 1244, 'slot', (18, 36), None), ('web', 2130, 'hole', 18, None), ('web', 2180, 'hole', 18, None)],
                desc='GUARDING CROSS ARM', mate='back clamp 919 (278 c/c) · eye hooks', note='Approved item 4 (HT-023): Ø18 at 30 + 50 from each end; slots Ø18x36 3 nos at 966 | 139 | 139 | 966 (278 c/c clamp).'),
    'R03P': dict(L=385, section='ISMC 75x40', faces=[('web', 75)], holes=[('web', 25, 'hole', 18, None), ('web', 125, 'hole', 18, None)], desc='POLE TOP BRACKET',
                 mate='pole (Ø18) · welded channel 75x40 x 75 at the top (R03-75)', note='Approved item 4 (HT-007): Ø18 at 25 and 125 from the bottom; 75 long channel piece welded at the top (260 above the holes), Ø22 pin hole.'),
    'R03W': dict(L=75, section='ISMC 75x40', faces=[('flange', 40)], holes=[('flange', 37.5, 'hole', 22, 20)], desc='WELDED CHANNEL PIECE (POLE TOP BRACKET)',
                 mate='pole top bracket R03 (welded) · pin insulator Ø22', note='Approved item 4: 75 long 75x40 piece welded flush at the top of the bracket, flanges up / down 75 apart; Ø22 through BOTH flanges at the centre (37.5 along, 20 from the web) for the pin insulator.'),
    'R04W': dict(L=50, section='FL 50x6', faces=[('face', 50)], holes=[('face', 25, 'hole', 22, None)], desc='WELDED PLATE 50x50x6 (V-CROSS ARM)',
                 mate='V-cross arm ends (top + bottom), Ø22', note='Approved item 5: 50x50x6 plate, Ø22 at centre, welded top + bottom at both ends of the V-cross arm (4 per arm).'),
    'EB': dict(L=355, section='16 Dia round', faces=[('bar', 16)], holes=[], desc='EYE BOLT Ø16', mate='guarding cross arm (eye-bolt holes)',
               note='Approved item 6: Ø16 round, eye Ø40 (inside), 35 + 89 straight + 75 threaded M16 with nut + flat washer; blank 355 as BOM.'),
    'R11': dict(L=1832, section='L 75x75x6 (approved 65x65x6)', faces=[('leg', 75)], holes=ang(1832, (50, 285, 1547, 1782), (362, 1470), g=40), desc='BELTING ANGLE-B',
                mate='clamps R17 (242 c/c)', note='Approved HT-014 item 11 (65x65x6): slots 50 / 285 each end, Ø18 at 362 / 1470. Section 75x75x6 as per the Lanarsy BOM; gauge 40.'),
    'R09': dict(L=1832, section='L 75x75x6 (approved 65x65x6)', faces=[('leg', 75)], holes=ang(1832, (50, 285, 1547, 1782), (362, 1470), g=40), desc='BELTING ANGLE',
                mate='clamps R19 (235 c/c)', note='Approved item 11 (65x65x6): slots 50 / 285 each end, Ø18 at 362. Section 75x75x6 as per the Lanarsy BOM (Puja 20-12-2026); gauge 40.'),
    'R10': dict(L=1832, section='L 75x75x6 (approved 65x65x6)', faces=[('leg', 75)], holes=ang(1832, (50, 285, 1547, 1782), (362, 1470), (586, 806, 951, 1226), g=40), desc='BELTING ANGLE-A',
                mate='clamps R19 · danger board (Ø10)', note='Approved item 11A: as R09 + Ø10 at 586 / 806 / 951 / 1226. Section 75x75x6 as per the Lanarsy BOM.'),
    '909': dict(L=1940, section='L 50x50x6', faces=[('leg', 50)], holes=ang(1940, (55, 385, 535, 1405, 1555, 1885), (), (860, 1080), g=28), desc='BELTING ANGLE-B',
                mate='clamps 916 / 917 (330 c/c)', note='Approved item 17 (HT-029): slots 55 / 385 / 535 each end, Ø10 at 860 / 1080.'),
    '910': dict(L=1737, section='L 50x50x6', faces=[('leg', 50)], holes=ang(1737, (30, 211, 357, 1380, 1526, 1707), (), (758, 978), g=28), desc='BELTING ANGLE-A',
                mate='clamps 914 / 915 (181 c/c)', note='Approved item 10 (HT-029): slots 30 / 211 / 357 each end, Ø10 at 758 / 978.'),
    '907': dict(L=2296, section='L 50x50x6', faces=[('leg', 50)], holes=ang(2296, (), (25, 1148, 2271), g=28), desc='BRACING ANGLE',
                mate='top channel / pole clamps', note='Approved item 11 (HT-029): Ø18 at 25 / 1148 / 2271; END CUTS BC 14x27 at A and BC 17x33 at B (corner cut on the holed leg).'),
    'R01': dict(L=2200, section='ISMC 100x50', faces=[('web', 100), ('flange', 50)], holes=r01_holes(), desc='TOP CHANNEL',
                mate='pole clamps (web slots) · pin insulators (flange Ø18 at 30 / 1100 / 2170)', note='Approved item 10 (HT-010): web slots Ø18x36 at 245 / 455 / 1745 / 1955; flange Ø18 at 30, 1070 c/c.'),
    '902': dict(L=2200, section='ISMC 100x50', faces=[('web', 100), ('flange', 50)], holes=h902_holes(), desc='TOP CHANNEL',
                mate='back clamps (web) · pin insulators (flange)', note='Approved item 09 (HT-025..029): web Ø18 at 210 / 460, slots Ø18x36 at 280 / 390 (each end); flange Ø18 at 30, 1070 c/c.'),
    'R12': dict(L=264, section='FL 50x8', faces=[('face', 50)], holes=[('face', 27, 'slot', (18, 36), None), ('face', 132, 'hole', 22, None), ('face', 237, 'slot', (18, 36), None)],
                desc='FISH PLATE', mate='belting angles', note='Approved item 16 (HT-010): slots Ø18x36 at 27 from each end, Ø22 at centre (105 / 105).'),
    '928': dict(L=300, section='FL 50x8', faces=[('face', 50)], holes=[('face', 30, 'slot', (18, 36), None), ('face', 150, 'hole', 22, None), ('face', 270, 'slot', (18, 36), None)],
                desc='FISH PLATE-A', mate='belting angles', note='Section / length as per the Lanarsy BOM (50x8 x 300, Puja 20-12-2026); holes as the approved item 15: slots 30 from each end, Ø22 at centre.'),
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
