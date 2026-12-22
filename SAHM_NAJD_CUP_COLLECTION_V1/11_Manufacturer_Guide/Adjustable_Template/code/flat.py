"""Panorama scene -> flat conical blank (true developed shape of the cup wall), plus every technical line.
Flat coordinates: millimetres, origin at the cone apex, y up. Page coordinates: millimetres, origin top-left, y down."""
import math, numpy as np
import curvefit as F, textpath as TP, os
from najd import T, rp, circ, rect, orient, tri
from cupgeo import Cup, SIZES, BLEED, SAFE, SEAM_OVERLAP, SEAM_CLEAR, CURL, SKIRT, LID_COVER
HERE=os.path.dirname(os.path.abspath(__file__)); FONT_LAT=os.path.join(HERE,'..','fonts','Nunito.ttf'); FONT_AR=os.path.join(HERE,'..','fonts','NotoSansArabic.ttf')
LAYERS=[(10,'SUN','الشمس (ورق بلا حبر)'),(20,'HORIZON','أفق طويق'),(30,'VILLAGE','البيوت والأبراج'),(40,'LIT HOUSES','البيوت المضاءة'),(50,'PALMS','النخيل'),(60,'FRONT WALL','السور الأمامي'),(70,'BASE BAND','شريط المثلثات'),(90,'BRAND','الشعار والعبارة')]
def arc(r,a0,a1,n=None,first=True):
    """circular arc about the apex; angle measured from +y, clockwise positive (same as the panorama X direction)"""
    n=n or max(1,int(math.ceil(abs(a1-a0)/math.radians(9)))); d=(a1-a0)/n; k=4/3*math.tan(d/4)*r; o=[]
    P=lambda a:(r*math.sin(a),r*math.cos(a)); D=lambda a:(math.cos(a),-math.sin(a))
    if first: o.append(('M',*P(a0)))
    for i in range(n):
        a=a0+d*i; b=a+d; p,q=P(a),P(b); u,v=D(a),D(b); o.append(('C',p[0]+k*u[0],p[1]+k*u[1],q[0]-k*v[0],q[1]-k*v[1],*q))
    return o
class Flat:
    def __init__(s,key,scene=None,cup=None,flap=SEAM_OVERLAP,curl=CURL,skirt=SKIRT,margin=15.0,slug=17.0):
        import compose
        s.key=key; s.design=Cup(key); s.cup=cup or s.design; s.S=scene or compose.COMPOSE[key](s.design); s.k=s.cup.W/s.design.W      # k = uniform scale if the factory cup differs
        c=s.cup; s.flap,s.curl,s.skirt=flap,curl,skirt; s.R0=c.rb-skirt; s.R1=c.rt+curl; s.a0=s.phi(0); s.a1=s.phi(c.W+flap); s.margin=margin
        b=TP.bbox(s.bleed()); s.ox=margin-b[0]; s.oy=margin+b[3]; s.PW=b[2]-b[0]+2*margin; s.PH=b[3]-b[1]+2*margin+slug
    def phi(s,X): return (X-s.cup.W/2)/s.cup.rref
    # ------------------------------------------------------------------ mapping
    def _J(s,p,u,v):
        x,y=p; r=s.cup.rref; return ((y*u+x*v)/r,(-x*u+y*v)/r)
    def seg(s,p0,c1,c2,p1,out,tol,depth=0):
        f=s.cup.fwd; q0,q1=f(*p0),f(*p1); d0=s._J(q0,c1[0]-p0[0],c1[1]-p0[1]); d1=s._J(q1,p1[0]-c2[0],p1[1]-c2[1]); a=(q0[0]+d0[0],q0[1]+d0[1]); b=(q1[0]-d1[0],q1[1]-d1[1]); e=0
        for t in(.2,.5,.8):
            m=1-t; B=lambda A,i:m**3*A[0][i]+3*m*m*t*A[1][i]+3*m*t*t*A[2][i]+t**3*A[3][i]; w=f(B((p0,c1,c2,p1),0),B((p0,c1,c2,p1),1)); e=max(e,math.hypot(B((q0,a,b,q1),0)-w[0],B((q0,a,b,q1),1)-w[1]))
        if e>tol and depth<8:
            l=lambda A,B:((A[0]+B[0])/2,(A[1]+B[1])/2); m1,m2,m3=l(p0,c1),l(c1,c2),l(c2,p1); n1,n2=l(m1,m2),l(m2,m3); k=l(n1,n2); s.seg(p0,m1,n1,k,out,tol,depth+1); s.seg(k,n2,m3,p1,out,tol,depth+1); return
        L=math.hypot(q1[0]-q0[0],q1[1]-q0[1]) or 1e-12; dev=max(abs((a[0]-q0[0])*(q1[1]-q0[1])-(a[1]-q0[1])*(q1[0]-q0[0])),abs((b[0]-q0[0])*(q1[1]-q0[1])-(b[1]-q0[1])*(q1[0]-q0[0])))/L
        out.append(('L',*q1) if dev<4e-4 else ('C',*a,*b,*q1))
    def map(s,c,dx=0.0,tol=.0015):
        """map a panorama path (local x, 0 = front centre) to the flat blank"""
        k=s.k; X0=s.cup.W/4+dx; g=lambda x,y:(x*k+X0,y*k); o=[]; cur=None
        for d in c:
            if d[0]=='M': cur=g(*d[1:3]); st=cur; o.append(('M',*s.cup.fwd(*cur)))
            elif d[0]=='L':
                p=g(*d[1:3]); l=lambda t:(cur[0]+(p[0]-cur[0])*t,cur[1]+(p[1]-cur[1])*t)
                if math.dist(cur,p)>1e-9: s.seg(cur,l(1/3),l(2/3),p,o,tol)
                cur=p
            elif d[0]=='C': a,b,p=g(*d[1:3]),g(*d[3:5]),g(*d[5:7]); s.seg(cur,a,b,p,o,tol); cur=p
            else:
                if math.dist(cur,st)>1e-6: l=lambda t:(cur[0]+(st[0]-cur[0])*t,cur[1]+(st[1]-cur[1])*t); s.seg(cur,l(1/3),l(2/3),st,o,tol)
                o.append(('Z',)); cur=st
        return o
    def rigid(s,it,dx=0.0):
        """place logo / phrase / sun with a pure rotation + translation (exactly undistorted on the blank)"""
        r=it['rigid']; k=s.k; X=r['x']*k+s.cup.W/4+dx; R=s.cup.r_of_Y(r['y']*k); p=s.phi(X); ca,sa=math.cos(p),math.sin(p); cx,cy=R*sa,R*ca; q=r['s']*k; o=[]
        for d in it['c']:
            v=d[1:]; w=[]
            for i in range(0,len(v),2): w+=[cx+v[i]*q*ca+v[i+1]*q*sa,cy-v[i]*q*sa+v[i+1]*q*ca]
            o.append((d[0],*w))
        return o
    def items(s,fills=None):
        """all visible objects in paint order, already on the blank, with wrap copies for the glue flap and the bleed"""
        out=[]; W=s.cup.W; lo,hi=-BLEED-1,W+s.flap+BLEED+1
        for it in s.S.ordered():
            if it['rigid']: b=TP.bbox(it['c']); q=it['rigid']['s']*s.k; xa,xb=it['rigid']['x']*s.k+b[0]*q,it['rigid']['x']*s.k+b[2]*q
            else: b=TP.bbox(it['c']); xa,xb=b[0]*s.k,b[2]*s.k
            for w in(-1,0,1):
                if xb+W/4+w*W<lo or xa+W/4+w*W>hi: continue
                c=s.rigid(it,w*W) if it['rigid'] else s.map(it['c'],w*W); out.append(dict(it,c=c,wrap=w,fill=(fills or (lambda i:i['fill']))(it)))
        return out
    def panorama_items(s,fills=None):
        """straight illustration (not for wrapping): logo, phrase and sun are placed undistorted"""
        out=[]; W=s.design.W
        for it in s.S.ordered():
            if it['rigid']: r=it['rigid']; c=T(it['c'],r['x'],r['y'],r['s'])
            else: c=it['c']
            b=TP.bbox(c)
            for w in(-1,0,1):
                if b[2]+W/4+w*W<0 or b[0]+W/4+w*W>W: continue
                out.append(dict(it,c=T(c,W/4+w*W,0),wrap=w,fill=(fills or (lambda i:i['fill']))(it)))
        return out
    # ------------------------------------------------------------------ technical outlines (flat coords)
    def outline(s,R0,R1,a0,a1): return arc(R1,a0,a1)+[('L',R0*math.sin(a1),R0*math.cos(a1))]+arc(R0,a1,a0,first=False)+[('Z',)]
    def trim(s): return s.outline(s.R0,s.R1,s.a0,s.a1)
    def bleed(s,b=BLEED):
        """trim offset by b on every side: concentric arcs, side edges parallel to the trimmed edges"""
        R0,R1=s.R0-b,s.R1+b; d=lambda R:math.asin(b/R); o=arc(R1,s.a0-d(R1),s.a1+d(R1)); a=s.a1+d(R0); o.append(('L',R0*math.sin(a),R0*math.cos(a))); return o+arc(R0,s.a1+d(R0),s.a0-d(R0),first=False)+[('Z',)]
    def zone(s,X0,X1,Y0,Y1): c=s.cup; return s.outline(c.r_of_Y(Y0),c.r_of_Y(Y1),s.phi(X0),s.phi(X1))
    def line_r(s,r,a0=None,a1=None): return arc(r,s.a0 if a0 is None else a0,s.a1 if a1 is None else a1)
    def tech(s):
        """[(layer id, english, arabic, kind, path)]; kind = line style"""
        c=s.cup; W,H=c.W,c.Hp; T_=[]
        T_.append(('TRIM','Trim / cut line','خط القص','trim',s.trim())); T_.append(('BLEED','Bleed 3 mm','البليد ٣ مم','bleed',s.bleed()))
        T_.append(('SAFE','Safe area 5 mm','منطقة الأمان ٥ مم','safe',s.zone(SEAM_CLEAR,W-SEAM_CLEAR,SAFE,H-SAFE)))
        T_.append(('GLUE','Glue seam / underlap','منطقة اللصق','glue',s.outline(s.R0,s.R1,s.phi(W),s.a1)))
        T_.append(('RIM','Rim roll starts','بداية لفة الحافة','fold',s.line_r(c.rt))); T_.append(('BASE','Base edge / skirt fold','حافة القاعدة','fold',s.line_r(c.rb)))
        T_.append(('LID','Lid skirt covers above this line','حد تغطية الغطاء','lid',s.line_r(c.r_of_Y(H-LID_COVER),s.phi(0),s.phi(W))))
        return T_
    def ticks(s):
        c=s.cup; o=[]
        for deg in(0,90,180,270):
            X=c.W/4+deg/360*c.W; X=X if X<=c.W+1e-6 else X-c.W; a=s.phi(X); r0,r1=s.R1+BLEED+1.2,s.R1+BLEED+4.6; o.append((deg,[('M',r0*math.sin(a),r0*math.cos(a)),('L',r1*math.sin(a),r1*math.cos(a))],a,r1))
        return o
    def label(s,text,size,x,y,rot=0.0,anchor='m',ar=False,wght=700):
        """outlined annotation text in page coords (y down); rot in degrees clockwise"""
        c,adv=TP.shape(FONT_AR if ar else FONT_LAT,text,size,{'wght':wght,'wdth':100} if ar else {'wght':wght}); dx={'m':-adv/2,'l':0,'r':-adv}[anchor]; ca,sa=math.cos(math.radians(rot)),math.sin(math.radians(rot)); o=[]
        for d in c:
            v=d[1:]; w=[]
            for i in range(0,len(v),2): lx,ly=v[i]+dx,-v[i+1]; w+=[x+lx*ca-ly*sa,y+lx*sa+ly*ca]
            o.append((d[0],*w))
        return o
    def page(s,c): return [(d[0],*[(v+s.ox if i%2==0 else s.oy-v) for i,v in enumerate(d[1:])]) for d in c]
    def report(s):
        c=s.cup; return dict(size=s.key,provisional=True,rim_od=c.rim,base_od=c.base,height=c.H,rim_roll=c.roll,board=c.t,half_angle_deg=round(math.degrees(c.alpha),4),R_base_edge=round(c.rb,3),R_rim_start=round(c.rt,3),R_trim_inner=round(s.R0,3),R_trim_outer=round(s.R1,3),sweep_visible_deg=round(math.degrees(c.theta),4),sweep_blank_deg=round(math.degrees(s.a1-s.a0),4),glue_underlap=s.flap,rim_curl_allowance=s.curl,base_skirt=s.skirt,brim_ml=round(c.brim_ml()))
