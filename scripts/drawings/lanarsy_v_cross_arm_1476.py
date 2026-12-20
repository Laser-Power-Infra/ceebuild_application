"""V-cross arm (ISMC 75x40, cut 1476) part drawings for Lanarsy PO 112 – notch-and-bend, calculated from the
SBPDCL approved V geometry (Puja 20-12-2026 'khud kro')."""
import math, sys
from reportlab.lib.pagesizes import A3, landscape
from reportlab.pdfgen import canvas
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

pdfmetrics.registerFont(TTFont('DV', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'))
pdfmetrics.registerFont(TTFont('DVB', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'))

L = 1476.0
FLAT, PROJ, BOT = 80.0, 302.0, 386.0
SLANT = (L - 2 * FLAT - BOT) / 2          # 465
ANG = math.degrees(math.acos(PROJ / SLANT))  # bend angle (deviation) ~49.5
RISE = math.sqrt(SLANT ** 2 - PROJ ** 2)
D, BF, TF, TW = 75.0, 40.0, 7.3, 4.4       # ISMC 75 (IS 808)
NDEPTH = round(D - TF)                     # notch depth from the inner edge, outer flange kept
NOPEN = 2 * NDEPTH * math.tan(math.radians(ANG / 2))
BENDS = [FLAT, FLAT + SLANT, FLAT + SLANT + BOT, L - FLAT]
INNER = ['bottom', 'top', 'top', 'bottom']   # flange on the inner side of each bend (V points down)

VARIANTS = {
    'R04': dict(pitch=242, appr='EPC-PD-2023-HT-007 / 007A (sheet 2, item 5 V-CROSS ARM)'),
    '905': dict(pitch=282, appr='EPC-PD-2023-HT-022 / 022A / 022C (item 4/5 V-CROSS ARM 75x40)'),
}


def line(c, x1, y1, x2, y2, w=0.6):
    c.setLineWidth(w); c.line(x1, y1, x2, y2)


def txt(c, x, y, s, size=8, bold=False, anchor='l'):
    c.setFont('DVB' if bold else 'DV', size)
    {'l': c.drawString, 'c': c.drawCentredString, 'r': c.drawRightString}[anchor](x, y, s)


def dim(c, x1, x2, y, label, size=7, tick=2.0):
    line(c, x1, y, x2, y, 0.4)
    for x in (x1, x2):
        line(c, x, y - tick, x, y + tick, 0.4)
    txt(c, (x1 + x2) / 2, y + 1.2, label, size, anchor='c')


def vdim(c, x, y1, y2, label, size=7):
    line(c, x, y1, x, y2, 0.4)
    for y in (y1, y2):
        line(c, x - 2, y, x + 2, y, 0.4)
    c.saveState(); c.translate(x - 1.5, (y1 + y2) / 2); c.rotate(90); txt(c, 0, 0, label, size, anchor='c'); c.restoreState()


def table(c, x, y, cols, rows, size=7, rh=4.4 * mm):
    w = sum(cw for _, cw in cols)
    c.setFillGray(0.9); c.rect(x, y - rh, w, rh, stroke=0, fill=1); c.setFillGray(0)
    xx = x
    for h, cw in cols:
        txt(c, xx + 1, y - rh + 1.4, h, size, True); xx += cw
    for i, r in enumerate(rows):
        yy = y - rh * (i + 2)
        xx = x
        for (h, cw), v in zip(cols, r):
            txt(c, xx + 1, yy + 1.4, str(v), size); xx += cw
    c.setLineWidth(0.3); c.rect(x, y - rh * (len(rows) + 1), w, rh * (len(rows) + 1))
    return y - rh * (len(rows) + 1)


def sheet(c, mark, drg, qty, var):
    W, H = landscape(A3)
    v = VARIANTS[var]
    s1, s2 = L / 2 - v['pitch'] / 2, L / 2 + v['pitch'] / 2
    c.setLineWidth(1); c.rect(8 * mm, 8 * mm, W - 16 * mm, H - 16 * mm)
    txt(c, 12 * mm, H - 16 * mm, 'CEEBUILD COMPANY PRIVATE LIMITED', 13, True)
    txt(c, 12 * mm, H - 21 * mm, 'Clipcon Complex, NH-6, Dhulagore, Sankrail, Howrah 711302 · Lanarsy PO 112 dt 13-11-2026 · CEE-000532', 7.5)
    txt(c, W - 12 * mm, H - 16 * mm, f'PART DRAWING  {mark}', 13, True, 'r')
    txt(c, W - 12 * mm, H - 21 * mm, 'V-CROSS ARM · ISMC 75x40 · cut length 1476 mm · notch-and-bend', 8, anchor='r')

    # ---- 1. developed blank (front = web face) -------------------------------------------------
    k = 0.175 * mm  # mm per drawing mm
    x0, yb = 20 * mm, H - 62 * mm
    X = lambda p: x0 + p * k
    txt(c, x0, yb + D * k + 10 * mm, '1. CUTTING + NOTCHING (developed blank, web face) – all positions from end A', 9, True)
    c.setLineWidth(0.9); c.rect(X(0), yb, L * k, D * k)
    line(c, X(0), yb + TF * k, X(L), yb + TF * k, 0.3); line(c, X(0), yb + (D - TF) * k, X(L), yb + (D - TF) * k, 0.3)
    for b, side in zip(BENDS, INNER):
        half = NOPEN / 2
        if side == 'bottom':   # opening at the bottom edge, apex up at the top flange
            base, apex = yb, yb + NDEPTH * k
        else:
            base, apex = yb + D * k, yb + D * k - NDEPTH * k
        c.setFillGray(0.82); p = c.beginPath(); p.moveTo(X(b - half), base); p.lineTo(X(b), apex); p.lineTo(X(b + half), base); p.close(); c.drawPath(p, stroke=1, fill=1); c.setFillGray(0)
        line(c, X(b), yb - 3 * mm, X(b), yb + D * k + 3 * mm, 0.25)
    for sx in (s1, s2):
        c.roundRect(X(sx) - 18 * k, yb + D / 2 * k - 9 * k, 36 * k, 18 * k, 9 * k)
    txt(c, X(0) - 2 * mm, yb + D / 2 * k - 1, 'A', 9, True, 'r'); txt(c, X(L) + 2 * mm, yb + D / 2 * k - 1, 'B', 9, True)
    # chain dims
    pts = [0] + BENDS + [L]
    for a, b in zip(pts, pts[1:]):
        dim(c, X(a), X(b), yb - 7 * mm, f'{b - a:.0f}')
    dim(c, X(0), X(L), yb - 13 * mm, '1476 (cut length, ±2)')
    dim(c, X(s1), X(s2), yb + D * k + 5 * mm, f'{v["pitch"]} c/c slots')
    txt(c, X(s1), yb + D * k + 1.5 * mm, f'{s1:.0f}', 6.5, anchor='c'); txt(c, X(s2), yb + D * k + 1.5 * mm, f'{s2:.0f}', 6.5, anchor='c')
    vdim(c, X(L) + 7 * mm, yb, yb + D * k, '75')
    txt(c, x0, yb - 19 * mm, f'Shaded = V-notch, {len(BENDS)} nos: cut through the INNER flange + web up to the outer flange (depth {NDEPTH}, outer flange {TF} kept), included angle {ANG:.1f}°, opening {NOPEN:.0f} at the inner edge.', 7.5)
    txt(c, x0, yb - 23 * mm, 'Notches at 80 and 1396 open on the BOTTOM flange; at 545 and 931 on the TOP flange (top = Ø22-hole flange side when finished, V pointing down).', 7.5)
    # top view (flange) holes
    yt = yb - 40 * mm
    txt(c, x0, yt + BF * k + 3 * mm, 'TOP VIEW (top flange) – Ø22 pin holes', 8, True)
    c.setLineWidth(0.9); c.rect(X(0), yt, L * k, BF * k)
    for hx in (40, L - 40):
        c.circle(X(hx), yt + 20 * k, 11 * k)
    dim(c, X(0), X(40), yt - 4 * mm, '40'); dim(c, X(L - 40), X(L), yt - 4 * mm, '40')
    txt(c, X(L / 2), yt + BF * k / 2 - 1, 'Ø22 at 40 from each end, flange centre (20); same hole through the 50x50x6 plates', 6.5, anchor='c')

    # ---- 2. finished V ------------------------------------------------------------------------
    k2 = 0.15 * mm
    xv, yv = 20 * mm, 40 * mm
    txt(c, xv, yv + (RISE + 40) * k2 + 14 * mm, '2. FINISHED PART (elevation, after bending + welding) – check on the first piece', 9, True)
    ang = math.radians(ANG)
    pts2 = [(0, RISE), (FLAT, RISE), (FLAT + PROJ, 0), (FLAT + PROJ + BOT, 0), (FLAT + 2 * PROJ + BOT, RISE), (2 * FLAT + 2 * PROJ + BOT, RISE)]
    P = lambda p: (xv + p[0] * k2, yv + p[1] * k2)
    for off in (D / 2, -D / 2):
        path = c.beginPath()
        for i, p in enumerate(pts2):
            # offset each segment roughly by perpendicular (good enough for a sketch)
            q = P(p); path.moveTo(*q) if i == 0 else path.lineTo(*q)
    c.setLineWidth(5.5); c.setStrokeGray(0.55)
    path = c.beginPath(); path.moveTo(*P(pts2[0]))
    for p in pts2[1:]:
        path.lineTo(*P(p))
    c.drawPath(path, stroke=1, fill=0); c.setStrokeGray(0); c.setLineWidth(0.6)
    for p in (pts2[0], pts2[-1]):
        x, y = P(p); c.setFillGray(0.2); c.rect(x - (0 if p == pts2[0] else 50 * k2), y + 3, 50 * k2, 2, stroke=0, fill=1); c.rect(x - (0 if p == pts2[0] else 50 * k2), y - 5, 50 * k2, 2, stroke=0, fill=1); c.setFillGray(0)
    w = 2 * FLAT + 2 * PROJ + BOT
    dim(c, *[P((0, 0))[0], P((FLAT, 0))[0]], yv - 6 * mm, '80')
    dim(c, P((FLAT, 0))[0], P((FLAT + PROJ, 0))[0], yv - 6 * mm, '302')
    dim(c, P((FLAT + PROJ, 0))[0], P((FLAT + PROJ + BOT, 0))[0], yv - 6 * mm, '386')
    dim(c, P((FLAT + PROJ + BOT, 0))[0], P((w - FLAT, 0))[0], yv - 6 * mm, '302')
    dim(c, P((w - FLAT, 0))[0], P((w, 0))[0], yv - 6 * mm, '80')
    dim(c, P((40, 0))[0], P((w - 40, 0))[0], yv + RISE * k2 + 9 * mm, '1070 Ø22 hole centres (approved)')
    vdim(c, P((w, 0))[0] + 9 * mm, yv, yv + RISE * k2, '310 (approved) / ' + f'{RISE:.0f} centre line')
    txt(c, P((FLAT + PROJ / 2, RISE / 2))[0] + 6 * mm, P((0, RISE / 2))[1], f'bend {ANG:.1f}° (4 nos)', 7.5)
    txt(c, xv, yv - 13 * mm, f'Slots Ø18x36 in the web of the bottom run, {v["pitch"]} c/c on the centre line. 50x50x6 plates welded top + bottom at both ends (Ø22 through). Notches closed and fully welded (MIG), ground flush.', 7)

    # ---- 3. notch detail ------------------------------------------------------------------------
    xd, yd = 75 * mm, 138 * mm
    txt(c, xd - 50 * mm, yd + 44 * mm, '3. NOTCH DETAIL (each bend)', 9, True)
    kd = 0.42 * mm
    c.setLineWidth(0.9); c.rect(xd, yd, 150 * kd, D * kd)
    cx = xd + 75 * kd
    c.setFillGray(0.82); p = c.beginPath(); p.moveTo(cx - NOPEN / 2 * kd, yd); p.lineTo(cx, yd + NDEPTH * kd); p.lineTo(cx + NOPEN / 2 * kd, yd); p.close(); c.drawPath(p, 1, 1); c.setFillGray(0)
    line(c, xd, yd + (D - TF) * kd, xd + 150 * kd, yd + (D - TF) * kd, 0.3)
    dim(c, cx - NOPEN / 2 * kd, cx + NOPEN / 2 * kd, yd - 5 * mm, f'{NOPEN:.0f}')
    vdim(c, xd - 5 * mm, yd, yd + NDEPTH * kd, f'{NDEPTH}')
    vdim(c, xd + 150 * kd + 6 * mm, yd + (D - TF) * kd, yd + D * kd, f'{TF}')
    txt(c, cx, yd + D * kd + 3 * mm, f'outer flange kept (bent over) · included angle {ANG:.1f}°', 7, anchor='c')
    txt(c, xd, yd - 12 * mm, 'inner flange + web removed in the V; apex Ø6 relief drill allowed', 7)

    # ---- right column: data + schedule + stages ---------------------------------------------------
    xr = W * 0.705
    y = H - 30 * mm
    y = table(c, xr, y, [('Item', 38 * mm), ('Value', 76 * mm)], [
        ('Approved drawing', v['appr'][:52]), ('Mark', mark), ('Section / cut length', 'ISMC 75x40 (IS 808) · 1476 mm (±2)'),
        ('Qty (PO)', f'{qty} nos · 1 per set'), ('Unit wt black', '10.54 kg (7.14 kg/m)'), ('Material / finish', 'IS 2062 E250 · HDG IS 2629 / 4759'),
        ('Rev / status', 'R1 – notch-and-bend added, validated by Puja'), ('Part drawing no.', drg[:52]),
    ], 7)
    y -= 6 * mm
    y = table(c, xr, y, [('Feature', 30 * mm), ('Face', 16 * mm), ('From A', 18 * mm), ('Size', 50 * mm)], [
        ('Ø22 hole', 'flange', '40', 'pin hole, 20 from back'), ('V-notch 1', 'bottom', '80', f'{NOPEN:.0f} x {NDEPTH} deep, {ANG:.1f}°'),
        ('V-notch 2', 'top', f'{BENDS[1]:.0f}', f'{NOPEN:.0f} x {NDEPTH} deep, {ANG:.1f}°'), (f'Slot Ø18x36', 'web', f'{s1:.0f}', 'centre line 37.5'),
        (f'Slot Ø18x36', 'web', f'{s2:.0f}', 'centre line 37.5'), ('V-notch 3', 'top', f'{BENDS[2]:.0f}', f'{NOPEN:.0f} x {NDEPTH} deep, {ANG:.1f}°'),
        ('V-notch 4', 'bottom', f'{BENDS[3]:.0f}', f'{NOPEN:.0f} x {NDEPTH} deep, {ANG:.1f}°'), ('Ø22 hole', 'flange', '1436', 'pin hole, 20 from back'),
        ('Plates 50x50x6', 'top+bot', '0 / 1476', '4 nos per piece, welded, Ø22'),
    ], 6.8)
    y -= 6 * mm
    y = table(c, xr, y, [('#', 7 * mm), ('Stage', 33 * mm), ('Check', 74 * mm)], [
        ('1', 'RM issue', 'heat / lot no. on the card'), ('2', 'Cutting 1476', 'length ±2, square cut'),
        ('3', 'Punch / drill', 'Ø22 flange, slots web (jig)'), ('4', 'Notching (4 V)', f'positions ±1, {ANG:.1f}° template, depth {NDEPTH}'),
        ('5', 'Bending', '4 bends; first piece vs approved V'), ('6', 'Welding', 'close notches + 4 plates, MIG, no porosity'),
        ('7', 'Grind / deburr', 'notch welds flush'), ('8', 'Marking', 'stamp drawing no. + mark'),
        ('9', 'Stage inspection', 'V check: 1070 holes, 310, 386 bottom'), ('10', 'Galvanising', 'HDG, Preece / coating mass'),
    ], 6.8)
    txt(c, xr, y - 6 * mm, 'Notch size calculated by Ceebuild from the approved V (80 / 302 / 386 / 302 / 80, cut 1476):', 6.5)
    txt(c, xr, y - 9.5 * mm, f'slant {SLANT:.0f}, bend {ANG:.1f}°. Approved sheet gives no notch size – first-off sample to be', 6.5)
    txt(c, xr, y - 13 * mm, 'checked against 1070 hole centres and 310 height before the batch (Puja 20-12-2026).', 6.5)
    txt(c, 12 * mm, 11 * mm, f'{drg} · R1 · 20-12-2026 · Validated: Puja Agarwal (Admin) – notch-and-bend as calculated from the SBPDCL approved drawing', 6.5)


if __name__ == '__main__':
    out = sys.argv[1]
    marks = [
        ('EPC-PD-2023-HT-007/R04-1476', 'CB/CEE-000532/PD/P-EPC-PD-2023-HT-007/R04-1476', 321, 'R04'),
        ('EPC-PD-2023-HT-007A/R04-1476', 'CB/CEE-000532/PD/P-EPC-PD-2023-HT-007A/R04-1476', 9, 'R04'),
        ('EPC-PD-2023-HT-022/905-1476', 'CB/CEE-000532/PD/P-EPC-PD-2023-HT-022/905-1476', 2161, '905'),
        ('EPC-PD-2023-HT-022A/905-1476', 'CB/CEE-000532/PD/P-EPC-PD-2023-HT-022A/905-1476', 112, '905'),
        ('EPC-PD-2023-HT-022C/905-1476', 'CB/CEE-000532/PD/P-EPC-PD-2023-HT-022C/905-1476', 1, '905'),
    ]
    for m, d, q, v in marks:
        fn = f"{out}/VCA_{m.replace('EPC-PD-2023-','').replace('/','_')}_R1.pdf"
        c = canvas.Canvas(fn, pagesize=landscape(A3)); c.setTitle(f'Part drawing {m}'); sheet(c, m, d, q, v); c.showPage(); c.save()
        print(fn)
    print(f'slant {SLANT} angle {ANG:.2f} rise {RISE:.1f} notch {NDEPTH} x open {NOPEN:.1f}')
