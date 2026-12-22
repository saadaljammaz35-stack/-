"""Colour data for the SAHM Najd collection: sRGB -> Lab D50, dE2000, and CMYK builds derived from the
published FOGRA39L characterisation data (coated offset). The builds are PROVISIONAL: cup board, ink set and
press are unknown until the supplier confirms them."""
import numpy as np, os, json, math
BRAND={ # approved palette (brief, section 04)
 'burg' :('#531522','Deep Burgundy','عنابي عميق'),
 'ivory':('#F6EFDF','Warm Ivory','عاجي دافئ'),
 'sand' :('#C9A47B','Desert Sand','رمل الصحراء'),
 'terra':('#A65D38','Terracotta','طين محروق'),
 'clay' :('#87422F','Clay Brown','بنّي طيني'),
 'light':('#E5C49A','Light Sand','رمل فاتح')}
ROLE={'sky':'light','light':'light','far':'sand','lit':'sand','sand':'sand','sun':'ivory','ivory':'ivory','terra':'terra','clay':'clay','burg':'burg'}
def rgb(h): h=h.lstrip('#'); return tuple(int(h[i:i+2],16) for i in(0,2,4))
_M=np.array([[0.4124564,0.3575761,0.1804375],[0.2126729,0.7151522,0.0721750],[0.0193339,0.1191920,0.9503041]])
_B=np.array([[1.0478112,0.0228866,-0.0501270],[0.0295424,0.9904844,-0.0170491],[-0.0092345,0.0150436,0.7521316]])
WP=np.array([0.96422,1.0,0.82521])
def lab(h):
    c=np.array(rgb(h) if isinstance(h,str) else h,float)/255; l=np.where(c<=0.04045,c/12.92,((c+0.055)/1.055)**2.4); x=_B@(_M@l)/WP
    f=np.where(x>0.008856,np.cbrt(x),(903.3*x+16)/116); return np.array([116*f[1]-16,500*(f[0]-f[1]),200*(f[1]-f[2])])
def de2000(a,b):
    L1,a1,b1=a;L2,a2,b2=b; C1=math.hypot(a1,b1);C2=math.hypot(a2,b2);Cm=(C1+C2)/2; G=.5*(1-math.sqrt(Cm**7/(Cm**7+25**7))); a1p=(1+G)*a1;a2p=(1+G)*a2
    C1p=math.hypot(a1p,b1);C2p=math.hypot(a2p,b2); h1=math.degrees(math.atan2(b1,a1p))%360; h2=math.degrees(math.atan2(b2,a2p))%360
    dL=L2-L1;dC=C2p-C1p; dh=h2-h1
    if C1p*C2p==0: dh=0
    elif dh>180: dh-=360
    elif dh<-180: dh+=360
    dH=2*math.sqrt(C1p*C2p)*math.sin(math.radians(dh/2)); Lm=(L1+L2)/2;Cmp=(C1p+C2p)/2
    if C1p*C2p==0: hm=h1+h2
    elif abs(h1-h2)<=180: hm=(h1+h2)/2
    else: hm=(h1+h2+360)/2 if h1+h2<360 else (h1+h2-360)/2
    T=1-.17*math.cos(math.radians(hm-30))+.24*math.cos(math.radians(2*hm))+.32*math.cos(math.radians(3*hm+6))-.20*math.cos(math.radians(4*hm-63))
    SL=1+.015*(Lm-50)**2/math.sqrt(20+(Lm-50)**2);SC=1+.045*Cmp;SH=1+.015*Cmp*T; RT=-2*math.sqrt(Cmp**7/(Cmp**7+25**7))*math.sin(math.radians(60*math.exp(-((hm-275)/25)**2)))
    return math.sqrt((dL/SL)**2+(dC/SC)**2+(dH/SH)**2+RT*(dC/SC)*(dH/SH))
def fogra39(path='/usr/share/color/icc/FOGRA39L.ti3'):
    D=[];go=False
    for l in open(path):
        if l.startswith('BEGIN_DATA') and 'FORMAT' not in l: go=True; continue
        if l.startswith('END_DATA') and 'FORMAT' not in l: break
        if go and l.strip(): v=l.split(); D.append([float(k) for k in v[1:5]]+[float(k) for k in v[8:11]])
    return np.array(D)
def builds(cache=None):
    if cache and os.path.exists(cache): return json.load(open(cache))
    from scipy.interpolate import RBFInterpolator
    from scipy.optimize import minimize
    D=fogra39(); _,ix=np.unique(D[:,:4],axis=0,return_index=True); D=D[ix]; f=RBFInterpolator(D[:,:4]/100,D[:,4:],kernel='cubic'); P=lambda c:f(np.clip(np.atleast_2d(c),0,1))[0]; o={}
    for k,(h,en,ar) in BRAND.items():
        t=lab(h); best=None
        for k0 in ((0,.1,.3,.55) if t[0]<45 else (0,.05)):
            for s in ((.1,.4,.5),(.3,.7,.7),(.5,.95,.7)):
                r=minimize(lambda c:de2000(P(c),t)+ 2.2*np.clip(c[0],0,1)+30*np.sum(np.clip(-c,0,None)+np.clip(c-1,0,None)),np.array([*s,k0]),method='Nelder-Mead',options=dict(maxiter=260,xatol=.002,fatol=.01)); c=np.clip(r.x,0,1)
                if best is None or r.fun<best[0]: best=(r.fun,c)
        q=np.round(best[1]*100)/100; q[q<.02]=0
        o[k]=dict(cmyk=[int(round(v*100)) for v in q],lab=[round(float(v),1) for v in t],pred=[round(float(v),1) for v in P(q)],dE=round(float(de2000(P(q),t)),2))
    if cache: json.dump(o,open(cache,'w'),indent=1)
    return o
if __name__=='__main__':
    import time; t=time.time(); b=builds(os.path.join(os.path.dirname(os.path.abspath(__file__)),'cmyk_builds.json'))
    for k,v in b.items(): print(k,BRAND[k][0],v)
    print('%.0fs'%(time.time()-t))
    # clay as terracotta solid + burgundy tint (Lab-linear estimate)
    T,B,C=lab(BRAND['terra'][0]),lab(BRAND['burg'][0]),lab(BRAND['clay'][0]); W=np.array([95,0,-2.]); I=lab(BRAND['ivory'][0]); L=lab(BRAND['light'][0])
    for a in(.3,.35,.4,.45,.5): print('clay = terra 100 + burg',a,'dE2000 %.2f'%de2000(T*(1-a)+B*a,C))
    for a in(.1,.2,.25,.3,.35): print('ivory = light sand tint on bright white',a,'dE2000 %.2f'%de2000(W*(1-a)+L*a,I))
