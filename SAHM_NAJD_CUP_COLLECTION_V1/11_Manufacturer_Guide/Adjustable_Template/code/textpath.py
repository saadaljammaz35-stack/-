"""Shape text with HarfBuzz and return outline commands (y up, em-normalised * size)."""
import uharfbuzz as hb
from functools import lru_cache
@lru_cache(None)
def _font(path,var):
    blob=hb.Blob.from_file_path(path); face=hb.Face(blob); font=hb.Font(face)
    if var: font.set_variations(dict(var))
    return face,font
def shape(path,text,size,var=None,tracking=0.0,rtl=None,features=None):
    face,font=_font(path,tuple(sorted(var.items())) if var else None)
    buf=hb.Buffer(); buf.add_str(text); buf.guess_segment_properties()
    if rtl is True: buf.direction='rtl'
    hb.shape(font,buf,features or {})
    s=size/face.upem; x=0; cmds=[]; ng=0
    for info,pos in zip(buf.glyph_infos,buf.glyph_positions):
        ox=x+pos.x_offset*s; oy=pos.y_offset*s
        if info.codepoint==0: raise ValueError(f'missing glyph (.notdef) in {path} for {text!r}')
        dp=[]
        fn=hb.DrawFuncs()
        fn.set_move_to_func(lambda X,Y,_:dp.append(('M',X,Y)))
        fn.set_line_to_func(lambda X,Y,_:dp.append(('L',X,Y)))
        fn.set_cubic_to_func(lambda a,b,c,d,X,Y,_:dp.append(('C',a,b,c,d,X,Y)))
        fn.set_quadratic_to_func(lambda a,b,X,Y,_:dp.append(('Q',a,b,X,Y)))
        fn.set_close_path_func(lambda _:dp.append(('Z',)))
        font.draw_glyph(info.codepoint,fn,None)
        cur=(0,0)
        for d in dp:
            if d[0]=='Z': cmds.append(('Z',)); continue
            p=[(ox+d[i]*s,oy+d[i+1]*s) for i in range(1,len(d),2)]
            if d[0]=='Q':
                q=p[0]; e=p[1]; c1=(cur[0]+2/3*(q[0]-cur[0]),cur[1]+2/3*(q[1]-cur[1])); c2=(e[0]+2/3*(q[0]-e[0]),e[1]+2/3*(q[1]-e[1]))
                cmds.append(('C',*c1,*c2,*e)); cur=e
            else:
                cmds.append((d[0],*[v for a in p for v in a])); cur=p[-1]
        x+=pos.x_advance*s+tracking; ng+=1
    return cmds,x-tracking
def shape_parts(path,text,size,var=None,tracking=0.0):
    """same as shape() but returns one path per glyph"""
    face,font=_font(path,tuple(sorted(var.items())) if var else None); buf=hb.Buffer(); buf.add_str(text); buf.guess_segment_properties(); hb.shape(font,buf,{})
    n=len(buf.glyph_infos); full,_=shape(path,text,size,var,tracking); parts=[];cur=[]
    # split the flat command list glyph by glyph: count contours per glyph
    k=0; it=iter(full); lst=list(full); pos=0
    for info in buf.glyph_infos:
        nc=[0]; fn=hb.DrawFuncs(); fn.set_move_to_func(lambda X,Y,_:nc.__setitem__(0,nc[0]+1)); fn.set_line_to_func(lambda X,Y,_:None); fn.set_cubic_to_func(lambda a,b,c,d,X,Y,_:None); fn.set_quadratic_to_func(lambda a,b,X,Y,_:None); fn.set_close_path_func(lambda _:None); font.draw_glyph(info.codepoint,fn,None)
        g=[]; c=0
        while c<nc[0]:
            d=lst[pos]; pos+=1; g.append(d); c+=d[0]=='Z'
        parts.append(g)
    assert pos==len(lst); return parts
def bbox(cmds):
    xs=[];ys=[]
    for c in cmds:
        v=c[1:]; xs+=v[0::2]; ys+=v[1::2]
    return min(xs),min(ys),max(xs),max(ys)
