"""SAHM logo — PREVIEW TRACE of the supplied JPEG (not the original vector).
Every straight vertex was fitted sub-pixel on the 2512x1152 JPEG and lands on an integer grid (4 px = 1 unit)."""
from fontTools.ttLib import TTFont
SYMBOL=[(28,259),(28,199),(86,199),(86,146),(137,146),(137,94),(182,94),(238,28),(238,259)]
SYM_TRI=[(147,174),(173,220),(198,174)]
WORD=[(439,203),(413,203),(390,174),(305,174),(282,194),(282,146),(318,107),(362,107),(379,124),(379,148),(392,148),(392,131),(412,108),(441,108),(458,125),(458,148),(489,148),(489,123),(513,106),(513,148),(532,148),(532,123),(556,106),(556,148),(576,148),(576,122),(600,103),(600,151),(580,174),(459,174)]
HOLES=[[(437,147),(437,137),(427,129),(415,140),(415,147)],[(355,147),(355,131),(342,131),(328,147)],[(430,185),(440,174),(420,174)]]
VIEWBOX=(628,288)
def poly_cmds(pts):
    return [('M',*map(float,pts[0]))]+[('L',*map(float,p)) for p in pts[1:]]+[('Z',)]
def latin_cmds(size=36.0,x0=351.135,y0=248.0,ls=20.0,font='/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'):
    f=TTFont(font); gs=f.getGlyphSet(); cm=f.getBestCmap(); s=size/f['head'].unitsPerEm; x=x0; out=[]
    from fontTools.pens.recordingPen import DecomposingRecordingPen
    for ch in 'SAHM':
        g=gs[cm[ord(ch)]]; rp=DecomposingRecordingPen(gs); g.draw(rp); cur=None
        T=lambda p:(x+p[0]*s,y0-p[1]*s)
        for op,a in rp.value:
            if op=='moveTo': cur=T(a[0]); out.append(('M',*cur))
            elif op=='lineTo': cur=T(a[0]); out.append(('L',*cur))
            elif op=='qCurveTo':
                pts=[T(p) for p in a]; 
                for i in range(len(pts)-1):
                    q=pts[i]; e=pts[i+1] if i==len(pts)-2 else ((pts[i][0]+pts[i+1][0])/2,(pts[i][1]+pts[i+1][1])/2)
                    c1=(cur[0]+2/3*(q[0]-cur[0]),cur[1]+2/3*(q[1]-cur[1])); c2=(e[0]+2/3*(q[0]-e[0]),e[1]+2/3*(q[1]-e[1]))
                    out.append(('C',*c1,*c2,*e)); cur=e
            elif op=='closePath': out.append(('Z',))
        x+=g.width*s+ls
    return out
def symbol_cmds(): return poly_cmds(SYMBOL)+poly_cmds(SYM_TRI)
def word_cmds():
    o=poly_cmds(WORD)
    for h in HOLES: o+=poly_cmds(h)
    return o
