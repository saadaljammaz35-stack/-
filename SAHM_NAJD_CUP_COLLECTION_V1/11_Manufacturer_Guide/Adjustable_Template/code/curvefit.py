"""Polyline -> clean cubic outline (Schneider fit with corner detection). Units mm."""
import numpy as np
from shapely.geometry import Polygon,MultiPolygon
from shapely.ops import unary_union
def _bez(c,t): t=t[:,None]; m=1-t; return m**3*c[0]+3*m*m*t*c[1]+3*m*t*t*c[2]+t**3*c[3]
def _gen(P,u,t1,t2):
    b0=(1-u)**3;b1=3*u*(1-u)**2;b2=3*u*u*(1-u);b3=u**3
    A1=t1[None]*b1[:,None];A2=t2[None]*b2[:,None]
    C00=(A1*A1).sum();C01=(A1*A2).sum();C11=(A2*A2).sum()
    tmp=P-(P[0][None]*(b0+b1)[:,None]+P[-1][None]*(b2+b3)[:,None]); X0=(A1*tmp).sum();X1=(A2*tmp).sum()
    d=C00*C11-C01*C01; seg=np.linalg.norm(P[-1]-P[0])
    if abs(d)>1e-14: a1=(X0*C11-X1*C01)/d;a2=(C00*X1-C01*X0)/d
    else: a1=a2=0
    if a1<1e-6*seg or a2<1e-6*seg or a1>3*seg+1e-9 or a2>3*seg+1e-9: a1=a2=seg/3
    return np.array([P[0],P[0]+t1*a1,P[-1]+t2*a2,P[-1]])
def _repar(c,P,u):
    d1=3*(c[1:]-c[:-1]);d2=2*(d1[1:]-d1[:-1]); q=_bez(c,u); m=1-u
    q1=(m*m)[:,None]*d1[0]+(2*m*u)[:,None]*d1[1]+(u*u)[:,None]*d1[2]; q2=m[:,None]*d2[0]+u[:,None]*d2[1]
    n=((q-P)*q1).sum(1);d=(q1*q1).sum(1)+((q-P)*q2).sum(1); return np.clip(np.where(np.abs(d)>1e-12,u-n/np.where(np.abs(d)>1e-12,d,1),u),0,1)
def _unit(v): n=np.linalg.norm(v); return v/n if n>1e-12 else v
def _fit(P,t1,t2,tol,out,depth=0):
    if len(P)==2:
        d=np.linalg.norm(P[1]-P[0])/3; out.append(np.array([P[0],P[0]+t1*d,P[1]+t2*d,P[1]])); return
    l=np.r_[0,np.cumsum(np.linalg.norm(np.diff(P,axis=0),axis=1))]; u=l/l[-1]
    for _ in range(5):
        c=_gen(P,u,t1,t2); e=((_bez(c,u)-P)**2).sum(1); k=int(e.argmax())
        if e[k]<tol*tol: out.append(c); return
        u=_repar(c,P,u)
    k=min(max(k,1),len(P)-2); tc=_unit(P[max(0,k-2)]-P[min(len(P)-1,k+2)])
    _fit(P[:k+1],t1,tc,tol,out,depth+1); _fit(P[k:],-tc,t2,tol,out,depth+1)
def ring(pts,tol=0.012,corner=32,span=0.10):
    P=np.asarray(pts,float); 
    if np.allclose(P[0],P[-1]): P=P[:-1]
    # resample evenly but keep the original vertices
    keep=[0]
    for i in range(1,len(P)):
        if np.linalg.norm(P[i]-P[keep[-1]])>0.004: keep.append(i)
    P=P[keep]; n=len(P)
    if n<3: return []
    seg=np.linalg.norm(np.roll(P,-1,0)-P,axis=1); L=np.r_[0,np.cumsum(seg)]; tot=L[-1]
    def at(s):
        s=s%tot; i=np.searchsorted(L,s,side='right')-1; i=min(i,n-1); f=(s-L[i])/max(seg[i],1e-12); return P[i]+(P[(i+1)%n]-P[i])*f
    cor=[]
    for i in range(n):
        a=_unit(P[i]-at(L[i]-span)); b=_unit(at(L[i]+span)-P[i]); g=np.degrees(np.arccos(np.clip(a@b,-1,1)))
        if g>corner: cor.append((g,i))
    # non-maximum suppression
    cor.sort(reverse=True); sel=[]
    for g,i in cor:
        if all(min(abs(L[i]-L[j]),tot-abs(L[i]-L[j]))>span*0.9 for j in sel): sel.append(i)
    sel=sorted(sel) or [0]; out=[]
    for k in range(len(sel)):
        i,j=sel[k],sel[(k+1)%len(sel)]; idx=list(range(i,j+1)) if j>i else list(range(i,n))+list(range(0,j+1)); Q=P[idx]
        if len(Q)<2: continue
        # straight?
        d=Q[-1]-Q[0]; ln=np.linalg.norm(d)
        if ln>1e-9:
            nrm=np.array([-d[1],d[0]])/ln
            if np.abs((Q-Q[0])@nrm).max()<tol*0.7: out.append(np.array([Q[0],Q[0],Q[-1],Q[-1]])); continue
        # long edges carry no interior samples: densify them so the fit is controlled everywhere, not only at the vertices
        D=[Q[:1]]
        for a_,b_ in zip(Q[:-1],Q[1:]): m=max(1,int(np.ceil(np.linalg.norm(b_-a_)/0.35))); D.append(a_+(b_-a_)*(np.arange(1,m+1)/m)[:,None])
        Q=np.vstack(D)
        s=max(1,min(3,len(Q)//4)); _fit(Q,_unit(Q[s]-Q[0]),_unit(Q[-1-s]-Q[-1]),tol,out)
    cm=[('M',*map(float,out[0][0]))]
    for c in out:
        if np.allclose(c[0],c[1]) and np.allclose(c[2],c[3]): cm.append(('L',*map(float,c[3])))
        else: cm.append(('C',*map(float,c[1]),*map(float,c[2]),*map(float,c[3])))
    cm.append(('Z',)); return cm
def geom(g,tol=0.012,amin=0.02):
    o=[]; gs=g.geoms if hasattr(g,'geoms') else [g]
    for p in gs:
        if p.is_empty or p.geom_type!='Polygon' or p.area<amin: continue
        o+=ring(p.exterior.coords,tol)
        for h in p.interiors:
            if Polygon(h).area>=amin: o+=ring(h.coords,tol)
    return o
def flatten(c,tol=0.01):
    """path -> list of numpy rings"""
    R=[];cur=[]
    for d in c:
        if d[0]=='M':
            if len(cur)>2: R.append(np.array(cur))
            cur=[d[1:3]]
        elif d[0]=='L': cur.append(d[1:3])
        elif d[0]=='C':
            p=np.array([cur[-1],d[1:3],d[3:5],d[5:7]],float); dd=max(np.linalg.norm(p[0]-2*p[1]+p[2]),np.linalg.norm(p[1]-2*p[2]+p[3])); k=max(1,int(np.ceil(np.sqrt(0.75*dd/tol)))) if dd>0 else 1
            cur+=[tuple(q) for q in _bez(p,np.linspace(0,1,k+1)[1:])]
        elif d[0]=='Z':
            if len(cur)>2: R.append(np.array(cur))
            cur=[]
    if len(cur)>2: R.append(np.array(cur))
    return R
def to_geom(c,tol=0.01,evenodd=False):
    R=flatten(c,tol)
    if evenodd:
        g=Polygon()
        for r in R: g=g.symmetric_difference(Polygon(r).buffer(0))
        return g
    pos=[];neg=[]
    for r in R:
        a=0.5*np.sum(r[:,0]*np.roll(r[:,1],-1)-np.roll(r[:,0],-1)*r[:,1]); (pos if a>0 else neg).append(Polygon(r).buffer(0))
    # nonzero winding: rings contained in opposite-orientation rings are holes
    if not neg or not pos: return unary_union(pos or neg)
    A,B=(pos,neg) if sum(p.area for p in pos)>=sum(p.area for p in neg) else (neg,pos); return unary_union(A).difference(unary_union(B))
