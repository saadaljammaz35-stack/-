"""Builds every vector / print deliverable of one cup size into the collection folder.
usage: python build_vectors.py <out folder> <size> [dims.json]      (dims.json = real factory dimensions)"""
import sys, os, json, time; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from export import *; import cv2, compose
OUT,k=sys.argv[1],sys.argv[2]; ov=json.load(open(sys.argv[3])).get(k,{}) if len(sys.argv)>3 else {}
FOLD={'4oz':'03_Cup_4oz','6oz':'04_Cup_6oz','8oz':'05_Cup_8oz','12oz':'06_Cup_12oz','16oz':'07_Cup_16oz'}
j=os.path.join; t0=time.time(); d=j(OUT,FOLD[k]); p8=j(OUT,'08_Print_Artwork'); il=j(OUT,'02_Original_Illustrations')
for q in(d,j(p8,'A_4-Ink_Spot'),j(p8,'B_CMYK'),j(p8,'C_2-Ink_Economy'),j(p8,'D_Separations',k),j(il,'Panorama_360'),j(il,'Panorama_360_2-Ink')): os.makedirs(q,exist_ok=True)
flap=ov.pop('glue_overlap',SEAM_OVERLAP); curl=ov.pop('rim_curl_allowance',CURL); skirt=ov.pop('base_skirt',SKIRT)
f=Flat(k,cup=Cup(k,**ov) if ov else None,flap=flap,curl=curl,skirt=skirt); it=f.items(); it2=[dict(i,fill=two_ink(i)) for i in it]
sy=F.to_geom([i for i in it if i['name']=='SAHM symbol'][0]['c'],.01).bounds; gap=f.cup.r_of_Y(f.cup.Hp-LID_COVER)-max((x*x+y*y)**.5 for x in(sy[0],sy[2]) for y in(sy[1],sy[3]))
if gap<2 or abs((f.cup.Hp/f.cup.W)/(f.design.Hp/f.design.W)-1)>.05: print(f'WARNING {k}: this cup has different proportions (symbol to lid {gap:.1f} mm). Recompose the scene for it, do not stretch it.')
write_svg(f,j(d,f'SAHM_{k}_ARTWORK_4INK_layered.svg'),items=it,title=f'SAHM Roots of Najd - {k} - editable artwork'); write_svg(f,j(d,f'SAHM_{k}_ARTWORK_2INK_layered.svg'),items=it2,title=f'SAHM Roots of Najd - {k} - two-ink artwork')
write_dieline_svg(f,j(d,f'SAHM_{k}_DIELINE_PROVISIONAL.svg')); write_dieline_pdf(f,j(d,f'SAHM_{k}_DIELINE_PROVISIONAL.pdf')); write_dxf(f,j(d,f'SAHM_{k}_DIELINE_PROVISIONAL.dxf'))
write_pdf(f,j(p8,'A_4-Ink_Spot',f'SAHM_{k}_PRINT_4INK_SPOT.pdf'),'spot',items=it); write_pdf(f,j(p8,'B_CMYK',f'SAHM_{k}_PRINT_CMYK.pdf'),'cmyk',items=it); write_pdf(f,j(p8,'C_2-Ink_Economy',f'SAHM_{k}_PRINT_2INK_SPOT.pdf'),'two',items=it2)
R,_=regions(f,it); ft=write_separations(f,j(p8,'D_Separations',f'SAHM_{k}_SEPARATIONS_4INK_trapped.pdf'),plates(R)); write_plate_svgs(f,j(p8,'D_Separations',k),ft)
R2,_=regions(f,it2); ft2=write_separations(f,j(p8,'D_Separations',f'SAHM_{k}_SEPARATIONS_2INK_trapped.pdf'),plates(R2,two=True),True); write_plate_svgs(f,j(p8,'D_Separations',k),ft2,True)
write_panorama_svg(f,j(il,'Panorama_360',f'SAHM_{k}_PANORAMA_360.svg')); write_panorama_svg(f,j(il,'Panorama_360_2-Ink',f'SAHM_{k}_PANORAMA_360_2INK.svg'),two_ink)
save=lambda p,a:cv2.imwrite(p,cv2.cvtColor(a,cv2.COLOR_RGBA2BGRA),[cv2.IMWRITE_PNG_COMPRESSION,9])
pp=600/25.4; a=raster(f,it,pp); ys,xs=(a[...,3]>0).any(1).nonzero()[0],(a[...,3]>0).any(0).nonzero()[0]; a=a[ys[0]:ys[-1]+1,xs[0]:xs[-1]+1]; save(j(d,f'SAHM_{k}_ARTWORK_transparent_600dpi.png'),a)
save(j(il,'Panorama_360',f'SAHM_{k}_PANORAMA_360.png'),raster_panorama(f,4800/f.design.W)); save(j(il,'Panorama_360_2-Ink',f'SAHM_{k}_PANORAMA_360_2INK.png'),raster_panorama(f,3200/f.design.W,two_ink))
rep=f.report(); c=f.cup; rep.update(drink_en=c.drink_en,drink_ar=c.drink_ar,phrase=compose.PHRASE[k],signature_ar=compose.SIGNATURE[k][0],signature_en=compose.SIGNATURE[k][1],page_mm=[round(f.PW,2),round(f.PH,2)],objects=len(it),curve_segments=sum(len(i['c']) for i in it),area_mm2={r:round(v.area,1) for r,v in R.items()},ink_coverage_pct={r:round(100*v.area/sum(x.area for x in R.values()),1) for r,v in R.items()},note=NOTE_AR,trap_mm=0.4,separation_fit_check=[dict(plate=n,tolerance_mm=q,area_difference_mm2=a) for n,q,a,b in FIT_LOG])
json.dump(rep,open(j(d,f'SAHM_{k}_SPEC.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=1); print(k,'%.0fs'%(time.time()-t0),len(it),'objects',rep['curve_segments'],'segments',rep['ink_coverage_pct'])
