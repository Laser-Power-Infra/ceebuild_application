"""Hat-type back clamps (flat 50x8) for Lanarsy PO 112 – holes + 4 bends from the SBPDCL approved drawings
(Puja 20-12-2026 'complete set ka issue resolve kro')."""
import sys
from reportlab.lib.pagesizes import A3, landscape
from reportlab.pdfgen import canvas
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

pdfmetrics.registerFont(TTFont('DV', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'))
pdfmetrics.registerFont(TTFont('DVB', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'))


def txt(c, x, y, s, size=8, bold=False, a='l'):
    c.setFont('DVB' if bold else 'DV', size)
    {'l': c.drawString, 'c': c.drawCentredString, 'r': c.drawRightString}[a](x, y, s)


def dim(c, x1, x2, y, label, size=7):
    c.setLineWidth(0.4); c.line(x1, y, x2, y)
    for x in (x1, x2):
        c.line(x, y - 2, x, y + 2)
    txt(c, (x1 + x2) / 2, y + 1.5, label, size, a='c')


def vdim(c, x, y1, y2, label, size=7):
    c.setLineWidth(0.4); c.line(x, y1, x, y2)
    for y in (y1, y2):
        c.line(x - 2, y, x + 2, y)
    c.saveState(); c.translate(x - 2, (y1 + y2) / 2); c.rotate(90); txt(c, 0, 0, label, size, a='c'); c.restoreState()


def table(c, x, y, cols, rows, size=7, rh=4.6 * mm):
    w = sum(cw for _, cw in cols)
    c.setFillGray(0.9); c.rect(x, y - rh, w, rh, stroke=0, fill=1); c.setFillGray(0)
    xx = x
    for h, cw in cols:
        txt(c, xx + 1, y - rh + 1.5, h, size, True); xx += cw
    for i, r in enumerate(rows):
        yy = y - rh * (i + 2); xx = x
        for (h, cw), v in zip(cols, r):
            txt(c, xx + 1, yy + 1.5, str(v), size); xx += cw
    c.setLineWidth(0.3); c.rect(x, y - rh * (len(rows) + 1), w, rh * (len(rows) + 1))
    return y - rh * (len(rows) + 1)


def sheet(c, p):
    """p: mark, drg, appr, desc, L (BOM cut length), t, b (flat), foot, rise, top (outer, as approved), edge (hole from end),
    pitch (hole c/c), extra holes [(pos from A, dia, note)], dia, qty, note"""
    W, H = landscape(A3)
    L, t, foot, rise, top = p['L'], p['t'], p['foot'], p['rise'], p['top']
    # bend lines on the blank (inside-of-bend mould lines, 4 x 90 deg); the rest of the BOM length shared equally
    segs = [foot, rise, top, rise, foot]
    k = (L - sum(segs)) / 4.0
    segs = [foot + k / 2, rise + k / 2 + k / 2, top, rise + k, foot + k / 2]
    segs[2] = L - (segs[0] + segs[1] + segs[3] + segs[4])
    bends, acc = [], 0
    for s in segs[:-1]:
        acc += s; bends.append(round(acc))
    holes = [(p['edge'], p['dia'], 'foot'), (L - p['edge'], p['dia'], 'foot')] + p.get('extra', [])
    c.setLineWidth(1); c.rect(8 * mm, 8 * mm, W - 16 * mm, H - 16 * mm)
    txt(c, 12 * mm, H - 16 * mm, 'CEEBUILD COMPANY PRIVATE LIMITED', 13, True)
    txt(c, 12 * mm, H - 21 * mm, 'Clipcon Complex, NH-6, Dhulagore, Sankrail, Howrah 711302 · Lanarsy PO 112 dt 13-11-2026 · CEE-000532', 7.5)
    txt(c, W - 12 * mm, H - 16 * mm, f"PART DRAWING  {p['mark']}", 13, True, 'r')
    txt(c, W - 12 * mm, H - 21 * mm, f"{p['desc']} · FL {p['b']}x{t} · cut length {L} mm", 8, a='r')
    # 1. blank
    sc = min(0.42, 205 / L) * mm
    x0, y0 = 22 * mm, H - 80 * mm
    X = lambda q: x0 + q * sc
    txt(c, x0, y0 + p['b'] * sc + 14 * mm, '1. CUTTING + PUNCHING (flat blank) – positions from end A', 9, True)
    c.setLineWidth(0.9); c.rect(X(0), y0, L * sc, p['b'] * sc)
    for q, d, _ in holes:
        c.circle(X(q), y0 + p['b'] / 2 * sc, d / 2 * sc)
    c.setDash(3, 2)
    for bpos in bends:
        c.line(X(bpos), y0 - 2 * mm, X(bpos), y0 + p['b'] * sc + 2 * mm)
    c.setDash()
    pts = sorted({0, L, *[round(q) for q, _, _ in holes], *bends})
    for a, b in zip(pts, pts[1:]):
        dim(c, X(a), X(b), y0 - 7 * mm, f'{b - a}')
    dim(c, X(0), X(L), y0 - 13 * mm, f'{L} (cut length, ±2)')
    txt(c, X(0) - 2 * mm, y0 + p['b'] / 2 * sc - 1, 'A', 9, True, 'r'); txt(c, X(L) + 2 * mm, y0 + p['b'] / 2 * sc - 1, 'B', 9, True)
    vdim(c, X(L) + 7 * mm, y0, y0 + p['b'] * sc, str(p['b']))
    txt(c, x0, y0 - 20 * mm, f"Holes Ø{p['dia']} punched on the flat BEFORE bending: {p['edge']} from each end, {p['pitch']} c/c when bent (matches the mating part). Dashed = bend lines (4 x 90°).", 7.5)
    txt(c, x0, y0 - 24 * mm, 'Bend lines are for marking; the first piece is checked against the finished sizes below and the lines adjusted equally if needed.', 7.5)
    # 2. finished
    s2 = min(0.55 * mm, 95 * mm / max(rise, 1))  # tall clamps (911 rise 252) scale down so they stay clear of section 1
    xf, yf = 40 * mm, 70 * mm
    txt(c, x0, yf + rise * s2 + 22 * mm, '2. FINISHED CLAMP (as per the approved drawing)', 9, True)
    pts2 = [(0, 0), (foot, 0), (foot, rise), (foot + top, rise), (foot + top, 0), (2 * foot + top, 0)]
    c.setLineWidth(4); c.setStrokeGray(0.5)
    pa = c.beginPath(); pa.moveTo(xf, yf)
    for (u, v) in pts2[1:]:
        pa.lineTo(xf + u * s2, yf + v * s2)
    c.drawPath(pa, 1, 0); c.setStrokeGray(0); c.setLineWidth(0.6)
    ov = 2 * foot + top
    dim(c, xf, xf + foot * s2, yf - 7 * mm, str(foot)); dim(c, xf + foot * s2, xf + (foot + top) * s2, yf + rise * s2 + 6 * mm, f'{top} (approved)')
    dim(c, xf + (foot + top) * s2, xf + ov * s2, yf - 7 * mm, str(foot)); dim(c, xf + p['edge'] * s2, xf + (ov - p['edge']) * s2, yf - 13 * mm, f"{p['pitch']} c/c holes")
    vdim(c, xf + ov * s2 + 8 * mm, yf, yf + rise * s2, f'{rise}')
    for u in (p['edge'], ov - p['edge']):
        c.setDash(1, 1); c.line(xf + u * s2, yf - 3 * mm, xf + u * s2, yf + 3 * mm); c.setDash()
    # right column
    xr = W * 0.62
    y = H - 30 * mm
    y = table(c, xr, y, [('Item', 40 * mm), ('Value', 100 * mm)], [
        ('Approved drawing', p['appr']), ('Mark', p['mark']), ('Description', p['desc']), ('Section / cut length', f"FL {p['b']}x{t} · {L} mm (±2)"),
        ('Qty (PO)', f"{p['qty']} nos"), ('Material / finish', 'IS 2062 E250 · HDG IS 2629 / 4759'), ('Mates with', p['mate']),
        ('Rev / status', 'R1 – holes + bends added, validated by Puja'), ('Part drawing no.', p['drg']),
    ])
    y -= 6 * mm
    rows = [(f'Ø{d} hole', f'{q:.0f}', n) for q, d, n in holes] + [(f'Bend {i + 1} (90°)', str(bpos), 'up' if i in (0, 3) else 'down') for i, bpos in enumerate(bends)]
    rows.sort(key=lambda r: float(r[1]))
    y = table(c, xr, y, [('Feature', 40 * mm), ('From A', 25 * mm), ('Note', 75 * mm)], rows)
    y -= 6 * mm
    y = table(c, xr, y, [('#', 8 * mm), ('Stage', 40 * mm), ('Check', 92 * mm)], [
        ('1', 'Cutting', f'{L} ±2, square cut'), ('2', 'Punching', f"Ø{p['dia']} at {p['edge']} from each end (+ centre if shown), jig"),
        ('3', 'Bending', f"4 x 90°, finished {foot}/{rise}/{top}; first piece vs approved"), ('4', 'Marking', 'stamp drawing no. + mark'),
        ('5', 'Stage inspection', f"hole c/c {p['pitch']} after bending, fit on the mating part"), ('6', 'Galvanising', 'HDG, coating mass'),
    ])
    txt(c, xr, y - 7 * mm, p.get('note', ''), 6.5)
    txt(c, 12 * mm, 11 * mm, f"{p['drg']} · R1 · 20-12-2026 · Validated: Puja Agarwal (Admin) – holes + bends from the SBPDCL approved drawing", 6.5)


CLAMPS = {
    '925-022A': dict(L=423, t=8, b=50, foot=60, rise=40, top=207, edge=30, pitch=282, dia=18, desc='STAY CLAMP (STAY SET CLAMP 50x8)', mate='stay set', note='HT-022A item 7 STAY SET CLAMP (BOM code 925, 423): 30 | 282 | 30 = 341, rise 40, top 207 (same shape as 926).'),
    '839': dict(L=441, t=8, b=50, foot=60, rise=70, top=165, edge=30, pitch=241, dia=18, desc='BACK CLAMP FOR CUTPOINT CHANNEL FLAT SIDE (8M PSC)', mate='cut point channel 838 (241 c/c)', note='PSC-001 item 3: 30 | 241 | 30, rise 70, top 165.'),
    '938': dict(L=502, t=8, b=50, foot=60, rise=80, top=206, edge=30, pitch=282, dia=18, desc='BACK CLAMP FOR CUTPOINT CHANNEL FLAT SIDE (9M PSC)', mate='cut point channel 937 (282 c/c)', note='PSC-001 item 4: 30 | 282 | 30, rise 80, top 206.'),
    '830': dict(L=358, t=8, b=50, foot=60, rise=64, top=94, edge=30, pitch=170, dia=18, desc='CLAMP FOR FIXING STAIN INSULATOR (8M PSC) / STAY CLAMP-B', mate='stay insulator', note='PSC-001 item 5: 30 | 170 | 30, rise 64, top 94.'),
    '925': dict(L=410, t=8, b=50, foot=60, rise=85, top=104, edge=30, pitch=181, dia=18, desc='CLAMP FOR FIXING STAIN INSULATOR (9M PSC) / STAY SET CLAMP-B', mate='stay insulator / stay set', note='PSC-001 item 6: 30 | 181 | 30, rise 85, top 104 (HT-029 stay set clamp-B 30 | 180 | 30 – same part).'),
    '926': dict(L=423, t=8, b=50, foot=60, rise=40, top=207, edge=30, pitch=283, dia=18, desc='CLAMP FOR STAIN INSULATOR FLAT SIDE / STAY CLAMP', mate='stay insulator flat side', note='PSC-001 item 7: 30 | 283 | 30, rise 40, top 207.'),
    '911': dict(L=754, t=3, b=30, foot=70, rise=252, top=104, edge=15, pitch=220, dia=10, desc='BACK CLAMP FOR DANGER BOARD', mate='danger board (Ø10)', note='HT-022 item 8 / HT-022C item 15: 30x3, feet 15 + 55, rise 252, top 104, Ø10 15 | 220 | 15.'),
    '911-024': dict(L=754, t=3, b=30, foot=84.5, rise=200, top=105, edge=30, pitch=220, dia=10, desc='BACK CLAMP FOR DANGER BOARD', mate='danger board (Ø10)', note='HT-024 item 9: 30x3, feet 30 + 54.5, rise 200, top 105, Ø10 30 | 220 | 30.'),
    '918A': dict(L=605, t=8, b=50, foot=60, rise=182, top=105, edge=30, pitch=181, dia=18, desc='BACK CLAMP FOR TAPPING CROSS ARM', mate='tapping cross arm 903 (slots 181 c/c)', note='Approved item 5 (HT-024): 30 | 181 | 30, rise 182, top 105.'),
    'R16': dict(L=437, t=8, b=50, foot=60, rise=71, top=159, edge=30, pitch=235, dia=18, desc='CLAMP FOR STAY SET-B', mate='stay set', note='Approved item 7 (Dummy clamp-A / stay set clamp-1): 30 | 235 | 30, rise 71, top 159.'),
    'R17': dict(L=572, t=8, b=50, foot=60, rise=135, top=166, edge=30, pitch=242, dia=18, desc='CLAMP FOR BELTING ANGLE-B', mate='belting angle R11', note='Approved item 17 (HT-014): 30 | 242 | 30 = 302, rise 135, top 166.'),
    'R19H': dict(L=579, t=8, b=50, foot=60, rise=142, top=159, edge=30, pitch=235, dia=18, desc='BACK CLAMP FOR H-CROSS ARM', mate='horizontal cross arm R02', note='Approved item 10 (HT-009): 30 | 235 | 30, rise 142, top 159.'),
    'R06': dict(L=564, t=3, b=30, foot=57, rise=142, top=159, edge=30, pitch=220, dia=10, desc='BACK CLAMP FOR DANGER BOARD', mate='danger board (Ø10)', note='Approved item 11 (HT-007): 30x3, Ø10, feet 30+27.5, rise 142, top 159; hole c/c 220 as shown.'),
    '917': dict(L=550, t=8, b=50, foot=103, rise=30, top=284, edge=88, pitch=330, dia=18, desc='BOTTOM CLAMP FOR BELTING ANGLE CLAMP-D', mate='belting angle 909 (330 c/c)', note='Approved item 20: rise 30, top 284, holes 330 c/c. Blank 550 per BOM, feet 103.'),
    'R14': dict(L=437, t=8, b=50, foot=60, rise=71, top=159, edge=30, pitch=235, dia=18, desc='DUMMY CLAMP', mate='pole (pair), Ø18 235 c/c', note='Approved: 30 | 235 | 30 = 295, rise 71, top 159.'),
    'R07': dict(L=431, t=5, b=45, foot=60, rise=71, top=159, edge=30, pitch=235, dia=12, desc='CLAMP FOR BARBED WIRE / PIPE EARTHING', mate='pair round the pole, Ø12 (M10)', note='Approved: 40x5 (BOM 45x5 – Lanarsy size kept), 30 | 235 | 30, rise 71, top 159.'),
    'R19': dict(L=579, t=8, b=50, foot=60, rise=142, top=159, edge=30, pitch=235, dia=18, desc='CLAMP FOR BELTING ANGLE', mate='belting angle R09 / R10 slots', note='Approved item 13: 30 | 235 | 30, rise 142, top 159.'),
    'R15': dict(L=436, t=8, b=50, foot=60, rise=67, top=166, edge=30, pitch=242, dia=18, desc='CLAMP FOR STAY SET-A', mate='stay set', note='Approved item 14: 30 | 242 | 30 = 302, rise 67, top 166.'),
    '914': dict(L=685, t=8, b=50, foot=60, rise=222, top=105, edge=30, pitch=181, dia=18, desc='BELTING ANGLE CLAMP-A', mate='belting angle 910 / 909', note='Approved item 12: 30 | 181 | 30, rise 222, top 105.'),
    '915': dict(L=761, t=8, b=50, foot=60, rise=260, top=105, edge=30, pitch=181, dia=18, desc='BELTING ANGLE CLAMP-B', mate='belting angle 910 / 909', note='Approved item 13: 30 | 181 | 30, rise 260, top 105.'),
    '916': dict(L=550, t=8, b=50, foot=63, rise=80, top=248, edge=30, pitch=330, dia=18, desc='TOP CLAMP FOR BELTING ANGLE CLAMP-C', mate='belting angle 909', note='Approved item 19: 30 | 330 | 30, feet 30+33, rise 80, top 248.'),
    '923': dict(L=412, t=8, b=50, foot=60, rise=40, top=196, edge=30, pitch=272, dia=18, desc='STAY SET CLAMP-A', mate='stay set', note='Approved item 14: 30 | 272 | 30, rise 40, top 196.'),
    '924': dict(L=412, t=8, b=50, foot=60, rise=40, top=196, edge=30, pitch=272, dia=18, desc='DUMMY CLAMP', mate='pole', note='Approved item 24: 30 | 272 | 30, rise 40, top 196.'),
    '925': dict(L=410, t=8, b=50, foot=60, rise=85, top=104, edge=30, pitch=180, dia=18, desc='STAY SET CLAMP-B', mate='stay set', note='Approved item 16: 30 | 180 | 30, rise 85, top 104.'),
    # 912 / 913: HT-022..029 'CLAMP FOR BARBED WIRE (TOP / BOTTOM)' 40x5 – feet 30+30, offset 40, straight 260 / 278, Ø12 at 30
    '912': dict(L=470, t=5, b=45, foot=60, rise=40, top=260, edge=30, pitch=336, dia=12, desc='CLAMP FOR BARBED WIRE (TOP)', mate='pair 912 + 913 bolted round the pole (Ø12, M10)',
                note='Approved: 40x5, 30 | 336 | 30, offset 40, straight 260. flat 45x5 as per the Lanarsy BOM (40x5 not our standard, Puja 20-12-2026).'),
    '913': dict(L=488, t=5, b=45, foot=60, rise=40, top=278, edge=30, pitch=354, dia=12, desc='CLAMP FOR BARBED WIRE (BOTTOM)', mate='pair 912 + 913 bolted round the pole (Ø12, M10)',
                note='Approved: 40x5, 30 | 354 | 30, offset 40, straight 278. flat 45x5 as per the Lanarsy BOM (40x5 not our standard, Puja 20-12-2026).'),
    # R18: HT-007 item 6 'BACK CLAMP FOR V CROSS ARM / GUARDING CROSS ARM / BELTING ANGLE' – feet 30+30, rise 135, top 166 inner, Ø18 242 c/c
    'R18': dict(L=573, t=8, b=50, foot=60, rise=135, top=182, edge=30, pitch=242, dia=18, desc='BACK CLAMP FOR V-CROSS ARM / GUARDING CROSS ARM / BELTING ANGLE',
                mate='V-cross arm R04 slots 242 c/c · guarding cross arm R05 · belting angle', note='Approved: Ø18 2 nos, 30 | 242 | 30 = 302 overall, rise 135, inside 166 (outer 182).'),
    # 922: HT-022 item 6 'BACK CLAMP FOR V-X ARM (50x8)' – feet 30+30, rise 80, top 206, Ø18 at 30, 282 c/c
    '922': dict(L=502, t=8, b=50, foot=60, rise=80, top=206, edge=30, pitch=282, dia=18, desc='BACK CLAMP FOR V-CROSS ARM',
                mate='V-cross arm 905 slots 282 c/c', note='Approved: 30 | 282 | 30 = 342 overall, rise 80, top 206.'),
    # 919: HT-023 item 5 'BACK CLAMP FOR GUARDING CROSS ARM' – feet 30+30, rise 80, top 202, Ø18 at 30, 278 c/c + centre Ø18
    '919': dict(L=498, t=8, b=50, foot=60, rise=80, top=202, edge=30, pitch=278, dia=18, extra=[(249, 18, 'centre (top)')], desc='BACK CLAMP FOR GUARDING CROSS ARM',
                mate='guarding cross arm 906 (Ø18 278 c/c)', note='Approved: 30 | 278 | 30 = 338 overall, rise 80, top 202, Ø18 centre hole on top.'),
    # 918: HT-022C item 9 'BACK CLAMP FOR V-X ARM (50x8)' – feet 35+90, rise 40, top 104, Ø18 at 35, 282 c/c + centre
    '918': dict(L=450, t=8, b=50, foot=125, rise=40, top=104, edge=35, pitch=282, dia=18, extra=[(225, 18, 'centre (top)')], desc='BACK CLAMP FOR V-CROSS ARM (HT-022C)',
                mate='V-cross arm 905 slots 282 c/c', note='Approved: 35 | 282 | 35 = 352 overall, feet 35+90, rise 40, top 104.'),
    # 920: HT-022C item 10 'BACK CLAMP' (supporting channel A) – feet 30+40, rise 72, top 294-2x70+..; overall 294 between risers
    '920': dict(L=500, t=8, b=50, foot=70, rise=72, top=224, edge=30, pitch=308, dia=18, desc='BACK CLAMP FOR V-CROSS ARM SUPPORTING CHANNEL-A',
                mate='supporting channel 100x50', note='Approved item 10: feet 30+40, rise 72, 294 between foot holes line (to be checked on the first piece).'),
    'BC-022C-B': dict(L=500, t=8, b=50, foot=65, rise=72, top=210, edge=30, pitch=280, dia=18, desc='BACK CLAMP FOR V-CROSS ARM SUPPORTING CHANNEL-B',
                      mate='supporting channel 100x50', note='Approved item 11: feet 30+35, rise 72, top 210 (first piece check).'),
}

MARKS = [
    ('EPC-PD-2023-HT-007/R18', 'R18', 321, 'EPC-PD-2023-HT-007'), ('EPC-PD-2023-HT-007A/R18', 'R18', 9, 'EPC-PD-2023-HT-007A'),
    ('EPC-PD-2023-HT-008/R18', 'R18', 40, 'EPC-PD-2023-HT-008'), ('EPC-PD-2023-HT-015/R18', 'R18', 64, 'EPC-PD-2023-HT-015'),
    ('EPC-PD-2023-HT-022/922', '922', 0, 'EPC-PD-2023-HT-022'), ('EPC-PD-2023-HT-022A/922', '922', 0, 'EPC-PD-2023-HT-022A'),
    ('EPC-PD-2023-HT-023/919', '919', 196, 'EPC-PD-2023-HT-023'), ('EPC-PD-2023-HT-022C/918', '918', 1, 'EPC-PD-2023-HT-022C'),
    ('EPC-PD-2023-HT-022C/920', '920', 1, 'EPC-PD-2023-HT-022C'), ('EPC-PD-2023-HT-022C/BC-022C-B', 'BC-022C-B', 1, 'EPC-PD-2023-HT-022C'),
]

if __name__ == '__main__':
    out = sys.argv[1]
    qty = dict(a.split('=') for a in sys.argv[2:])
    for mark, kind, q, appr in MARKS:
        p = dict(CLAMPS[kind]); p.update(mark=mark, qty=qty.get(mark, q), appr=appr, drg=f'CB/CEE-000532/PD/P-{mark}')
        fn = f"{out}/CLP_{mark.replace('EPC-PD-2023-', '').replace('/', '_')}_R1.pdf"
        c = canvas.Canvas(fn, pagesize=landscape(A3)); sheet(c, p); c.showPage(); c.save(); print(fn)
