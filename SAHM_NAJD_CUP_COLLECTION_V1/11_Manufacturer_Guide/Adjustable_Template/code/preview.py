import skia,numpy as np,cv2,math
PAL=dict(sky='#E5C49A',far='#C9A47B',sun='#F6EFDF',lit='#C9A47B',terra='#A65D38',clay='#87422F',light='#E5C49A',ivory='#F6EFDF',burg='#531522',sand='#C9A47B')
PAL_B=dict(PAL,sky='#C9A47B',far='#B98F67',lit='#E5C49A')
def col(h): h=h.lstrip('#'); return skia.Color(int(h[:2],16),int(h[2:4],16),int(h[4:],16))
def skpath(c,f=None):
    p=skia.Path()
    for d in c:
        v=d[1:]; 
        if f: v=[k for i in range(0,len(v),2) for k in f(v[i],v[i+1])]
        if d[0]=='M': p.moveTo(*v)
        elif d[0]=='L': p.lineTo(*v)
        elif d[0]=='C': p.cubicTo(*v)
        else: p.close()
    return p
def pan(S,cup,ppmm=10,pal=PAL,bleed=0,wrap=True,grid=False):
    W=int(round((cup.W+2*bleed)*ppmm)); H=int(round((cup.Hp+2*bleed)*ppmm)); s=skia.Surface(W,H); c=s.getCanvas(); c.clear(col(pal['sky']))
    c.scale(ppmm,-ppmm); c.translate(bleed,-(cup.Hp+bleed))
    X0=cup.W/4
    for it in S.ordered():
        p=skpath(it['c'] if not it['rigid'] else rigid_to_pan(it,cup,X0)); pt=skia.Paint(AntiAlias=True,Color=col(pal[it['fill']]))
        p.setFillType(skia.PathFillType.kEvenOdd if it.get('rigid') else skia.PathFillType.kWinding)
        for k in (-1,0,1) if wrap else (0,):
            c.save(); c.translate(X0+k*cup.W if not it['rigid'] else k*cup.W,0); c.drawPath(p,pt); c.restore()
    a=s.makeImageSnapshot().toarray()[:,:,:3]
    if grid:
        a=a.copy()
        for q in range(4): cv2.line(a,(int((q*cup.W/4+bleed)*ppmm),0),(int((q*cup.W/4+bleed)*ppmm),H),(0,200,255),1)
    return a
def rigid_to_pan(it,cup,X0):
    """place an undistorted shape on the flat blank (true surface) and express it in panorama coordinates"""
    r=it['rigid']; x,y=r['x']+X0,r['y']; k=r['s']; R=cup.r_of_Y(y); ph=(x-cup.W/2)/cup.rref; ca,sa=math.cos(ph),math.sin(ph); cx,cy=R*sa,R*ca; o=[]
    for d in it['c']:
        v=d[1:]; q=[]
        for i in range(0,len(v),2):
            lx,ly=v[i]*k,v[i+1]*k; X,Y=cup.inv(cx+lx*ca+ly*sa,cy-lx*sa+ly*ca); q+=[X,Y]
        o.append((d[0],*q))
    return o
def view(img,cup,deg,ppmm=7,cam=520.0,cz=0.55,bg=(226,232,238),shade=True):
    """quick perspective look at the cup from azimuth deg (img = panorama raster, no bleed)"""
    h,w=img.shape[:2]; Wv=int((cup.rim+14)*ppmm); Hv=int((cup.H+12)*ppmm); xs=(np.arange(Wv)-Wv/2)/ppmm; ys=(Hv-6*ppmm-np.arange(Hv))/ppmm
    Xg,Zg=np.meshgrid(xs,ys); C=np.array([0,-cam,cup.H*cz]); D=np.stack([Xg,np.full_like(Xg,cam),Zg-C[2]],-1)
    # cone: x^2+y^2=(Rb+z t)^2
    t=cup.tan; a=D[...,0]**2+D[...,1]**2-(t*D[...,2])**2; b=2*(C[1]*D[...,1]-(cup.Rb+t*C[2])*t*D[...,2]); c_=C[1]**2-(cup.Rb+t*C[2])**2
    disc=b*b-4*a*c_; ok=disc>0; s=np.where(ok,(-b-np.sqrt(np.maximum(disc,0)))/(2*a),0); P=C+D*s[...,None]; z=P[...,2]; ok&=(z>=0)&(z<=cup.zv)
    az=np.arctan2(P[...,0],-P[...,1])+math.radians(deg); X=((az/(2*math.pi)+0.25)%1.0)*w; r=cup.rb+z/cup.cos; Y=cup.rref*np.log(np.maximum(r,1)/cup.rb); 
    big=np.concatenate([img,img[:, :8]],1); o=cv2.remap(big,X.astype(np.float32),((cup.Hp-Y)/cup.Hp*h).astype(np.float32),cv2.INTER_AREA if False else cv2.INTER_LINEAR)
    if shade:
        n=P[...,0]/np.maximum(np.hypot(P[...,0],P[...,1]),1e-6); ny=-P[...,1]/np.maximum(np.hypot(P[...,0],P[...,1]),1e-6)
        L=np.clip(-0.45*n+0.89*ny,0,1)*0.62+0.44; o=np.clip(o*L[...,None],0,255)
    out=np.full((Hv,Wv,3),bg,np.float32); out[ok]=o[ok]
    # lid block-in
    lid=np.array([0x7B,0xA4,0xC9][::1],np.float32)
    zt=cup.H; m=((Zg>cup.zv)&(Zg<cup.H+0.5)&(np.abs(Xg)<cup.rim/2)); out[m]=out[m]*0+np.array(img[4,4],np.float32)*(0.8)
    return out.astype(np.uint8)
def four(img,cup,ppmm=6,degs=(0,90,180,270)): return np.concatenate([view(img,cup,d,ppmm) for d in degs],1)
