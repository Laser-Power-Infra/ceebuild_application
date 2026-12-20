import clamp, straight
HINT={'R05':'4 GUARDING CROSS ARM (75x40) on HT-008','906':'4-GUARDING CROSS ARM (75x40)','R17':'17: CLAMP FOR BELTING ANGLE-B','917':'20-BELTING ANGLE CLAMP-D',
 'R16':'15: STAY CLAMP B','R19H':'10: BACK CLAMP FOR H-CROSS ARM','R06':'11-BACK CLAMP FOR DANGER BOARD','918A':'5- BACK CLAMP FOR TAPPING CROSS ARM',
 '903':'04 - TAPPING CROSS ARM','R02':'H-cross arm 100x50 x 1300 (bottom of sheet)','R03P':'4: POLE TOP BRACKET (75x40 channel, 385)'}
def features(code):
    if code in clamp.CLAMPS:
        p=clamp.CLAMPS[code]
        return {'itemHint':HINT.get(code,p['desc']),'section':f"FL {p['b']}x{p['t']}",'cutLength':p['L'],'bent':{'foot':p['foot'],'rise':p['rise'],'top':p['top'],'holeCc':p['pitch'],'holeDia':p['dia']}}
    p=straight.TYPES[code]
    hs=[{'pos':h[1],'kind':'slot' if h[2]=='slot' else 'hole','dia':h[3][0] if isinstance(h[3],tuple) else h[3]} for h in p['holes']]
    return {'itemHint':HINT.get(code,p['desc']),'section':p['section'],'cutLength':p['L'],'holes':hs}
