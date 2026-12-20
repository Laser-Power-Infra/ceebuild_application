import json, sys
sys.path.insert(0, '/home/claude/vca')
from reportlab.lib.pagesizes import A3, landscape
from reportlab.pdfgen import canvas
import clamp, straight
rows = [('HT-008/R05','R05',40),('HT-023/906','906',196),('HT-008/EB-008','EB',160),('HT-009/R19','R19H',15),('HT-011/R16','R16',6),('HT-014/R16','R16',20),
        ('HT-014/R17','R17',80),('HT-015/R17','R17',64),('HT-007/R06','R06',321),('HT-007A/R06','R06',9),('HT-007/R03-385','R03P',321),('HT-007A/R03-385','R03P',9),
        ('HT-007/R03-75','R03W',321),('HT-007A/R03-75','R03W',9),('HT-007/R04-50','R04W',1284),('HT-007A/R04-50','R04W',36),('HT-029/917','917',108)]
man = []
for mk, code, q in rows:
    mark = 'EPC-PD-2023-' + mk
    if code in clamp.CLAMPS:
        p = dict(clamp.CLAMPS[code]); mod = clamp
    else:
        p = dict(straight.TYPES[code]); mod = straight
    p.update(mark=mark, qty=q, appr=mark.split('/')[0], drg=f'CB/CEE-000532/PD/P-{mark}')
    fn = f"B5_{mk.replace('/', '_')}_R1.pdf"
    c = canvas.Canvas('/home/claude/vca/b5/' + fn, pagesize=landscape(A3)); mod.sheet(c, p); c.showPage(); c.save()
    man.append({'file': fn, 'drawingNo': p['drg'], 'basisDrawingNo': p['appr'], 'revision': '1', 'marks': mark})
json.dump(man, open('/home/claude/vca/b5/manifest.json', 'w'))
print(len(man), [m['file'] for m in man])
