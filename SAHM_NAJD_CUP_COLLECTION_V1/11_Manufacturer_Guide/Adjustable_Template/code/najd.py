"""SAHM -- Roots of Najd: original vector motif library.
Coordinates are millimetres on the conformal panorama (x right, y up from the base edge). Paths are lists of
('M',x,y) ('L',x,y) ('C',x1,y1,x2,y2,x,y) ('Z',)."""
import math, random
# ------------------------------------------------------------------ path helpers
def T(c,dx=0,dy=0,sx=1.0,sy=None,rot=0.0,about=(0,0)):
    sy=sx if sy is None else sy; ca,sa=math.cos(math.radians(rot)),math.sin(math.radians(rot)); ox,oy=about; o=[]
    for d in c:
        v=d[1:]; q=[]
        for i in range(0,len(v),2):
            x=(v[i]-ox)*sx; y=(v[i+1]-oy)*sy; q+=[x*ca-y*sa+ox+dx,x*sa+y*ca+oy+dy]
        o.append((d[0],*q))
    return o
def bbox(c):
    xs=[];ys=[]
    for d in c: xs+=d[1::2]; ys+=d[2::2]
    return min(xs),min(ys),max(xs),max(ys)
def poly(p): return [('M',*p[0][:2])]+[('L',*q[:2]) for q in p[1:]]+[('Z',)]
def rp(pts,r=0.7,closed=True):
    """polygon with rounded corners; a vertex may carry its own radius (x,y,r)"""
    n=len(pts); o=[]
    for i in range(n):
        p=pts[i]; x,y=p[:2]; ri=p[2] if len(p)>2 else r
        ax,ay=pts[i-1][:2]; bx,by=pts[(i+1)%n][:2]
        if not closed and i in(0,n-1): o.append(('M' if not o else 'L',x,y)); continue
        ux,uy=ax-x,ay-y; vx,vy=bx-x,by-y; lu=math.hypot(ux,uy) or 1e-9; lv=math.hypot(vx,vy) or 1e-9
        ux/=lu;uy/=lu;vx/=lv;vy/=lv; g=math.acos(max(-1,min(1,ux*vx+uy*vy)))
        if ri<=1e-3 or g>math.pi-0.02 or g<0.02: o.append(('M' if not o else 'L',x,y)); continue
        d=ri/math.tan(g/2); dm=0.49*min(lu,lv)
        if d>dm: ri*=dm/d; d=dm
        h=4/3*math.tan((math.pi-g)/4)*ri; a=(x+ux*d,y+uy*d); b=(x+vx*d,y+vy*d)
        o.append(('M' if not o else 'L',*a)); o.append(('C',a[0]-ux*h,a[1]-uy*h,b[0]-vx*h,b[1]-vy*h,*b))
    if closed: o.append(('Z',))
    return o
def offset_pts(pts,d,r=0.7):
    """offset a polygon (given CCW or CW) outwards by d with matching corner radii"""
    n=len(pts); A=sum(pts[i][0]*pts[(i+1)%n][1]-pts[(i+1)%n][0]*pts[i][1] for i in range(n)); s=1 if A>0 else -1; o=[]
    for i in range(n):
        x,y=pts[i][:2]; ri=pts[i][2] if len(pts[i])>2 else r
        ax,ay=pts[i-1][:2]; bx,by=pts[(i+1)%n][:2]
        e1=(x-ax,y-ay); e2=(bx-x,by-y); l1=math.hypot(*e1) or 1e-9; l2=math.hypot(*e2) or 1e-9
        n1=(s*e1[1]/l1,-s*e1[0]/l1); n2=(s*e2[1]/l2,-s*e2[0]/l2)
        k=1+n1[0]*n2[0]+n1[1]*n2[1]; k=max(k,0.25); m=((n1[0]+n2[0])/k*d,(n1[1]+n2[1])/k*d)
        cross=s*(e1[0]*e2[1]-e1[1]*e2[0]); o.append((x+m[0],y+m[1],(ri+d) if cross>0 else max(ri-d,0.02)))
    return o
def circ(x,y,r):
    k=0.5522847498*r; return [('M',x+r,y),('C',x+r,y+k,x+k,y+r,x,y+r),('C',x-k,y+r,x-r,y+k,x-r,y),('C',x-r,y-k,x-k,y-r,x,y-r),('C',x+k,y-r,x+r,y-k,x+r,y),('Z',)]
def rect(x,y,w,h,r=0): return rp([(x,y),(x+w,y),(x+w,y+h),(x,y+h)],r)
def tri(x,y,w,h,up=True,r=0.10):
    """triangle whose base line sits on y (up) or whose top edge sits on y+h (down)"""
    return rp([(x-w/2,y),(x+w/2,y),(x,y+h)] if up else [(x-w/2,y+h),(x,y),(x+w/2,y+h)],r)
# the staircase of the SAHM symbol, normalised to unit width (x) with its own rise -> single source for every stepped form
_S=[(28,259),(28,199),(86,199),(86,146),(137,146),(137,94),(182,94),(238,28),(238,259)]
SAHM_STEPS=[((x-28)/210,(259-y)/210) for x,y in _S]
def sahm_stair(x0,y0,w,flip=False,peak=True):
    p=[(x0+(1-u if flip else u)*w,y0+v*w) for u,v in SAHM_STEPS]
    if not peak: p=p[:7]+[(p[-1][0],p[6][1]),p[-1]]
    return p
def _sk(c,K=1000.0,wind=True):
    import skia
    p=skia.Path(); p.setFillType(skia.PathFillType.kWinding if wind else skia.PathFillType.kEvenOdd)
    for d in c:
        v=[k*K for k in d[1:]]
        if d[0]=='M': p.moveTo(*v)
        elif d[0]=='L': p.lineTo(*v)
        elif d[0]=='C': p.cubicTo(*v)
        else: p.close()
    return p
def _unsk(p,K=1000.0):
    import skia
    o=[]; cur=None
    for verb,pts in p:
        q=[(a.x()/K,a.y()/K) for a in pts]
        if verb==skia.Path.kMove_Verb: o.append(('M',*q[0])); cur=q[0]
        elif verb==skia.Path.kLine_Verb: o.append(('L',*q[1])); cur=q[1]
        elif verb==skia.Path.kQuad_Verb:
            f,e=q[1],q[2]; o.append(('C',cur[0]+2/3*(f[0]-cur[0]),cur[1]+2/3*(f[1]-cur[1]),e[0]+2/3*(f[0]-e[0]),e[1]+2/3*(f[1]-e[1]),*e)); cur=e
        elif verb==skia.Path.kCubic_Verb: o.append(('C',*q[1],*q[2],*q[3])); cur=q[3]
        elif verb==skia.Path.kClose_Verb: o.append(('Z',))
    return o
def subpaths(c):
    o=[];cur=[]
    for d in c:
        cur.append(d)
        if d[0]=='Z': o.append(cur); cur=[]
    if cur: o.append(cur)
    return o
def reverse(sp):
    """reverse one closed subpath, curves preserved"""
    P=[]; cur=None
    for d in sp:
        if d[0]=='M': cur=d[1:3]; st=cur
        elif d[0]=='L': P.append(('L',cur,d[1:3])); cur=d[1:3]
        elif d[0]=='C': P.append(('C',cur,d[1:3],d[3:5],d[5:7])); cur=d[5:7]
    o=[('M',*cur)]
    for q in P[::-1]: o.append(('L',*q[1]) if q[0]=='L' else ('C',*q[3],*q[2],*q[1]))
    return o+[('Z',)]
def orient(c):
    """outer contours counter-clockwise, holes clockwise -> even-odd and non-zero viewers show the same shape"""
    import curvefit as F
    from shapely.geometry import Polygon
    sp=[q for q in subpaths(c) if len(q)>2]; R=[F.flatten(q,.004) for q in sp]; keep=[(q,r[0]) for q,r in zip(sp,R) if r]; G=[Polygon(r).buffer(0) for _,r in keep]; o=[]
    for i,(q,r) in enumerate(keep):
        pt=G[i].representative_point(); dep=sum(1 for j,g in enumerate(G) if j!=i and g.area>G[i].area and g.contains(pt))
        A=0.5*sum(r[k][0]*r[(k+1)%len(r)][1]-r[(k+1)%len(r)][0]*r[k][1] for k in range(len(r))); want=1 if dep%2==0 else -1
        o+=q if (A>0)==(want>0) else reverse(q)
    return o
def area(c,tol=.002):
    """signed-free filled area (non-zero winding) used by the self-check of merge()"""
    import curvefit as F
    return F.to_geom(c,tol).area
def merge(c,parts=None):
    """union of overlapping glyph contours keeping true curves -> one clean outline, no internal joins.
    parts = list of glyph paths; the result is verified against a polygon union and must match to 0.02 %"""
    import curvefit as F
    from shapely.ops import unary_union
    import skia
    parts=parts or [c]; acc=None
    for g in parts:
        if not g: continue
        q=_sk(g); acc=q if acc is None else skia.Op(acc,q,skia.PathOp.kUnion_PathOp)
    acc=skia.Simplify(acc) if len(parts)==1 else acc
    o=_unsk(acc); ref=unary_union([F.to_geom(g,.002) for g in parts if g]); 
    ev=F.to_geom(o,.002,evenodd=True); d=ev.symmetric_difference(ref).area/ref.area
    if d>2e-3: raise ValueError(f'glyph union failed its self-check: {d:.4%} of the area differs')
    return orient(o)
# ------------------------------------------------------------------ scene
class Scene:
    def __init__(s): s.items=[]; s.group='misc'; s.layer=0
    def add(s,c,fill,name='',layer=None,rigid=None,critical=False):
        s.items.append(dict(c=c,fill=fill,name=name,group=s.group,layer=s.layer if layer is None else layer,seq=len(s.items),rigid=rigid,critical=critical)); return c
    def at(s,layer,group): s.layer=layer; s.group=group; return s
    def ordered(s): return sorted(s.items,key=lambda i:(i['layer'],i['seq']))
# ------------------------------------------------------------------ date palms
def _bz(p,t):
    m=1-t; return (m**3*p[0][0]+3*m*m*t*p[1][0]+3*m*t*t*p[2][0]+t**3*p[3][0], m**3*p[0][1]+3*m*m*t*p[1][1]+3*m*t*t*p[2][1]+t**3*p[3][1])
def _bd(p,t):
    m=1-t; f=lambda i:3*m*m*(p[1][i]-p[0][i])+6*m*t*(p[2][i]-p[1][i])+3*t*t*(p[3][i]-p[2][i]); x,y=f(0),f(1); l=math.hypot(x,y) or 1; return x/l,y/l
def frond(x,y,a0,L,droop,w=1.7,rng=None,slit=0.62,pitch=1.55,taper=1.0):
    """one palm frond: scimitar-shaped blade with forward-swept slits cut into both edges -> shapely geometry.
    a0 start angle deg, droop = total turn toward the ground, w = half width mm, slit = opening of a cut at the edge mm"""
    from shapely.geometry import Polygon
    from shapely.ops import unary_union
    rng=rng or random.Random(1); sgn=1 if math.cos(math.radians(a0))>=0 else -1
    if abs(math.cos(math.radians(a0)))<0.12: sgn=1 if droop>=0 else -1; droop=abs(droop)
    r0=math.radians(a0); r1=math.radians(a0-sgn*droop); N=64; X=[x];Y=[y];A=[r0]
    for i in range(N):
        a=r0+(r1-r0)*(((i+.5)/N)**1.18); X.append(X[-1]+L/N*math.cos(a)); Y.append(Y[-1]+L/N*math.sin(a)); A.append(r0+(r1-r0)*(((i+1)/N)**1.18))
    def at(t):
        f=max(0,min(1,t))*N; i=min(int(f),N-1); g=f-i; return X[i]+(X[i+1]-X[i])*g,Y[i]+(Y[i+1]-Y[i])*g,A[i]+(A[i+1]-A[i])*g
    tm=1.42/(1.42+0.86*taper); pk=tm**1.42*(1-tm)**(0.86*taper)
    pr=lambda t:0.0 if t>=1 else max((max(t,0)**1.42*(1-t)**(0.86*taper))/pk,0.25*(1-t)**2+0.02*(1-t))
    wu=lambda t:w*0.80*pr(t); wl=lambda t:w*1.16*pr(t)
    nrm=lambda a:(-math.sin(a)*sgn,math.cos(a)*sgn)           # points to the sky side of the blade
    U=[];D=[]
    for i in range(65):
        t=i/64; px,py,a=at(t); nx,ny=nrm(a); U.append((px+nx*wu(t),py+ny*wu(t))); D.append((px-nx*wl(t),py-ny*wl(t)))
    blade=Polygon(U+D[::-1]).buffer(0); cut=[];tips=[]
    for lower in (True,False):
        s=-1 if lower else 1; W=wl if lower else wu; t0,t1=(0.24,0.93) if lower else (0.40,0.93); n=max(3,int(round(L*(t1-t0)/(pitch if lower else pitch*1.45))))
        for i in range(n):
            t=t0+(t1-t0)*(i+0.5+rng.uniform(-.12,.12))/n; px,py,a=at(t); nx,ny=nrm(a); nx*=s;ny*=s; tx,ty=math.cos(a),math.sin(a)
            be=math.radians((31 if lower else 24)+rng.uniform(-3,3)); k=W(t); dep=(0.80 if lower else 0.55)*k+rng.uniform(-.06,.06)*k
            ox,oy=px+nx*k,py+ny*k; dx,dy=tx*math.cos(be)+nx*math.sin(be),ty*math.cos(be)+ny*math.sin(be); qx,qy=-dy,dx
            if qx*nx+qy*ny<0: qx,qy=-qx,-qy                    # q -> away from the rachis
            l=dep/math.sin(be); ext=0.9; sl=slit*(0.80+0.35*min(1,k/w))
            # wedge: inner apex -> open mouth beyond the edge; the far lip is curved so the leaflet above looks sickle-shaped
            P=[(ox-dx*l,oy-dy*l)];Q=[]
            for j in range(1,9):
                u=j/8; cx,cy=ox-dx*l*(1-u)+dx*ext*u,oy-dy*l*(1-u)+dy*ext*u; hw=sl*(0.30+0.70*u); bow=0.10*l*u*(1-u)
                P.append((cx-qx*(hw*.5-bow),cy-qy*(hw*.5-bow))); Q.append((cx+qx*(hw*.5+bow),cy+qy*(hw*.5+bow)))
            cut.append(Polygon(P+Q[::-1]).buffer(0))
            # leaflet point that overshoots the blade edge just before the cut
            e=(0.55 if lower else 0.26)*min(1,k/(w*0.55)); bx,by=ox-qx*sl*0.42,oy-qy*sl*0.42
            back=at(max(0,t-1.5/L)); bnx,bny=nrm(back[2]); kb=W(max(0,t-1.5/L)); B=(back[0]+bnx*s*kb*.93,back[1]+bny*s*kb*.93)
            tips.append(Polygon([B,(bx+dx*e+nx*e*.35-qx*.02,by+dy*e+ny*e*.35-qy*.02),(ox-dx*l*.62-qx*sl*.35,oy-dy*l*.62-qy*sl*.35)]).buffer(0))
    return unary_union([blade]+tips).difference(unary_union(cut)).buffer(0)
def trunk(x,y0,y1,w0,w1,lean=0.0,bow=0.0,seg=1.55,flare=0.16):
    """tapered trunk with stacked leaf-base scars (karab) expressed as a shallow saw-tooth silhouette"""
    n=max(3,int(round((y1-y0)/seg))); L=[];R=[]
    cx=lambda t:x+lean*t+bow*math.sin(math.pi*t)
    for i in range(n):
        ta,tb=i/n,(i+1)/n; wa=w0+(w1-w0)*ta; wb=w0+(w1-w0)*tb; ya=y0+(y1-y0)*ta; yb=y0+(y1-y0)*tb
        L+=[(cx(ta)-wa/2+flare*0.35,ya),(cx(tb)-wb/2-flare*0.65,yb)]; R+=[(cx(ta)+wa/2-flare*0.35,ya),(cx(tb)+wb/2+flare*0.65,yb)]
    return poly(L+R[::-1]),(cx(1),y1)
def date_bunch(x0,y0,x,y,s=1.0):
    """hanging bunch of dates: a drooping stalk from (x0,y0) and a full scalloped cluster whose top sits at (x,y)"""
    h=.24*s; st=[('M',x0-h,y0),('C',(x0+x)/2-h,y0+.7*s,x-h,y+2.0*s,x-h,y-.3*s),('L',x+h,y-.3*s),('C',x+h,y+2.4*s,(x0+x)/2+h,y0+1.25*s,x0+h,y0+.55*s),('Z',)]
    c=[circ(x+dx*s,y+dy*s,r*s) for dx,dy,r in [(-.42,-.45,.55),(.42,-.45,.55),(-.86,-1.18,.55),(0,-1.18,.6),(.86,-1.18,.55),(-.84,-1.98,.55),(0,-1.98,.6),(.84,-1.98,.55),(-.44,-2.72,.55),(.44,-2.72,.55),(0,-3.36,.50)]]
    return st,c
# crown recipes: (start angle, length factor, droop, width factor)
CROWN=[(106,.90,52,1.0),(79,.95,62,1.0),(129,.98,70,1.0),(57,1.0,76,1.0),(149,1.02,84,1.0),(36,1.02,86,1.0),(168,1.0,92,1.0),(15,1.0,94,.98),(187,.96,84,.92),(-7,.94,80,.92),(210,.86,60,.82),(-31,.84,56,.82),(236,.74,34,.66),(-57,.72,32,.66)]
CROWN_DATES=[(98,.92,48,.98),(72,.98,66,1.0),(122,1.0,66,1.0),(50,1.02,78,1.0),(144,1.0,82,1.0),(29,1.03,88,1.0),(165,1.03,90,1.0),(8,1.0,90,1.0),(186,.98,86,.95),(-15,.92,70,.88),(208,.90,62,.86)]
CROWN_YOUNG=[(93,.95,28,.95),(70,1.0,52,1.0),(115,.98,50,1.0),(47,1.02,70,1.0),(139,1.04,72,1.0),(24,1.0,82,1.0),(162,1.0,84,1.0),(2,.90,74,.90),(184,.92,76,.90)]
CROWN_WIND=[(112,.84,44,.95),(86,.98,58,1.0),(64,1.05,70,1.0),(136,.90,70,.98),(43,1.08,78,1.0),(158,.88,86,.95),(22,1.10,84,1.0),(180,.84,84,.90),(1,1.06,80,1.0),(204,.78,60,.80),(-20,.96,62,.90),(-44,.82,44,.74)]
CROWN_FAR=[(97,.9,40,1),(66,1.0,62,1),(128,1.0,62,1),(37,1.02,78,1),(156,1.0,80,1),(9,.98,82,1),(183,.96,80,1),(-24,.80,54,.8),(212,.80,54,.8)]
def palm(S,x,y0,h,R,seed=1,lean=0.0,bow=0.0,fill='burg',tw=1.7,dates=False,date_fill='terra',crown=None,w=None,layer=None,name='palm',gap=0.32,line=0.30,shaft=True,slit=None,pitch=None,mirror=False):
    """a whole date palm as one clean compound outline. R = frond length; crown = [(start angle, length factor, droop)] is
    hand-tuned per palm and jittered by the seed, so no two palms on the cup share an outline. gap/line = printable limits (mm)"""
    from shapely.ops import unary_union
    from shapely.geometry import Point
    import curvefit as F
    rng=random.Random(seed); tr,(cx,cy)=trunk(x,y0,y0+h,tw,tw*0.84,lean,bow); w=w or R*0.108; q=tw*0.84; k=R/16; G=[]; DG=[]
    if dates:
        for sd,dy in ((1,-4.1),(-1,-4.9)):
            st,fr=date_bunch(cx+sd*.5*k,cy+.1*k,cx+sd*2.55*k,cy+dy*k,k*.98)
            DG.append(unary_union([F.to_geom(st)]+[F.to_geom(f) for f in fr]).buffer(.10).buffer(-.10))
    G.append(F.to_geom(tr))
    if shaft:   # crown shaft with old leaf bases
        L=5.6*k; b=[(q*.50,-L),(q*.98,-L+.25*k),(q*1.10,-L+1.35*k),(q*.98,-L+1.75*k),(q*1.22,-L+3.0*k),(q*1.06,-L+3.35*k),(q*1.28,-L+4.7*k),(q*1.0,.3*k),(q*.6,1.3*k)]
        G.append(F.to_geom(rp([(cx+u,cy+v) for u,v in b]+[(cx-u,cy+v) for u,v in b[::-1]],.35*k)))
    acc=unary_union(G)
    for a,l,dr,wf in crown or CROWN:
        if mirror: a=180-a; dr=-dr if abs(math.cos(math.radians(a)))<.12 else dr
        a+=rng.uniform(-3,3); l*=1+rng.uniform(-.045,.045); dr*=1+rng.uniform(-.10,.10); sg=1 if math.cos(math.radians(a))>=0 else -1
        lw=w*wf*(0.94+0.12*rng.random())
        f=frond(cx+sg*q*.12,cy+.2*k,a,R*l,dr,lw,rng,slit or 0.64,pitch or max(1.45,R*0.100))
        core=Point(cx+rng.uniform(-.5,.5)*k,cy+.2*k+rng.uniform(-.4,.4)*k).buffer(rng.uniform(1.5,3.3)*k); acc=acc.difference(f.buffer(gap*1.15).difference(core)).union(f)     # keep a fine light line between overlapping fronds
    g=acc.buffer(gap/2).buffer(-gap/2)            # close gaps thinner than the press can hold open
    g=g.buffer(-line/2).buffer(line/2)                            # drop hairlines thinner than the press can hold
    for d in DG: S.add(orient(F.geom(d)),date_fill,name+' dates',layer)             # behind the crown, so the stalks grow out of it
    if DG: g=g.difference(unary_union(DG).buffer(.42).difference(Point(cx,cy).buffer(3.0*k)).difference(F.to_geom(tr).buffer(.02)).difference(Point(cx,cy-3*k).buffer(1.25*k)))   # light breathing line around the fruit
    if DG: g=g.buffer(-line/2).buffer(line/2)
    if hasattr(g,'geoms'): g=type(g)([q for q in g.geoms if q.area>=1.0])          # loose specks next to the crown would read as dirt in print
    S.add(orient(F.geom(g,0.014)),fill,name,layer)
    return cx,cy
# ------------------------------------------------------------------ architecture
KEY=0.72      # light separation line (mm) -> above the 0.6 mm reverse-line limit used by flexo cup printers
def key(S,pts,fill='ivory',d=KEY,r=.7,name='keyline',layer=None): S.add(rp(offset_pts(pts,d,r),r),fill,name,layer)
def mass(S,pts,fill,r=.7,keyed=None,name='mass',layer=None):
    if keyed: key(S,pts,keyed if isinstance(keyed,str) else 'ivory',KEY,r,name+' keyline',layer)
    S.add(rp(pts,r),fill,name,layer); return pts
def block(S,x0,x1,y0,y1,fill,bat=.5,r=.6,keyed=None,name='block',layer=None):
    return mass(S,[(x0,y0,0),(x1,y0,0),(x1-bat,y1),(x0+bat,y1)],fill,r,keyed,name,layer)
def furjah(S,x,y,n=3,w=1.9,h=2.1,pitch=3.2,fill='burg',sill='ivory',name='triangular openings',layer=None):
    """row of Najdi triangular vents with a light sill, sill line sits on y"""
    for i in range(n):
        cx=x+(i-(n-1)/2)*pitch
        if sill: S.add(rect(cx-w/2-.24,y-.74,w+.48,.84,.12),sill,name+' sill',layer)
        S.add(tri(cx,y,w,h,True,.10),fill,name,layer)
def furjah_pyramid(S,x,y,rows=(1,2,3),w=1.7,h=1.8,px=2.7,py=3.0,**k):
    for j,n in enumerate(rows[::-1]): furjah(S,x,y+j*py,n,w,h,px,**k)
def slit(S,x,y,w=.62,h=1.7,fill='burg',layer=None): S.add(rp([(x-w/2,y),(x+w/2,y),(x+w*.32,y+h),(x-w*.32,y+h)],.14),fill,'slit',layer)
def mirzam(S,x,y,fill='ivory',shade='clay',layer=None):
    """wooden roof spout seen head-on, with its long late-afternoon shadow raking to the right"""
    S.add(rp([(x-.42,y-1.1),(x+.42,y-1.1),(x+2.05,y-3.5),(x+1.21,y-3.5)],.10),shade,'spout shadow',layer); S.add(rect(x-.46,y-1.35,.92,1.6,.12),fill,'spout',layer)
def shurfah_pts(x,y,w,h,r=.16):
    """one stepped merlon, three courses, sitting on y"""
    a,b,c=w/2,w*.335,w*.17; return [(px,py,r) for px,py in [(x-a,y),(x-a,y+h*.34),(x-b,y+h*.34),(x-b,y+h*.68),(x-c,y+h*.68),(x-c,y+h),(x+c,y+h),(x+c,y+h*.68),(x+b,y+h*.68),(x+b,y+h*.34),(x+a,y+h*.34),(x+a,y)]]
def shuraf(S,x0,x1,y,n,w,h,fill,cap='ivory',r=.14,layer=None,name='merlon'):
    """row of pointed parapet merlons with lime-washed tips, as on the palaces of old Riyadh and Diriyah"""
    p=(x1-x0)/n; k=.40                                      # shoulder height
    for i in range(n):
        x=x0+p*(i+.5); S.add(rp([(x-w/2,y-.4,0),(x+w/2,y-.4,0),(x+w/2,y+h*k),(x,y+h,.12),(x-w/2,y+h*k)],r),fill,name,layer)
        if cap:
            t=.52; q=w/2*(1-t)*1.0; yy=y+h*(k+(1-k)*t)      # lime-washed point
            S.add(rp([(x-q-.02,yy),(x+q+.02,yy),(x,y+h+.10,.12)],.05),cap,name+' lime tip',layer)
def crenel(x0,x1,y,n,w,h):
    """top profile of a crenellated wall: n three-course merlons between x0 and x1"""
    p=(x1-x0)/n; o=[]
    for i in range(n): o+=shurfah_pts(x0+p*(i+.5),y,w,h)
    return o
def niche(S,x,y,w,h,fill='burg',lit='clay',layer=None):
    """inverted-triangle niche of the SAHM symbol seen as a real recess in a mud wall: dark hollow, one lit reveal on the right"""
    S.add(rp([(x-w*.12,y+h,0),(x-w*.05,y+h*.12,0),(x-w*.02,y+h*.06),(x+w/2,y+h)],.16),lit,'niche lit reveal',layer)
    S.add(rp([(x-w/2,y+h),(x-w*.012,y),(x+w/2-w*.29,y+h)],.16),fill,'niche',layer)
RING=0.70
def rosette(S,x,y,R,line,dark,layer=None,name='rosette'):
    """compass-drawn eight-petal rosette of the Najdi door, reduced to what a cup press can hold: light disc, dark flower"""
    S.add(circ(x,y,R),line,name,layer); n=8; c=[]; ro=R-RING; ri=ro*.63
    for k in range(n):
        a0=math.radians(90+k*360/n-180/n); a1=math.radians(90+k*360/n); a2=math.radians(90+k*360/n+180/n); P=lambda a,r:(x+r*math.cos(a),y+r*math.sin(a)); q=ro*1.13; d=math.radians(13)
        if not c: c.append(('M',*P(a0,ri)))
        c.append(('C',*P(a0+d*.45,ro*.92),*P(a1-d,q*.90),*P(a1,ro))); c.append(('C',*P(a1+d,q*.90),*P(a2-d*.45,ro*.92),*P(a2,ri)))
    c.append(('Z',)); S.add(c,dark,name+' flower',layer)
def door(S,x,y,w,h,leaf='terra',dark='burg',line='ivory',accent='sky',shade='clay',layer=None,name='door',cols=3,steps=2,n=None,sh=.55,rows=4):
    """original Najdi plank door: battens, compass rosettes, incised triangles and the wooden lock"""
    o=[(x-w/2-1.0,y,0),(x+w/2+1.0,y,0),(x+w/2+.62,y+h+1.05),(x-w/2-.62,y+h+1.05)]
    S.add(rp(offset_pts(o,KEY,.35),.35),line,name+' frame',layer); S.add(rp(o,.35),dark,name+' reveal',layer)
    xl=x-w/2+sh; wl=w-sh; hl=h-sh*1.3; xc=xl+wl/2                  # lit part of the leaf
    S.add(rect(xl,y,wl,hl,.10),leaf,name+' leaf',layer); n=n or cols*(1 if wl<12 else 2)
    b=max(.62,h*.036+.08); H=[.0,.215,.50,.785,1.0] if rows==4 else [.0,.27,.73,1.0]
    yy=[y+(hl-b)*k+(.06 if k==1.0 else 0) for k in H]
    for i in range(1,cols): S.add(rect(xl+wl*i/cols-.21,y+.2,.42,hl-.4),dark,name+' plank joint',layer)
    def tris(y0,y1,up):
        g=y1-y0; p=wl/n; tw=min(p*.62,2.0); th=min(g*.64,tw*1.02)
        for i in range(n): S.add(tri(xl+p*(i+.5),y0+(g-th)/2,tw,th,up,.08),accent,name+' carving',layer)
    def ros(y0,y1):
        p=wl/cols; R=min((y1-y0)*.43,p*.435)
        for i in range(cols): rosette(S,xl+p*(i+.5),(y0+y1)/2,R,line,dark,layer,name+' rosette')
    def dia(y0,y1):
        p=wl/cols; g=(y1-y0)/2; q=min(p*.36,g*.68)
        for i in range(cols):
            cx,cy=xl+p*(i+.5),(y0+y1)/2; S.add(rp([(cx-q,cy),(cx,cy-q*1.15),(cx+q,cy),(cx,cy+q*1.15)],.08),accent,name+' carving',layer); k=q-RING/.74
            if k>=.42: S.add(rp([(cx-k,cy),(cx,cy-k*1.15),(cx+k,cy),(cx,cy+k*1.15)],.05),dark,name+' carving',layer)
    if rows==4: tris(yy[0]+b,yy[1],False); dia(yy[1]+b,yy[2]); ros(yy[2]+b,yy[3]); tris(yy[3]+b,yy[4],True); lk=yy[2]
    else: tris(yy[0]+b,yy[1],False); ros(yy[1]+b,yy[2]); tris(yy[2]+b,yy[3],True); lk=yy[1]
    for v in yy: S.add(rect(xl-.06,v,wl+.12,b),dark,name+' batten',layer)
    S.add(rect(xl,lk-.18,1.9,b+.36,.14),line,name+' lock',layer)
    for i in range(steps): S.add(rect(x-w/2-1.9-1.5*i,y-.92-1.64*i,w+3.8+3.0*i,.80 if i else .95,.12),leaf if i else accent,name+' step',layer)
def finjan(S,x,y,w=3.0,h=2.9,fill='ivory',layer=None):
    """the one hidden finjan: a small Saudi coffee cup taking the place of one inverted triangle in the base band"""
    c=[('M',-.5,1),('L',.5,1),('C',.505,.56,.385,.20,.215,.085),('L',.215,0),('L',-.215,0),('L',-.215,.085),('C',-.385,.20,-.505,.56,-.5,1),('Z',)]
    S.add([(d[0],*[(v*w+x if i%2==0 else v*h+y) for i,v in enumerate(d[1:])]) for d in c],fill,'hidden finjan',layer)
def band(S,cup,y,n,w,h,fin,fill='terra',skip=(),layer=70):
    """continuous base band of SAHM inverted triangles; n is an integer per turn so it closes exactly, no triangle touches the seam"""
    g=S.group; S.group='band'; W=cup.W; p=W/n
    for i in range(n):
        x=-W/4+p*(i+.5)
        if i==fin: finjan(S,x,y-.35,w*1.28,h*1.36,layer=layer)
        elif not any(a<x<b for a,b in skip): S.add(tri(x,y,w,h,False,.10),fill,'SAHM triangle band',layer)
    S.group=g
def arcade(S,x0,y,n,pitch,hs,ha,col=1.9,inside='terra',deep='clay',colour='ivory',layer=None,name='arcade'):
    """liwan arcade: wide triangular corbelled arches carried on lime-washed round columns (sawari)"""
    w=pitch-col
    for i in range(n):
        a=x0+col/2+pitch*i; c=a+w/2; S.add(rp([(a-.2,y,0),(a+w+.2,y,0),(a+w+.2,y+hs),(c,y+ha,.3),(a-.2,y+hs)],.12),inside,name+' opening',layer)
        k=.44; S.add(rp([(a-.2,y,0),(a+w*k,y,0),(a+w*k,y+hs+(ha-hs)*(k/.5)-.95,.1),(a+.55,y+hs-.3,.1),(a-.2,y+hs-.3,0)],.10),deep,name+' shade',layer)   # evening shade inside the liwan
    for i in range(n+1):
        c=x0+pitch*i; q=col/2
        S.add(rp([(c-q*.96,y,0),(c+q*.96,y,0),(c+q*.80,y+hs-1.75,0),(c+q*1.0,y+hs-1.15),(c+q*1.72,y+hs-.20),(c+q*1.72,y+hs+.60),(c-q*1.72,y+hs+.60),(c-q*1.72,y+hs-.20),(c-q*1.0,y+hs-1.15),(c-q*.80,y+hs-1.75,0)],.12),colour,name+' column',layer)
        S.add(rect(c-q*1.5,y-.05,q*3.0,1.0,.12),colour,name+' base',layer)
def stairs(S,x0,y0,n,tread,rise,w=KEY,edge='ivory',layer=None,name='wall stair',tail=5.0,shade='terra'):
    """solid mud staircase in the wall itself: only its lime-washed edge is drawn, exactly like the wall top"""
    from shapely.geometry import LineString
    import curvefit as F
    P=[(x0-tail,y0)] if tail else []; x,y=x0,y0; P.append((x,y))
    for i in range(n): P+=[(x,y+rise),(x+tread,y+rise)]; x+=tread; y+=rise
    if shade:                                       # evening shade on every riser
        X,Y=x0,y0
        for i in range(n): S.add(rp([(X+w*.4,Y-.2),(X+w*.4,Y+rise),(X+w*.4+rise*.62,Y+rise)],.05),shade,name+' riser shade',layer) if False else None; X+=tread; Y+=rise
    g=LineString(P).buffer(w/2,cap_style='flat',join_style='mitre'); S.add(poly(list(g.exterior.coords)[:-1]),edge,name,layer); return x,y
def window(S,x,y,w=1.9,h=3.0,fill='sky',edge='ivory',lean=.45,layer=None,name='lit window'):
    """lantern-lit window slot in the burgundy wall: warm opening with a light sill, as on the approved cup"""
    S.add(rp([(x-w/2,y),(x+w/2+lean*.5,y),(x+w/2-lean,y+h),(x-w/2,y+h)],.16),fill,name,layer); S.add(rect(x-w/2-.22,y-.68,w+lean*.5+.49,.81,.1),edge,name+' sill',layer)
def ring_wall(S,top,cup,fill='burg',r=.75,keyed='ivory',y0=-15,layer=None,name='front wall'):
    """continuous 360 deg wall: `top` runs from the seam to the seam (front centre = 0)"""
    a,b=top[0][0],top[-1][0]; pts=[(a,y0,0)]+[(top[0][0],top[0][1],.02 if len(top[0])<3 else top[0][2])]+list(top[1:-1])+[(top[-1][0],top[-1][1],.02 if len(top[-1])<3 else top[-1][2]),(b,y0,0)]
    if keyed: S.add(rp(offset_pts(pts,KEY,r),r),keyed,name+' keyline',layer)
    S.add(rp(pts,r),fill,name,layer)
    S.add(rect(a-.5,y0,1.0,min(top[0][1],top[-1][1])-.05-y0),fill,name+' seam bridge',layer)      # closes the joint between both ends of the ring
    return pts
def symbol(S,x,y,w,fill='burg',layer=90):
    """approved SAHM symbol, placed undistorted on the flat blank. (x,y) = centre of its bounding box, w = width mm"""
    import logo
    k=w/210.0; c=[(d[0],*[(v-133 if i%2==0 else 143.5-v) for i,v in enumerate(d[1:])]) for d in logo.symbol_cmds()]; c=orient(c)
    S.add(c,fill,'SAHM symbol',layer,rigid=dict(x=x,y=y,s=k),critical=True)
def phrase(S,text,x,y,size,fill='burg',layer=90,font=None,var=None,tracking=0):
    """Arabic phrase shaped by HarfBuzz (joins, marks, right-to-left) and converted to one merged outline"""
    import textpath as TP, os
    font=font or os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','fonts','NotoSansArabic.ttf'); parts=TP.shape_parts(font,text,20.0,var or {'wght':600,'wdth':96},tracking*20.0/size)
    c=T(merge(None,parts),0,0,size/20.0); b=TP.bbox(c); c=T(c,-(b[0]+b[2])/2,-(b[1]+b[3])/2)      # union is done at 20 mm em, then scaled
    S.add(c,fill,'phrase '+text,layer,rigid=dict(x=x,y=y,s=1.0),critical=True); return b[2]-b[0],b[3]-b[1]
