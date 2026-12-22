"""Exporters: layered SVG, layered spot / CMYK / 2-ink PDF, trapped separations, dieline (SVG/PDF/DXF), transparent PNG."""
import math, os, json, io, re, numpy as np, time
import curvefit as F, textpath as TP
from najd import T, orient, circ, rect, poly
from flat import *
from color import BRAND, ROLE, lab, builds, rgb
from shapely.geometry import Polygon, box
from shapely.ops import unary_union
import shapely
CMYK=builds(os.path.join(HERE,'cmyk_builds.json'))
TECH_COL=dict(trim='#E6007E',bleed='#009FE3',safe='#00963F',glue='#F39200',fold='#7A3FF2',lid='#1D4ED8',info='#4A4A4A')
TECH_DASH=dict(trim=None,bleed=(3,1.2),safe=(1.4,1.0),glue=(.8,.8),fold=(4,1,1,1),lid=(2.2,1.4),info=None)
CLAY_TINT=0.36                       # burgundy tint over solid terracotta that lands on Clay Brown (see color.py)
INK={'light':'SAHM Light Sand','sand':'SAHM Desert Sand','terra':'SAHM Terracotta','burg':'SAHM Burgundy'}
NOTE_EN='PROVISIONAL TEMPLATE - NOT RELEASED FOR PRODUCTION UNTIL MATCHED TO THE CUP FACTORY\'S OWN DIELINE'
NOTE_AR='قالب مبدئي — لا يُعتمد للإنتاج قبل مطابقته مع قالب المصنع الفعلي'
# ---- two-ink economy version: burgundy + light sand on white/ivory board, no screens at all
def two_ink(it):
    n,f,g=it['name'],it['fill'],it['group']
    if 'triangle band' in n: return 'sky'
    if n.endswith('dates'): return 'burg'
    if 'sill' in n and g in('mid',): return 'sky'
    return dict(sky='sky',far='sky',sun='sun',lit='sky',terra='ivory',clay='burg',light='sky',ivory='ivory',burg='burg',sand='sky')[f]
# ================================================================================================= SVG
def _n(v,p=3):
    s=('%.*f'%(p,v)).rstrip('0').rstrip('.'); return '0' if s in('-0','') else s
def svgd(c,p=3):
    o=[]
    for d in c: o.append(d[0]+' '.join(_n(v,p) for v in d[1:]))
    return ''.join(o)
def esc(s): return s.replace('&','&amp;').replace('<','&lt;').replace('"','&quot;')
def svg_layer(id,label,body,hidden=False,extra=''): return f'<g id="{esc(id)}" inkscape:groupmode="layer" inkscape:label="{esc(label)}"{extra}{" style=\"display:none\"" if hidden else ""}>\n{body}</g>\n'
def svg_doc(W,H,title,desc,body,defs=''):
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" version="1.1" width="{_n(W)}mm" height="{_n(H)}mm" viewBox="0 0 {_n(W)} {_n(H)}">
<title>{esc(title)}</title>
<desc>{esc(desc)}</desc>
<sodipodi:namedview inkscape:document-units="mm"/>
{defs}{body}</svg>
'''
def slug_items(f):
    """annotation outlines under the fan (page coords)"""
    c=f.cup; L=[]; x=f.ox; y=f.oy-(f.R0-BLEED)*1.0; cy=f.PH-6.0
    L.append(f.label(f'SAHM - ROOTS OF NAJD   |   {f.key} {c.drink_en}   |   Rim {c.rim:g}  Base {c.base:g}  Height {c.H:g} mm   |   R {f.R1:.2f} / {f.R0:.2f} mm   sweep {math.degrees(f.a1-f.a0):.2f} deg',2.7,f.PW/2,cy-4.4))
    L.append(f.label(NOTE_EN,2.3,f.PW/2,cy)); L.append(f.label(NOTE_AR,3.0,f.PW/2,cy+4.2,ar=True)); return L
def tick_items(f):
    A=[];B=[]
    names={0:'FRONT 0',90:'90',180:'BACK 180',270:'SEAM 270'}
    for deg,p,a,r in f.ticks():
        q=f.page(p); A.append(q); x,y=r*math.sin(a)+f.ox,f.oy-r*math.cos(a); d=2.6; B.append(f.label(names[deg],2.3,x+d*math.sin(a),y-d*math.cos(a)+.4,rot=math.degrees(a)))
    return A,B
def tech_svg(f,vis=True):
    o=''
    for id,en,ar,kind,p in f.tech():
        dash=TECH_DASH[kind]; o+=svg_layer('TECH_'+id,f'{en} | {ar}',f'<path d="{svgd(f.page(p))}" fill="none" stroke="{TECH_COL[kind]}" stroke-width="{.3 if kind=="trim" else .2}"{f" stroke-dasharray=\"{" ".join(map(str,dash))}\"" if dash else ""}/>\n',not vis)
    A,B=tick_items(f); o+=svg_layer('TECH_NOTES','Angles and notes | الزوايا والملاحظات',''.join(f'<path d="{svgd(q)}" fill="none" stroke="{TECH_COL["info"]}" stroke-width=".25"/>\n' for q in A)+''.join(f'<path d="{svgd(q)}" fill="{TECH_COL["info"]}"/>\n' for q in B+slug_items(f)),not vis); return o
def art_svg(f,items,colour,page=True):
    o=''
    for lv,en,ar in LAYERS:
        g=[i for i in items if i['layer']==lv]
        if not g: continue
        body=''; seen={}
        for i in g:
            seen[i['name']]=seen.get(i['name'],0)+1; body+=f'<path data-name="{esc(i["name"])}" fill="{colour(i)}" d="{svgd(f.page(i["c"]) if page else i["c"])}"/>\n'
        o+=svg_layer(f'ART_{lv:02d}_{en.replace(" ","_")}',f'{en} | {ar}',body)
    return o
def write_svg(f,path,fills=None,title='',tech=True,items=None):
    items=items or f.items(fills); col=lambda i:BRAND[ROLE[i['fill']]][0]
    clip=f'<defs><clipPath id="bleedclip"><path d="{svgd(f.page(f.bleed()))}"/></clipPath></defs>\n'
    art=svg_layer('ART_00_LIGHT_SAND','LIGHT SAND FLOOD | الأرضية الرملية',f'<path fill="{BRAND["light"][0]}" d="{svgd(f.page(f.bleed()))}"/>\n')+art_svg(f,items,col)
    body=f'<g id="ARTWORK" inkscape:groupmode="layer" inkscape:label="ARTWORK | العمل الفني" clip-path="url(#bleedclip)">\n{art}</g>\n'+(tech_svg(f) if tech else '')
    open(path,'w',encoding='utf-8').write(svg_doc(f.PW,f.PH,title or f'SAHM Roots of Najd {f.key}',NOTE_EN,body,clip))
def write_panorama_svg(f,path,fills=None,title=''):
    items=f.panorama_items(fills); W,H=f.design.W,f.design.Hp; fl=lambda c:[(d[0],*[(v if i%2==0 else H-v) for i,v in enumerate(d[1:])]) for d in c]
    for i in items: i['c']=fl(i['c'])
    clip=f'<defs><clipPath id="c"><rect width="{_n(W)}" height="{_n(H)}"/></clipPath></defs>\n'
    body=f'<g clip-path="url(#c)" id="ARTWORK" inkscape:groupmode="layer" inkscape:label="PANORAMA 360">\n<rect id="LIGHT_SAND" width="{_n(W)}" height="{_n(H)}" fill="{BRAND["light"][0]}"/>\n'+art_svg(f,items,lambda i:BRAND[ROLE[i['fill']]][0],False)+'</g>\n'
    open(path,'w',encoding='utf-8').write(svg_doc(W,H,title or f'SAHM Roots of Najd - {f.key} panorama 360','Straight illustration. Use the flat conical artwork for printing cups.',body,clip))
def write_dieline_svg(f,path): open(path,'w',encoding='utf-8').write(svg_doc(f.PW,f.PH,f'SAHM {f.key} provisional dieline',NOTE_EN,tech_svg(f)))
# ================================================================================================= DXF (R12 ASCII, exact arcs)
def write_dxf(f,path):
    c=f.cup; o=['0','SECTION','2','HEADER','9','$ACADVER','1','AC1009','9','$INSUNITS','70','4','0','ENDSEC','0','SECTION','2','TABLES','0','TABLE','2','LAYER','70','8']
    for n,col in(('TRIM',6),('BLEED',4),('SAFE',3),('GLUE',30),('RIM',5),('BASE',5),('LID',1),('MARKS',8)): o+=['0','LAYER','2',n,'70','0','62',str(col),'6','CONTINUOUS']
    o+=['0','ENDTAB','0','ENDSEC','0','SECTION','2','ENTITIES']
    deg=lambda a:(90-math.degrees(a))%360
    def ar(l,r,a0,a1): o.extend(['0','ARC','8',l,'10','0.0','20','0.0','30','0.0','40',f'{r:.5f}','50',f'{deg(a1):.6f}','51',f'{deg(a0):.6f}'])
    def ln(l,p,q): o.extend(['0','LINE','8',l,'10',f'{p[0]:.5f}','20',f'{p[1]:.5f}','30','0.0','11',f'{q[0]:.5f}','21',f'{q[1]:.5f}','31','0.0'])
    P=lambda r,a:(r*math.sin(a),r*math.cos(a))
    def sector(l,R0,R1,a0,a1): ar(l,R0,a0,a1); ar(l,R1,a0,a1); ln(l,P(R0,a0),P(R1,a0)); ln(l,P(R0,a1),P(R1,a1))
    sector('TRIM',f.R0,f.R1,f.a0,f.a1); b=BLEED; R0,R1=f.R0-b,f.R1+b; d=lambda R:math.asin(b/R); ar('BLEED',R0,f.a0-d(R0),f.a1+d(R0)); ar('BLEED',R1,f.a0-d(R1),f.a1+d(R1)); ln('BLEED',P(R0,f.a0-d(R0)),P(R1,f.a0-d(R1))); ln('BLEED',P(R0,f.a1+d(R0)),P(R1,f.a1+d(R1)))
    sector('SAFE',c.r_of_Y(SAFE),c.r_of_Y(c.Hp-SAFE),f.phi(SEAM_CLEAR),f.phi(c.W-SEAM_CLEAR)); ln('GLUE',P(f.R0,f.phi(c.W)),P(f.R1,f.phi(c.W))); ar('RIM',c.rt,f.a0,f.a1); ar('BASE',c.rb,f.a0,f.a1); ar('LID',c.r_of_Y(c.Hp-LID_COVER),f.phi(0),f.phi(c.W))
    for dg,p,a,r in f.ticks(): ln('MARKS',p[0][1:3],p[1][1:3])
    o+=['0','ENDSEC','0','EOF']; open(path,'w').write('\n'.join(o)+'\n')
# ================================================================================================= PDF
def _pp(c): 
    o=[]
    for d in c:
        if d[0]=='Z': o.append('h'); continue
        o.append(' '.join(_n(v,4) for v in d[1:])+' '+{'M':'m','L':'l','C':'c'}[d[0]])
    return '\n'.join(o)
class Pdf:
    """tiny layered PDF writer on top of pikepdf. Page space is millimetres with y up."""
    def __init__(s,title,subject):
        import pikepdf; s.pk=pikepdf; s.pdf=pikepdf.new(); s.oc=[]; s.order=[]; s.cs={}; s.title,s.subject=title,subject
    def spot(s,name,L,white=(100,0,0)):
        pk=s.pk
        if name in s.cs: return s.cs[name]
        l=pk.Array([pk.Name.Lab,pk.Dictionary(WhitePoint=[.96422,1.0,.82521],Range=[-128,127,-128,127])])
        a=pk.Array([pk.Name.Separation,pk.Name('/'+name.replace(' ','#20')) if False else pk.Name('/'+name),l,pk.Dictionary(FunctionType=2,Domain=[0,1],C0=[round(float(v),3) for v in white],C1=[round(float(v),3) for v in L],N=1)]); s.cs[name]=s.pdf.make_indirect(a); return s.cs[name]
    def devn(s,names,corners):
        """2-colorant DeviceN with a bilinear Lab preview; corners = Lab at (0,0),(1,0),(0,1),(1,1)"""
        pk=s.pk; key='+'.join(names)
        if key in s.cs: return s.cs[key]
        by=bytearray()
        for L in corners:
            by+=bytes([int(round(max(0,min(100,L[0]))/100*255))]+[int(round((max(-128,min(127,v))+128)/255*255)) for v in L[1:]])
        fn=s.pdf.make_stream(bytes(by)); fn.FunctionType=0; fn.Domain=[0,1,0,1]; fn.Range=[0,100,-128,127,-128,127]; fn.Size=[2,2]; fn.BitsPerSample=8; fn.Decode=[0,100,-128,127,-128,127]
        l=pk.Array([pk.Name.Lab,pk.Dictionary(WhitePoint=[.96422,1.0,.82521],Range=[-128,127,-128,127])]); s.cs[key]=s.pdf.make_indirect(pk.Array([pk.Name.DeviceN,pk.Array([pk.Name('/'+n) for n in names]),l,fn])); return s.cs[key]
    def ocg(s,label,on=True):
        g=s.pdf.make_indirect(s.pk.Dictionary(Type=s.pk.Name.OCG,Name=s.pk.String(label),Usage=s.pk.Dictionary(CreatorInfo=s.pk.Dictionary(Creator=s.pk.String('SAHM Najd exporter'),Subtype=s.pk.Name.Artwork)))); s.oc.append((g,on)); return g
    def page(s,W,H,groups,trim=None,bleed=None,clip=None):
        """groups = [(section title or None, [(layer label, on, [ops])])]; ops are ready content strings using /CSname"""
        pk=s.pk; k=72/25.4; props={}; csr={}; body=[f'q {k:.8f} 0 0 {k:.8f} 0 0 cm']
        gs=pk.Dictionary(GS_OP=pk.Dictionary(Type=pk.Name.ExtGState,OP=True,op=True,OPM=1),GS_KO=pk.Dictionary(Type=pk.Name.ExtGState,OP=False,op=False,OPM=0),GS_MUL=pk.Dictionary(Type=pk.Name.ExtGState,OP=True,op=True,OPM=1,BM=pk.Name.Multiply))
        for sec,layers in groups:
            kids=[]; clipped=sec and sec.startswith('ARTWORK') and clip
            if clipped: body.append('q '+_pp(clip)+' W n')
            for label,on,ops in layers:
                g=s.ocg(label,on); n=f'MC{len(props)}'; props[n]=g; kids.append(g); body.append(f'/OC /{n} BDC'); body+=ops; body.append('EMC')
            if clipped: body.append('Q')
            s.order.append(pk.Array([pk.String(sec),*kids]) if sec else pk.Array(kids))
        body.append('Q'); st=s.pdf.make_stream('\n'.join(body).encode())
        names={v:kk for kk,v in s.csn.items()} if False else None
        res=pk.Dictionary(ColorSpace=pk.Dictionary({('/CS%d'%i):v for i,(kk,v) in enumerate(s.cs.items())}),Properties=pk.Dictionary({'/'+n:g for n,g in props.items()}),ExtGState=gs)
        B=lambda b:[round(v*k,4) for v in b]; pg=pk.Dictionary(Type=pk.Name.Page,MediaBox=B((0,0,W,H)),CropBox=B((0,0,W,H)),Resources=res,Contents=st)
        if trim: pg.TrimBox=B(trim)
        if bleed: pg.BleedBox=B(bleed)
        s.pdf.pages.append(pk.Page(s.pdf.make_indirect(pg)))
    def csid(s,name): return '/CS%d'%list(s.cs).index(name)
    def save(s,path):
        pk=s.pk; s.pdf.Root.OCProperties=pk.Dictionary(OCGs=pk.Array([g for g,_ in s.oc]),D=pk.Dictionary(Name=pk.String('Layers'),Order=pk.Array([x for o in s.order for x in o]),ON=pk.Array([g for g,on in s.oc if on]),OFF=pk.Array([g for g,on in s.oc if not on]),ListMode=pk.Name.AllPages))
        s.pdf.docinfo[pk.Name.Title]=s.title; s.pdf.docinfo[pk.Name.Subject]=s.subject; s.pdf.docinfo[pk.Name.Creator]='SAHM Najd cup generator'; s.pdf.Root.PageMode=pk.Name.UseOC
        s.pdf.save(path,min_version='1.6',compress_streams=True,object_stream_mode=pk.ObjectStreamMode.generate)
def pg(f,c): H=f.PH; return [(d[0],*[(v if i%2==0 else H-v) for i,v in enumerate(d[1:])]) for d in f.page(c)]
def pgt(f,c): H=f.PH; return [(d[0],*[(v if i%2==0 else H-v) for i,v in enumerate(d[1:])]) for d in c]
def tech_ops(f,P):
    """technical layers: every line in its own spot ink, overprinting, so it never touches the artwork plates"""
    L=[]
    for id,en,ar,kind,p in f.tech():
        n='TECH '+{'trim':'DIELINE','bleed':'BLEED','safe':'SAFE','glue':'GLUE','fold':'FOLD','lid':'LID'}[kind]; P.spot(n,lab(TECH_COL[kind])); d=TECH_DASH[kind]
        L.append((f'{en} | {ar}',True,[f'/GS_OP gs {P.csid(n)} CS 1 SCN {.3 if kind=="trim" else .2} w [{" ".join(map(str,d)) if d else ""}] 0 d',_pp(pg(f,p)),'S']))
    P.spot('TECH INFO',lab(TECH_COL['info'])); A,B=tick_items(f); L.append(('Angles and notes | الزوايا والملاحظات',True,[f'/GS_OP gs {P.csid("TECH INFO")} CS {P.csid("TECH INFO")} cs 1 SCN 1 scn .25 w [] 0 d']+[_pp(pgt(f,q))+' S' for q in A]+[_pp(pgt(f,q))+' f' for q in B+slug_items(f)])); return L
def setup_inks(P,two=False):
    W=lab(BRAND['ivory'][0])           # tint 0 previews the ivory board, not a printed colour
    for k in(('light','burg') if two else('light','sand','terra','burg')): P.spot(INK[k],lab(BRAND[k][0]),W)
    if not two: P.devn([INK['terra'],INK['burg']],[W,lab(BRAND['terra'][0]),lab(BRAND['burg'][0]),lab(BRAND['burg'][0])])
def paint_spot(P,role):
    if role=='ivory': return f'{P.csid(INK["light"])} cs 0 scn'
    if role=='clay': return f'{P.csid(INK["terra"]+"+"+INK["burg"])} cs 1 {CLAY_TINT} scn'
    return f'{P.csid(INK[role])} cs 1 scn'
def paint_cmyk(P,role): return ' '.join(_n(v/100,2) for v in CMYK[role]['cmyk'])+' k'
def art_ops(f,items,paint):
    L=[('LIGHT SAND FLOOD | الأرضية الرملية',True,['/GS_KO gs '+paint('light'),_pp(pg(f,f.bleed())),'f'])]
    for lv,en,ar in LAYERS:
        g=[i for i in items if i['layer']==lv]
        if not g: continue
        ops=['/GS_KO gs']; last=None
        for i in g:
            r=ROLE[i['fill']]
            if r!=last: ops.append(paint(r)); last=r
            ops.append(_pp(pg(f,i['c']))+'\nf')
        L.append((f'{en} | {ar}',True,ops))
    return L
def boxes(f):
    a=TP.bbox(pg(f,f.trim())); b=TP.bbox(pg(f,f.bleed())); return a,b
def write_pdf(f,path,mode='spot',fills=None,items=None,tech=True):
    """mode: spot (4 inks) | two (2 inks) | cmyk"""
    t={'spot':'4 spot inks, layered','two':'2-ink economy version, layered','cmyk':'CMYK (provisional FOGRA39 builds), layered'}[mode]
    P=Pdf(f'SAHM Roots of Najd - {f.key} - {t}',NOTE_EN); items=items or f.items(fills); 
    if mode!='cmyk': setup_inks(P,mode=='two'); paint=lambda r:paint_spot(P,r)
    else: paint=lambda r:paint_cmyk(P,r)
    A,B=boxes(f); art=art_ops(f,items,paint); G=[('ARTWORK | العمل الفني',art)]
    if tech: G.append(('TECHNICAL - DO NOT PRINT | خطوط فنية لا تطبع',tech_ops(f,P)))
    P.page(f.PW,f.PH,G,A,B,pg(f,f.bleed())); P.save(path)
def write_dieline_pdf(f,path): P=Pdf(f'SAHM Roots of Najd - {f.key} - provisional dieline',NOTE_EN); A,B=boxes(f); P.page(f.PW,f.PH,[('TECHNICAL | خطوط فنية',tech_ops(f,P))],A,B); P.save(path)
# ================================================================================================= separations with traps
def regions(f,items,tol=.003):
    """visible area of every palette colour on the blank (what the eye sees), as shapely geometry"""
    clip=F.to_geom(f.bleed(),tol); acc=[]; R={}; top=Polygon(); 
    for it in items[::-1]:
        g=F.to_geom(it['c'],tol,evenodd=True) if it['rigid'] else F.to_geom(it['c'],tol)
        g=shapely.make_valid(g.intersection(clip))
        if g.is_empty: continue
        v=g.difference(top); R.setdefault(ROLE[it['fill']],[]).append(v); top=top.union(g)
    R={k:unary_union(v) for k,v in R.items()}; base=clip.difference(top); R['light']=unary_union([R.get('light',Polygon()),base]); return R,clip
def only_area(g):
    """keep the polygonal part only, repaired and snapped to a 0.1 micron grid"""
    if g.is_empty: return g
    o=[]
    for p in (g.geoms if hasattr(g,'geoms') else [g]):
        p=shapely.make_valid(p); o+=[q for q in (p.geoms if hasattr(p,'geoms') else [p]) if q.geom_type in('Polygon','MultiPolygon') and q.area>1e-5]
    return shapely.union_all(o,grid_size=1e-4)
def plates(R,trap=.4,two=False):
    """ink plates: lighter ink spreads under every darker neighbour, never into bare board. returns {ink:(solid geometry, tint geometry)}"""
    E=Polygon(); g=lambda *k:only_area(unary_union([R.get(i,E) for i in k])); clean=lambda a:only_area(a.buffer(-.015,join_style=2).buffer(.015,join_style=2))
    sp=lambda a,d:clean(only_area(unary_union([a,only_area(a.buffer(trap,join_style=1).intersection(d))])))
    if two: return {'light':(sp(g('light'),g('burg')),None),'burg':(clean(g('burg')),None)}
    return {'light':(sp(g('light'),g('sand','terra','clay','burg')),None),'sand':(sp(g('sand'),g('terra','clay','burg')),None),'terra':(sp(g('terra','clay'),g('burg')),None),'burg':(clean(g('burg')),clean(g('clay')))}
FIT_LOG=[]
def fit(g,tol=.006,name=''):
    """polygon -> clean cubic outline, with a self-check: nowhere may the curve leave the source shape by more than 0.04 mm"""
    for q in(tol,tol/2,tol/4):
        c=orient(F.geom(g,q,amin=.004)); d=F.to_geom(c,.002,evenodd=True).symmetric_difference(g); w=only_area(d.buffer(-.02)) if not d.is_empty else d
        bad=sum(p.area for p in (w.geoms if hasattr(w,'geoms') else [w])) if not w.is_empty else 0
        if bad<.002: FIT_LOG.append((name,q,round(d.area,3),round(bad,5))); return c
    raise RuntimeError(f'curve fit left the source outline: {name} {bad:.4f} mm2')
def write_separations(f,path,PL,two=False,fitted=None):
    """page 1 = overprint composite of the trapped plates; then one page per ink, shown in the ink itself"""
    P=Pdf(f'SAHM Roots of Najd - {f.key} - trapped separations',NOTE_EN); setup_inks(P,two); A,B=boxes(f); keys=['light','burg'] if two else ['light','sand','terra','burg']; fitted=fitted or {k:(fit(s,name=k),fit(t,name=k+' tint') if t is not None else None) for k,(s,t) in PL.items()}
    def ops(k,comp=False):
        s,t=fitted[k]; o=[f'/{"GS_MUL" if comp else "GS_OP"} gs {P.csid(INK[k])} cs 1 scn',_pp(pg(f,s)),'f']
        if t: o+=[f'{CLAY_TINT} scn',_pp(pg(f,t)),'f']
        return o
    marks=lambda k:tech_min(f,P,k,keys)
    P.page(f.PW,f.PH,[('COMPOSITE (overprint) | تجميع الأحبار',[(f'PLATE {INK[k]}',True,ops(k,True)) for k in keys]),('MARKS | علامات',marks(None))],A,B)
    for k in keys: P.page(f.PW,f.PH,[(f'PLATE {INK[k]}',[(f'{INK[k]} only',True,ops(k))]),('MARKS | علامات',marks(k))],A,B)
    P.save(path); return fitted
def tech_min(f,P,k,keys):
    """registration crosses + ink patches + plate name, printed on every plate"""
    P.spot('All',(20,0,0)) if 'All' not in P.cs else None; o=[f'/GS_OP gs {P.csid("All")} CS {P.csid("All")} cs 1 SCN 1 scn .15 w [] 0 d']; W,H=f.PW,f.PH
    for x,y in((6,H-6),(W-6,H-6),(6,8),(W-6,8)): o.append(f'{x-3} {y} m {x+3} {y} l S {x} {y-3} m {x} {y+3} l S'); o.append(_pp(circ(x,y,1.6))+' S')
    o.append(_pp(pg(f,f.trim()))+' S')
    lab_=[f.label(f'{f.key}  '+('COMPOSITE' if k is None else 'PLATE: '+INK[k])+f'   trap 0.4 mm   {NOTE_EN}',2.4,W/2,f.PH-5.0)]; o+=[_pp(pgt(f,q))+' f' for q in lab_]
    for i,kk in enumerate(keys if k is None else [k]): o.append(f'{P.csid(INK[kk])} cs 1 scn {W/2-12+i*7:.2f} 11 6 4.5 re f')
    return [('Registration, trim, ink patch | تسجيل',True,o)]
def write_plate_svgs(f,folder,fitted,two=False):
    for k,(s,t) in fitted.items():
        b=f'<path d="{svgd(f.page(s))}" fill="#000"/>\n'+(f'<path d="{svgd(f.page(t))}" fill="#000" fill-opacity="{CLAY_TINT}" data-tint="{int(CLAY_TINT*100)}%"/>\n' if t else ''); b=svg_layer('PLATE_'+INK[k].replace(' ','_').upper(),INK[k],b)+svg_layer('TRIM','Trim',f'<path d="{svgd(f.page(f.trim()))}" fill="none" stroke="{TECH_COL["trim"]}" stroke-width=".2"/>\n')
        open(os.path.join(folder,f'SAHM_{f.key}_{"2INK_" if two else ""}PLATE_{INK[k].replace("SAHM ","").replace(" ","")}.svg'),'w',encoding='utf-8').write(svg_doc(f.PW,f.PH,f'{f.key} plate {INK[k]}',NOTE_EN,b))
# ================================================================================================= raster
def raster(f,items,ppmm,bg=None,clip='bleed',crop=True,fills=None,colour=None):
    """skia render of the blank -> RGBA uint8 array (R,G,B,A). clip = bleed | trim | None"""
    import skia, preview as V
    col=colour or (lambda i:BRAND[ROLE[i['fill']]][0]); W,H=int(round(f.PW*ppmm)),int(round(f.PH*ppmm)); s=skia.Surface(W,H); c=s.getCanvas(); c.clear(skia.ColorTRANSPARENT if bg is None else V.col(bg)); c.scale(ppmm,ppmm)
    if clip: c.clipPath(V.skpath(f.page(f.bleed() if clip=='bleed' else f.trim())),True)
    c.drawColor(V.col(BRAND['light'][0]))
    for i in items: c.drawPath(V.skpath(f.page(i['c'])),skia.Paint(AntiAlias=True,Color=V.col(col(i))))
    return s.makeImageSnapshot().toarray(colorType=skia.kRGBA_8888_ColorType)
def raster_panorama(f,ppmm,fills=None,X0=0,X1=None,Y0=0,Y1=None,true_wrap=False,items=None):
    """panorama raster. true_wrap=True keeps logo/phrase exactly as they will sit on the cone (for UV mapping); False = straight illustration"""
    import skia, preview as V
    W,H=f.design.W,f.design.Hp; X1=W if X1 is None else X1; Y1=H if Y1 is None else Y1; s=skia.Surface(int(round((X1-X0)*ppmm)),int(round((Y1-Y0)*ppmm))); c=s.getCanvas(); c.clear(V.col(BRAND['light'][0])); c.scale(ppmm,-ppmm); c.translate(-X0,-Y1)
    if not true_wrap: L=items or f.panorama_items(fills)
    else:
        L=[]
        for it in f.S.ordered():
            q=V.rigid_to_pan(it,f.design,W/4) if it['rigid'] else T(it['c'],W/4,0)
            for w in(-1,0,1): L.append(dict(it,c=T(q,w*W,0),fill=(fills or (lambda i:i['fill']))(it)))
    for i in L: c.drawPath(V.skpath(i['c']),skia.Paint(AntiAlias=True,Color=V.col(BRAND[ROLE[i['fill']]][0])))
    return s.makeImageSnapshot().toarray(colorType=skia.kRGBA_8888_ColorType)
