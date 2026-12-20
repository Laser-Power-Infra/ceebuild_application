import json, sys
sys.path.insert(0, '/home/claude/vca')
from reportlab.lib.pagesizes import A3, landscape
from reportlab.pdfgen import canvas
import clamp, straight
rows = """HT-011/R01|2200|6 HT-013/R01|2200|6 HT-010/R01|2200|42 HT-014/R01|2200|40 HT-015/RO1|2200|32 HT-029/902|2200|216 HT-028/902|2200|176 HT-027/902|2200|32 HT-026/902|2200|24 HT-025/902|2200|226
HT-011/R12|264|18 HT-013/R12|264|18 HT-010/R12|264|126 HT-014/R12|264|120 HT-015/R12|264|96 HT-029/928|300|324 HT-028/928|300|264 HT-027/928|300|96 HT-026/928|300|72 HT-025/928|300|678
HT-029/912|470|216 HT-029/913|488|216 HT-028/912|470|264 HT-028/913|488|264 HT-027/912|470|64 HT-027/913|488|64 HT-026/912|470|48 HT-026/913|488|48 HT-025/912|470|452 HT-025/913|488|452 HT-024/912|470|32 HT-024/913|488|32 HT-022C/912|470|2 HT-022C/913|488|2 HT-022A/912|470|224 HT-022A/913|488|224 HT-022/912|470|4322 HT-022/913|488|4322""".split()
man = []
for r in rows:
    mk, L, q = r.split('|'); code = mk.split('/')[1].replace('RO1', 'R01'); mark = 'EPC-PD-2023-' + mk
    p = {}
    if code in clamp.CLAMPS:
        p = dict(clamp.CLAMPS[code]); fn_pre, mod = 'CLP', clamp
    else:
        p = dict(straight.TYPES[code]); fn_pre, mod = 'STR', straight
    p.update(mark=mark, qty=q, appr=mark.split('/')[0], drg=f'CB/CEE-000532/PD/P-{mark}')
    fn = f"B2_{mk.replace('/', '_')}_R1.pdf"
    c = canvas.Canvas('/home/claude/vca/b2/' + fn, pagesize=landscape(A3)); mod.sheet(c, p); c.showPage(); c.save()
    man.append({'file': fn, 'drawingNo': p['drg'], 'basisDrawingNo': p['appr'], 'revision': '1', 'marks': mark})
json.dump(man, open('/home/claude/vca/b2/manifest.json', 'w'))
print(len(man))
