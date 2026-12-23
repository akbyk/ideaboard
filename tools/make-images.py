"""Draws Idea Board's papers, pin, yarn, bin and archive drawer from nothing but numbers.
   python make-images.py OUTDIR FONT   [notes torn pin trash yarn archive]   (needs numpy, scipy, pillow)"""
import sys,numpy as np
from scipy.ndimage import gaussian_filter as G, gaussian_filter1d as G1, map_coordinates
from PIL import Image,ImageDraw,ImageFont
OUT=sys.argv[1]; R=np.random.default_rng(7)
def noise(h,w,s,seed=None):
    r=np.random.default_rng(seed) if seed is not None else R
    n=G(r.standard_normal((h,w)),s,mode='wrap'); return n/n.std()
def save(rgb,a,name,size,q=88):
    a=np.clip(a,0,1); im=np.dstack([np.clip(rgb,0,1)*a[...,None],a])   # premultiplied, so edges stay clean when shrunk
    ch=[np.asarray(Image.fromarray(im[...,i].astype('f4')).resize(size,Image.LANCZOS)) for i in range(4)]
    a=np.clip(ch[3],0,1); rgb=np.dstack(ch[:3])/np.maximum(a,1e-3)[...,None]
    Image.fromarray((np.dstack([np.clip(rgb,0,1),a])*255+.5).astype('u1'),'RGBA').save(f'{OUT}/{name}.webp',quality=q,method=6)
def edge1(n,amp,s,seed):
    r=np.random.default_rng(seed); e=sum(G1(r.standard_normal(n),k,mode='nearest')*np.sqrt(k)*f for k,f in s); return e/np.abs(e).max()*amp
def fibre(h,w,seed):
    f=noise(h,w,(1.2,5),seed)*.5+noise(h,w,1.1,seed+1)*.4+noise(h,w,(9,14),seed+2)*.9
    gy,gx=np.gradient(f); return -(gx+gy)            # lit from the top left
def step(d,s=1.): return np.clip(d/s+.5,0,1)

# ---- sticky notes: one corner folded up at the bottom right
def sticky(name,c):
    h,w=1038,1040; y,x=np.mgrid[0:h,0:w].astype('f8'); c=np.array(c)/255
    shade=1+fibre(h,w,3)*.035+noise(h,w,120,5)*.012
    shade*=1-.05*np.exp(-((y-175)/5)**2)*1+.0                       # edge of the glued strip
    shade*=np.where(y<175,.975,1); shade*=1+.05*(1-y/h)-.07*(y/h)**3
    F=215; d=(w-6-x)+(h-6-y)-F                                       # >0 keeps the sheet, the rest is folded
    bend=6*np.sin(np.clip((x-(w-F))/F,0,1)*np.pi); d=d+bend
    k=np.exp(-np.clip(d,0,None)/70); shade*=1-.10*k
    rgb=c*shade[...,None]; rgb[...,2]*=1-.03*(1-shade)
    u,v=w-6-x,h-6-y                                                  # flap: the corner mirrored over the fold
    flap=(u<F+4)&(v<F+4)&(d>0); inside=np.minimum(F+4-u,F+4-v)
    soft=G(np.where(flap,1.,0.),16); sh=np.roll(soft,(-8,-8),(0,1)); rgb*=(1-.30*sh*(d>0))[...,None]
    t=np.clip(d/(F),0,1); fl=(1.10-.20*np.exp(-t/.05)+.07*np.exp(-((t-.22)/.12)**2)-.10*t)*(1+fibre(h,w,3)*.03)
    m=(step(inside,2)*(d>0))[...,None]; rgb=rgb*(1-m)+np.clip(c*fl[...,None]*.97+.035,0,1)*m
    ex=edge1(h,2,[(60,1)],11); a=step(x-3-ex[:,None],1.5)*step(w-4-x+ex[:,None],1.5)*step(y-3,1.5)*step(h-4-y,1.5)*step(d,1.5)
    save(rgb,a,'paper-'+name,(520,519))

# ---- torn papers
def torn(d,rgb,wide,seed):                                           # white fibre rim along a tear, d = distance inside
    r=np.clip(wide*(1+.55*noise(*d.shape,9,seed)),2,None); m=np.exp(-np.clip(d/r,0,None)**3)[...,None]
    n=(1+fibre(*d.shape,seed+5)*.07)[...,None]; return rgb*(1-m)+np.clip(np.array([.985,.98,.965])*n,0,1)*m
def white():
    h,w=828,1040; y,x=np.mgrid[0:h,0:w].astype('f8')
    f=fibre(h,w,21)*.045+noise(h,w,90,22)*.010; g=noise(h,w,(1.4,40),23); f+=np.gradient(g,axis=0)*.02
    rgb=np.array([.935,.935,.93])*(1+f+.03*(1-y/h))[...,None]
    b=h-26-edge1(w,17,[(70,1),(18,.8),(4,.35),(1.5,.12)],31); t=5+edge1(w,3,[(50,1),(3,.2)],32); l=5+edge1(h,3,[(60,1),(4,.2)],33); r=w-6-edge1(h,3,[(60,1),(4,.2)],34)
    d=b[None]-y; rgb=torn(d,rgb,13,35); rgb*=(1-.10*np.exp(-((d-17)/5)**2))[...,None]
    save(rgb,step(d,1.6)*step(y-t[None],1.5)*step(x-l[:,None],1.5)*step(r[:,None]-x,1.5),'paper-white',(520,414))
def grid():
    h,w=284,1680; y,x=np.mgrid[0:h,0:w].astype('f8'); rgb=np.array([.955,.962,.855])*(1+fibre(h,w,41)*.03)[...,None]
    for v in(x-60,y-58):
        p=np.abs((v+22)%44-22); rgb=rgb*(1-(.42*step(1.7-p))[...,None]*(1-np.array([.62,.72,.50])))
    t=46+edge1(w,9,[(60,1),(14,.8),(3,.3)],42); b=h-34-edge1(w,7,[(80,1),(16,.7),(3,.3)],43); l=48+edge1(h,9,[(30,1),(7,.6),(2,.2)],44); r=w-36-edge1(h,9,[(30,1),(7,.6),(2,.2)],45)
    d=np.minimum.reduce([y-t[None],b[None]-y,x-l[:,None],r[:,None]-x]); rgb=torn(d,rgb,8,46); save(rgb,step(d,1.6),'paper-grid',(840,142))
def spiral():
    h,w=528,1440; y,x=np.mgrid[0:h,0:w].astype('f8'); rgb=np.array([.985,.985,.978])*(1+fibre(h,w,51)*.02)[...,None]
    for k in range(3): rgb=rgb*(1-(.45*step(1.6-np.abs(y-(150+k*92))))[...,None]*(1-np.array([.58,.74,.90])))
    b=h-62-edge1(w,54,[(120,1),(40,.45),(9,.2),(2,.06)],52); d=b[None]-y; rgb=torn(d,rgb,11,53); rgb*=(1-.08*np.exp(-((d-15)/5)**2))[...,None]
    cx=np.abs((x-34)%56-28); hole=np.maximum(cx-13,np.abs(y-34)-13)  # square punched holes
    rgb*=(1-.18*np.exp(-np.clip(hole,0,None)/3))[...,None]
    save(rgb,step(d,1.6)*step(hole,1.5)*step(y-3)*step(x-3)*step(w-4-x),'paper-spiral',(720,264))

# ---- small 3D renderer (distance fields, seen straight on)
def norm(v): return v/np.linalg.norm(v,axis=-1,keepdims=True)
def march(f,w,h,view,n=110,far=6.):
    """view: matrix whose rows are right, up, towards-viewer; the picture covers x in +-w/h, y in +-1"""
    y,x=np.mgrid[0:h,0:w]; px=(x-w/2+.5)/(h/2); py=-(y-h/2+.5)/(h/2); rt,up,to=view
    o=(px[...,None]*rt+py[...,None]*up+3*to).reshape(-1,3); t=np.zeros(len(o)); on=np.arange(len(o))
    for _ in range(n):
        d=f(o[on]-t[on,None]*to); t[on]+=d*.75; on=on[(np.abs(d)>7e-4)&(t[on]<far)]
        if not len(on):break
    p=o-t[:,None]*to; hit=(t<far)&(np.abs(f(p))<.02); e=2e-3
    N=norm(np.stack([f(p+e*v)-f(p-e*v) for v in np.eye(3)],-1)+1e-12); return p,N,hit
def cam(yaw,pitch,roll=0):
    a,b,c=np.radians([yaw,pitch,roll]); to=np.array([np.sin(a)*np.cos(b),np.sin(b),np.cos(a)*np.cos(b)]); r=norm(np.cross([0,1,0],to)); u=np.cross(to,r)
    return np.array([np.cos(c)*r+np.sin(c)*u,-np.sin(c)*r+np.cos(c)*u,to])
def lit(N,V,col,gloss,shin,amb=.42):
    L=norm(V[2]*.75-V[0]*.5+V[1]*.75); H=norm(L+V[2]); F=norm(V[0]*.9-V[1]*.3+V[2]*.3)
    k=amb+.68*np.clip(N@L,0,1)+.12*np.clip(N@F,0,1); return col*k[:,None]+(gloss*np.clip(N@H,0,1)**shin)[:,None] if np.ndim(gloss) else col*k[:,None]+gloss*(np.clip(N@H,0,1)**shin)[:,None]
def smin(a,b,k): h=np.clip(.5+.5*(b-a)/k,0,1); return b*(1-h)+a*h-k*h*(1-h)
def cyl(p,y0,y1,r0,r1,rd=.0):
    q=np.hypot(p[:,0],p[:,2]); s=np.clip((p[:,1]-y0)/(y1-y0),0,1); r=r0+(r1-r0)*s; a=q-r+rd; b=np.abs(p[:,1]-(y0+y1)/2)-(y1-y0)/2+rd
    return np.minimum(np.maximum(a,b),0)+np.hypot(np.maximum(a,0),np.maximum(b,0))-rd
def fit(rgb,a,name,size,W,H):
    save(rgb.reshape(H,W,3),G(a.reshape(H,W).astype('f8'),.6),name,size,90)

def pin():
    W,H=560,620; V=cam(0,30,38)
    def body(p):
        top=cyl(p,.50,.74,.50,.46,.09); neck=cyl(p,-.10,.55,.235,.215,.02); low=cyl(p,-.24,-.02,.45,.38,.08); return smin(smin(top,neck,.10),low,.10)
    def f0(p): return np.minimum(body(p),cyl(p,-.62,-.2,.014,.036))
    S=1.12; off=V[0]*.02+V[1]*.04
    f=lambda p:f0((p+off)/S)*S
    p,N,hit=march(f,W,H,V); q=(p+off)/S; metal=body(q)>.004
    c=lit(N,V,np.where(metal[:,None],[.72,.72,.74],[.80,.13,.12]),.55,38); c+=.10*(np.clip(1-N@V[2],0,1)**3)[:,None]
    # the app expects the point at (24.5, 147) in a 140 x 155 picture
    M=hit.reshape(H,W); ys,xs=np.where(M&metal.reshape(H,W)); i=np.argmax(ys); tx,ty=xs[i],ys[i]; by,bx=np.where(M); k=min(115/(bx.max()-tx),146/(ty-by.min()))
    yy,xx=np.mgrid[0:620,0:560]; at=[ty+(yy/4-147)/k,tx+(xx/4-24.5)/k]; a=G(M.astype('f8'),.6)
    C=np.where(M[...,None],c.reshape(H,W,3),0); al=map_coordinates(a,at,order=1); C=np.dstack([map_coordinates(G(C[...,j],.6),at,order=1) for j in range(3)])/np.maximum(al,1e-3)[...,None]
    save(C,al,'pin',(140,155),90)

def trash():
    W,H=345,500; V=cam(12,24); rng=np.random.default_rng(5); balls=[((-.17,.52,.06),.25),((.17,.50,.04),.24),((.0,.62,-.12),.25),((.0,.44,.20),.21)]
    dirs=norm(rng.standard_normal((26,3))); off=rng.random(26)
    def paper(p):
        d=np.full(len(p),9.)
        for i,(c,r) in enumerate(balls):
            v=p-np.array(c); near=np.linalg.norm(v,axis=1)-r
            u=np.max(v@np.roll(dirs,i,0).T-r*(.78+.20*np.roll(off,i)),axis=1); d=np.minimum(d,np.where(near>.12,near,u))
        return d
    def can(p):
        a=np.arctan2(p[:,2],p[:,0]); s=np.clip((p[:,1]+.8)/1.42,0,1); q=np.hypot(p[:,0],p[:,2]); r=.43+.14*s
        rib=.011*np.cos(a*26)*np.clip(np.minimum(s-.08,.90-s)*14,0,1); wall=np.abs(q-r-rib)-.013
        d=np.maximum(wall,np.abs(p[:,1]+.09)-.71); d=np.minimum(d,np.maximum(q-.43,np.abs(p[:,1]+.78)-.02))
        for y0,rr,k in((.62,.585,.030),(-.785,.435,.026),(.50,.572,.014)): d=np.minimum(d,np.hypot(q-rr,p[:,1]-y0)-k)
        return d*.8
    S=1.0; o=V[1]*-.03; f=lambda p:np.minimum(can(p+o),paper(p+o)); p,N,hit=march(f,W,H,V,90); p=p+o; pp=paper(p)<can(p)
    q=np.hypot(p[:,0],p[:,2]); inner=(~pp)&((N[:,0]*p[:,0]+N[:,2]*p[:,2])<0)&(p[:,1]<.6)&(q<.575)
    refl=.5+.5*np.sin(N[:,0]*5+1.1+N[:,1]*2); base=np.array([.50,.53,.55])[None]*(.72+.5*refl)[:,None]
    m=lit(N,V,base,.38,26,.38); m*=(1+noise(H,W,1.0,9).reshape(-1)*.015)[:,None]; m[inner]*=.42
    w=lit(N,V,np.array([.97,.96,.93])[None]*np.ones((len(p),1)),.0,8,.50); w*=np.clip(.45+(p[:,1]-.30)*1.7,.35,1)[:,None]
    fit(np.where(pp[:,None],w,m),hit,'trash',(138,200),W,H)

def yarn(font):
    W,H=600,1204; y,x=np.mgrid[0:H,0:W].astype('f8'); X=(x-W/2)/(W/2-10); Y=(y-H/2)/(H/2-8)     # -1..1
    waist=1-.10*np.exp(-(Y/.24)**2); hw=waist*np.clip(1-np.abs(Y)**4.6,0,1)**.42; u=X/np.maximum(hw,1e-3); inside=np.abs(u)<1
    uc=np.clip(u,-.999,.999); round_=np.sqrt(1-uc**2)*np.clip(1-np.abs(Y)**7,0,1)**.5; ang=np.arcsin(uc)
    val=np.zeros((H,W)); rng=np.random.default_rng(4)
    def strands(ph,along):                                             # rows of twisted thread
        k=ph%1; s=np.sqrt(np.clip(1-(2*k-1)**2,0,1)); tw=.5+.5*np.sin(2*np.pi*(along*1.0+k*.9)); return (.40+.60*s)*(.86+.20*tw)
    layers=[]
    for i in range(13):                                                # wound bands, each on its own slant
        s=1 if i%2 else -1; tilt=s*rng.uniform(.22,.62); c=rng.uniform(-1.15,1.15); wd=rng.uniform(.30,.55); layers.append((tilt,c,wd,rng.random()))
    layers=[(0.10,0,9,.3)]+layers
    for tilt,c,wd,o in layers:
        bow=.30*np.sin(Y*1.45)*np.sign(tilt); a=ang*1.02-tilt*Y*1.6-bow-c; m=np.abs(a)<wd
        v=strands(a*13+o,(Y*26+a*2)); e=np.clip((wd-np.abs(a))/.09,0,1); near=np.clip(1-(np.abs(a)-wd)/.10,0,1)*(~m)
        val=np.where(m,v*(.72+.28*e),val*(1-.38*near))
    lum=val*(.34+.72*round_)*(1.04-.16*X-.10*Y); lum+=.07*np.clip(1-((X+.35)/.35)**2,0,1)*val
    rgb=np.array([.93,.66,.70])*lum[...,None]*1.12+.02
    hole=np.exp(-((X/.26)**2+((Y+.93)/.055)**2)**2); rgb*=(1-.55*hole)[...,None]
    edge=np.clip((np.abs(np.sin(Y*190))*.5+.5)*3/W,0,1)
    a=step((hw-np.abs(X))*W/2+noise(H,W,3,8)*1.3,2.5)*(np.abs(Y)<1)
    # paper band
    top=-.175+.035*np.sqrt(np.clip(1-uc**2,0,1)); bot=.175+.035*np.sqrt(np.clip(1-uc**2,0,1)); by=np.minimum(Y-top,bot-Y)*H/2; m=step(by,2)*(np.abs(X)<.935)
    sh=np.exp(-np.clip(-by,0,None)/16); rgb*=(1-.45*sh*(1-m))[...,None]
    T=Image.new('L',(W,H),0); d=ImageDraw.Draw(T); F=ImageFont.truetype(font,150); d.text((W/2,H/2-6),'wool',255,F,anchor='mm')
    t=np.asarray(T)/255.; t=map_coordinates(t,[y-20*np.sqrt(1-uc**2)+10,W/2+ang*.86*(W/2-10)],order=1)
    band=np.array([.95,.935,.90])*(.60+.42*np.sqrt(1-uc**2)-.06*X)[...,None]*(1+fibre(H,W,61)*.02)[...,None]
    line=np.exp(-((by-16)/2.2)**2)*.45; band*=(1-np.maximum(line,t*.78))[...,None]
    a=np.maximum(a,m*step((.935-np.abs(X))*W/2,2)); rgb=rgb*(1-m[...,None])+band*m[...,None]
    save(rgb,a,'yarn',(150,301),90)

def archive():
    K=4; W,H=156*K,180*K; rgb=np.zeros((H,W,3)); A=np.zeros((H,W)); y,x=np.mgrid[0:H,0:W].astype('f8')
    g=noise(H,W,(2,90),71)*.5+noise(H,W,(9,160),72)*.8
    def put(m,c,s=1.):
        nonlocal rgb,A
        m=np.clip(m,0,1)[...,None]; rgb=rgb*(1-m)+np.array(c)*np.broadcast_to(np.asarray(s,'f8')[...,None] if np.ndim(s) else np.float64(s),(H,W,1))*m; A=np.maximum(A,m[...,0])
    def shadow(m,dy,s,k):
        nonlocal rgb
        rgb*=(1-k*np.roll(G(np.clip(m,0,1),s),dy,0))[...,None]
    def box(x0,y0,x1,y1,r=8):
        qx=np.abs(x-(x0+x1)/2*K)-(x1-x0)/2*K+r; qy=np.abs(y-(y0+y1)/2*K)-(y1-y0)/2*K+r; return step(r-np.hypot(np.maximum(qx,0),np.maximum(qy,0))-np.minimum(np.maximum(qx,qy),0),1.5)
    wood=[.50,.31,.17]; put(box(7,30,149,140),wood,.55*(1+g*.05)); put(box(15,36,141,140),wood,.22)
    for i,(top,tab,c) in enumerate([(4,20,[.93,.84,.62]),(20,62,[.90,.78,.53]),(36,100,[.94,.85,.64]),(52,24,[.91,.80,.56])]):
        in_=3-i; m=np.maximum(box(17+in_,top+9,139-in_,150,10),box(17+in_+tab-20+3,top,17+in_+tab+16,top+22,14))
        shadow(m,-10,14,.35); put(m,c,1.02-.10*((y/K-top)/90)+fibre(H,W,80+i)*.02+.05*np.exp(-((y/K-top-10)/2)**2))
        put(box(17+in_+tab-12,top+3.5,17+in_+tab+11,top+8,4),[.98,.97,.93],1.)
    m=box(1,82,155,179,14); shadow(m,-12,16,.5); fy=(y/K-82)/97; put(m,wood,(1.18-.30*fy)*(1+g*.055)); 
    put(box(1,82,155,86,10),[.72,.49,.29],1+g*.04); fr=box(8,92,148,173,8)-box(10,94,146,171,6); rgb*=(1-.30*np.clip(fr,0,1))[...,None]
    br=[.80,.62,.30]; b=box(47,98,109,124,8); shadow(b,8,7,.45); put(b,br,1.15-.4*((y/K-98)/26)); put(box(51,102,105,120,4),[.97,.95,.88],1+fibre(H,W,90)*.02)
    for k in(107,111.5,115.5): put(box(58,k,98,k+1.1,1)*.45,[.35,.30,.26])
    pull=np.clip(box(56,136,100,160,46)-box(50,128,106,141,4),0,1); shadow(pull,12,9,.55); put(pull,br,1.25-.65*((y/K-140)/20)); put(box(53,138,103,143,8),br,1.22)
    save(rgb,A,'archive',(156,180),90)

NOTES=dict(yellow=(250,222,104),pink=(248,150,184),blue=(140,200,236),green=(178,222,130),orange=(250,174,98),purple=(198,170,236))
JOBS=dict(notes=lambda:[sticky(n,c) for n,c in NOTES.items()],torn=lambda:(white(),grid(),spiral()),pin=pin,trash=trash,yarn=lambda:yarn(sys.argv[2]),archive=archive)
for n in sys.argv[3:] or JOBS: JOBS[n]()
