# Estudo V3.1 (fora do produto). Requer: espeak-ng (corpus), numpy, onnxruntime e o modelo do pacote PyPI
# silero-vad (MIT): pip download silero-vad --no-deps; extraia silero_vad/data/silero_vad.onnx para esta pasta.
# Uso: python3 corpus.py && python3 detect.py   (ver docs/VAD_STUDY_V31.md)
import numpy as np, wave, json, time, onnxruntime as ort
SR=16000; HOP=0.02
truth=json.load(open("truth.json"))
def load(n): w=wave.open(f"{n}.wav"); return np.frombuffer(w.readframes(w.getnframes()),dtype="<i2")/32768
def frames_truth(regs,n): y=np.zeros(n,bool); [y.__setitem__(slice(int(a/HOP),int(b/HOP)),True) for a,b in regs]; return y
def regions_to_frames(regs,n): return frames_truth(regs,n)
def post(on, gap=0.35, minlen=0.15):
    regs=[]; s=-1
    for i,v in enumerate(list(on)+[False]):
        if v and s<0: s=i
        if not v and s>=0: regs.append([s*HOP,i*HOP]); s=-1
    m=[]
    for r in regs:
        if m and r[0]-m[-1][1]<gap: m[-1][1]=r[1]
        else: m.append(r)
    return [r for r in m if r[1]-r[0]>=minlen]
# A) atual: energia (porta de detectSoundRegions)
def energy(x):
    h=int(HOP*SR); n=len(x)//h; rms=np.array([np.sqrt(np.mean(x[i*h:(i+1)*h]**2)) for i in range(n)])
    db=20*np.log10(np.maximum(rms,1e-9)); floor=np.sort(db)[int(n*0.2)]; thr=max(-45,min(floor+10,-30))
    return post(db>=thr)
# B) heurística espectral leve (sem modelo): energia na faixa da voz + modulação silábica (3–8 Hz) + baixa planura
def spectral(x):
    h=int(HOP*SR); win=512; n=len(x)//h
    f=np.fft.rfftfreq(win,1/SR); band=(f>=300)&(f<=3400)
    ratio=np.zeros(n); flat=np.zeros(n); e=np.zeros(n)
    for i in range(n):
        seg=x[i*h:i*h+win]
        if len(seg)<win: seg=np.pad(seg,(0,win-len(seg)))
        P=np.abs(np.fft.rfft(seg*np.hanning(win)))**2+1e-12
        e[i]=P[band].sum(); ratio[i]=P[band].sum()/P.sum(); flat[i]=np.exp(np.mean(np.log(P[band])))/np.mean(P[band])
    le=10*np.log10(e+1e-12)
    # modulação: energia do envelope em 3–8 Hz numa janela de 1 s, relativa ao total
    W=50; mod=np.zeros(n); ff=np.fft.rfftfreq(W,HOP); mb=(ff>=3)&(ff<=8)
    for i in range(n):
        s=le[max(0,i-W//2):max(0,i-W//2)+W]
        if len(s)<W: s=np.pad(s,(0,W-len(s)),mode="edge")
        S=np.abs(np.fft.rfft(s-s.mean()))**2; mod[i]=S[mb].sum()/(S[1:].sum()+1e-9)
    loud=le>np.percentile(le,20)+8
    return post(loud&(ratio>0.5)&(flat<0.35)&(mod>0.35))
# C) Silero VAD (ONNX, MIT)
sess=ort.InferenceSession("silero_vad/data/silero_vad.onnx", providers=["CPUExecutionProvider"])
def silero(x):
    st=np.zeros((2,1,128),np.float32); ctx=np.zeros(64,np.float32); out=[]
    for i in range(0,len(x)-512,512):
        chunk=np.concatenate([ctx,x[i:i+512].astype(np.float32)])[None,:]
        p,st=sess.run(None,{"input":chunk,"state":st,"sr":np.array(16000,dtype=np.int64)}); ctx=chunk[0,-64:]; out.append(float(p[0,0]))
    pr=np.repeat(np.array(out),512)[:len(x)]; h=int(HOP*SR)
    on=np.array([pr[i*h:(i+1)*h].mean()>0.5 for i in range(len(x)//h)])
    return post(on)
rows=[]; tm={}
for name,regs in truth.items():
    x=load(name); n=len(x)//int(HOP*SR); T=frames_truth(regs,n)
    for det in (energy,spectral,silero):
        t0=time.perf_counter(); r=det(x); tm.setdefault(det.__name__,[]).append(time.perf_counter()-t0)
        P=regions_to_frames(r,n)[:n]; tp=(P&T).sum(); fp=(P&~T).sum(); fn=(~P&T).sum()
        prec=tp/(tp+fp) if tp+fp else (1.0 if not T.any() else 0); rec=tp/(tp+fn) if tp+fn else 1.0
        rows.append((name,det.__name__,f"{100*prec:.0f}%",f"{100*rec:.0f}%" if T.any() else "—",f"{100*P[~T].mean():.0f}%",len(r)))
print("cenário | detector | precisão | revocação (fala achada) | falso positivo (fora da fala) | trechos")
for r in rows: print(" | ".join(map(str,r)))
print({k:f"{1000*np.mean(v)/30:.1f} ms por s de áudio" for k,v in tm.items()})
