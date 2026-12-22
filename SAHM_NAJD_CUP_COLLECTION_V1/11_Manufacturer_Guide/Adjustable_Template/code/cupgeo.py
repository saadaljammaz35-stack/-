"""SAHM cup geometry: conical frustum <-> flat blank (annular sector) <-> conformal drawing panorama.
All lengths in millimetres. Provisional dimensions -- replace SIZES with the manufacturer's drawing."""
import math
SIZES={ # rim = outer Ø of rolled rim, base = outer Ø at base edge, H = overall height, roll = rim roll Ø, t = board calliper
 '4oz' :dict(oz=4 ,ml=118,rim=62.0,base=45.0,H=62.0 ,roll=3.0,t=0.30,drink_ar='إسبريسو',drink_en='Espresso'),
 '6oz' :dict(oz=6 ,ml=177,rim=72.0,base=52.0,H=79.0 ,roll=3.1,t=0.32,drink_ar='فلات وايت',drink_en='Flat White'),
 '8oz' :dict(oz=8 ,ml=237,rim=80.0,base=56.0,H=93.0 ,roll=3.2,t=0.33,drink_ar='كابتشينو',drink_en='Cappuccino'),
 '12oz':dict(oz=12,ml=355,rim=90.0,base=60.0,H=111.0,roll=3.4,t=0.35,drink_ar='لاتيه',drink_en='Latte'),
 '16oz':dict(oz=16,ml=473,rim=90.0,base=60.0,H=135.0,roll=3.4,t=0.36,drink_ar='قهوة كبيرة',drink_en='Large Coffee'),
}
BLEED=3.0; SAFE=5.0; SEAM_OVERLAP=7.0; SEAM_CLEAR=8.0; CURL=14.0; SKIRT=7.0; LID_COVER=7.0
class Cup:
    def __init__(s,key,**ov):
        d=dict(SIZES[key]); d.update(ov); s.key=key; s.__dict__.update(d)
        s.Rb=s.base/2; zc=s.H-s.roll/2; s.Rc=s.rim/2-s.roll+s.t     # outer wall radius at roll centre height
        s.tan=(s.Rc-s.Rb)/zc; s.alpha=math.atan(s.tan); s.sin=math.sin(s.alpha); s.cos=math.cos(s.alpha)
        s.zv=s.H-s.roll                                             # visible top edge = underside of the rolled rim
        s.Rv=s.R(s.zv); s.rb=s.Rb/s.sin; s.rt=s.Rv/s.sin; s.theta=2*math.pi*s.sin
        s.slant=s.rt-s.rb; s.rref=(s.rt+s.rb)/2; s.W=s.rref*s.theta; s.Hp=s.rref*math.log(s.rt/s.rb)
    def R(s,z): return s.Rb+z*s.tan
    # conformal panorama (X right, Y up from base edge) -> flat blank (apex at origin, y up)
    def fwd(s,X,Y):
        r=s.rb*math.exp(Y/s.rref); p=(X-s.W/2)/s.rref; return r*math.sin(p),r*math.cos(p)
    def inv(s,x,y):
        r=math.hypot(x,y); p=math.atan2(x,y); return p*s.rref+s.W/2,s.rref*math.log(r/s.rb)
    def r_of_Y(s,Y): return s.rb*math.exp(Y/s.rref)
    def Y_of_r(s,r): return s.rref*math.log(r/s.rb)
    def Y_of_z(s,z): return s.Y_of_r(s.rb+z/s.cos)
    def z_of_Y(s,Y): return (s.r_of_Y(Y)-s.rb)*s.cos
    def scale(s,Y): return s.r_of_Y(Y)/s.rref
    # surface point in 3D for panorama coords. azimuth 0 = front centre
    def X_of_deg(s,deg): return (s.W/4+deg/360*s.W)%s.W        # front centre sits 1/4 from the left edge, so the seam is at 270 deg
    def deg_of_X(s,X): return ((X/s.W-0.25)*360)%360
    def brim_ml(s):
        t=s.t; r1=s.Rb-t; r2=s.R(s.H)-t; h=s.H-7.0; r1b=s.R(7.0)-t
        return math.pi*h/3*(r1b*r1b+r1b*r2+r2*r2)/1000
    def report(s): 
        return dict(size=s.key,rim=s.rim,base=s.base,H=s.H,half_angle=round(math.degrees(s.alpha),3),visible_top_dia=round(2*s.Rv,2),R_outer=round(s.rt,2),R_inner=round(s.rb,2),sweep_deg=round(math.degrees(s.theta),3),slant=round(s.slant,2),pan_W=round(s.W,2),pan_H=round(s.Hp,2),brim_ml=round(s.brim_ml()))
if __name__=='__main__':
    for k in SIZES: print(Cup(k).report())
    c=Cup('8oz')
    import random
    e=max(math.dist((X,Y),c.inv(*c.fwd(X,Y))) for X,Y in ((random.uniform(0,c.W),random.uniform(0,c.Hp)) for _ in range(2000)))
    print('round-trip error mm %.2e'%e)
