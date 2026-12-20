import json, sys
sys.path.insert(0, '/home/claude/vca')
from reportlab.lib.pagesizes import A3, landscape
from reportlab.pdfgen import canvas
import clamp, straight
rows = """HT-011/R09|9 HT-011/R10|3 HT-011/R19|24 HT-011/R14|12 HT-011/R15|24 HT-011/R07|24 HT-013/R09|9 HT-013/R10|3 HT-013/R19|24 HT-013/R14|12 HT-013/R15|12 HT-013/R07|24
HT-010/R09-1832|63 HT-010/R10|21 HT-010/R19|168 HT-010/R14|84 HT-010/R15|168 HT-010/R07|168 HT-014/R09|30 HT-014/R10|10 HT-014/R19|80 HT-014/R14|40 HT-014/R15|20 HT-014/R07|80
HT-007A/R14|18 HT-007A/R15|18 HT-008/R14|80 HT-007/R14|642 HT-007/R07|1284 HT-009/R14|30 HT-009/R15|30 HT-015/R09|24 HT-015/R10|8 HT-015/R14|48 HT-015/R15|64 HT-015/R07|96
HT-029/910|108 HT-029/914|108 HT-029/915|108 HT-029/909|108 HT-029/916|108 HT-029/924|54 HT-029/923|108 HT-029/925|108 HT-028/907|44 HT-028/914|88 HT-028/915|88 HT-028/909|88 HT-028/916|88 HT-028/924|88 HT-028/923|176 HT-028/925|176
HT-027/914|32 HT-027/915|32 HT-027/923|64 HT-026/914|24 HT-026/915|24 HT-026/923|96 HT-026/925|24 HT-025/914|226 HT-025/915|226 HT-025/923|904
HT-029/928|324 HT-028/928|264 HT-027/928|96 HT-026/928|72 HT-025/928|678
HT-029/912|216 HT-029/913|216 HT-028/912|264 HT-028/913|264 HT-027/912|64 HT-027/913|64 HT-026/912|48 HT-026/913|48 HT-025/912|452 HT-025/913|452 HT-024/912|32 HT-024/913|32 HT-022C/912|2 HT-022C/913|2 HT-022A/912|224 HT-022A/913|224 HT-022/912|4322 HT-022/913|4322""".split()
man = []
for r in rows:
    mk, q = r.split('|'); code = mk.split('/')[1].split('-')[0]; mark = 'EPC-PD-2023-' + mk
    rev = '2' if code in ('928', '912', '913') else '1'
    if code in clamp.CLAMPS:
        p = dict(clamp.CLAMPS[code]); mod = clamp
        if code == 'R15' and mk.endswith('R15') and mk.startswith('HT-011'):
            p['L'] = 435
    else:
        p = dict(straight.TYPES[code]); mod = straight
    p.update(mark=mark, qty=q, appr=mark.split('/')[0], drg=f'CB/CEE-000532/PD/P-{mark}')
    fn = f"B3_{mk.replace('/', '_')}_R{rev}.pdf"
    c = canvas.Canvas('/home/claude/vca/b3/' + fn, pagesize=landscape(A3)); mod.sheet(c, p); c.showPage(); c.save()
    man.append({'file': fn, 'drawingNo': p['drg'], 'basisDrawingNo': p['appr'], 'revision': rev, 'marks': mark})
json.dump(man, open('/home/claude/vca/b3/manifest.json', 'w'))
print(len(man))
