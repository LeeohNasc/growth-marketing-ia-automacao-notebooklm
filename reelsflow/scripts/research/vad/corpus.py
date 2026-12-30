# Corpus SINTÉTICO rotulado para comparar detectores (não é fala humana real).
import subprocess, numpy as np, wave, json, io
SR=16000; rng=np.random.default_rng(7)
def tts(text, voice="pt-br", speed=165, pitch=50):
    w=subprocess.run(["espeak-ng","-v",voice,"-s",str(speed),"-p",str(pitch),"--stdout",text],capture_output=True).stdout
    r=wave.open(io.BytesIO(w)); x=np.frombuffer(r.readframes(r.getnframes()),dtype="<i2")/32768; sr=r.getframerate()
    n=int(len(x)*SR/sr); x=np.interp(np.arange(n)*sr/SR, np.arange(len(x)), x)
    nz=np.where(np.abs(x)>0.01)[0]; return x[nz[0]:nz[-1]+1]
sents=["Olá, hoje vou mostrar como editar um vídeo curto.","Primeiro escolha o trecho mais interessante.","Depois ajuste a legenda e a música de fundo.","Pronto, agora é só exportar e publicar.","Obrigado por assistir, até a próxima."]
voices=[("pt-br",165,50),("pt-br",185,30),("pt-br",150,70),("pt-br",175,40),("pt-br",160,60)]
def speech_track(total=30.0):
    y=np.zeros(int(total*SR)); truth=[]; t=1.0
    for s,(v,sp,p) in zip(sents,voices):
        x=tts(s,v,sp,p)*0.5; i=int(t*SR); y[i:i+len(x)]+=x[:len(y)-i]; truth.append([t,t+len(x)/SR]); t+=len(x)/SR+rng.uniform(1.2,2.5)
    return y, truth
def music(total=30.0):
    t=np.arange(int(total*SR))/SR; y=np.zeros_like(t)
    chords=[[220,277.2,329.6],[196,246.9,293.7],[174.6,220,261.6],[196,246.9,329.6]]
    for k in range(int(total/2)):
        seg=(t>=2*k)&(t<2*k+2); 
        for f in chords[k%4]:
            for h,a in ((1,1),(2,.4),(3,.2),(4,.1)): y[seg]+=a*np.sin(2*np.pi*f*h*t[seg])*np.exp(-(t[seg]-2*k)*1.2)
    # melodia (voz de sintetizador, faixa da fala) + bateria
    mel=[440,494,523,587,659,587,523,494]
    for k in range(int(total*2)):
        seg=(t>=k/2)&(t<k/2+0.45); f=mel[k%8]; y[seg]+=0.6*np.sin(2*np.pi*f*t[seg]+2*np.sin(2*np.pi*5*t[seg]))*np.exp(-(t[seg]-k/2)*3)
    for k in range(int(total*2)):
        i=int(k/2*SR); n=int(0.12*SR); y[i:i+n]+=1.5*np.sin(2*np.pi*np.cumsum(np.geomspace(150,45,n))/SR)*np.exp(-np.arange(n)/(0.04*SR))
        if k%2: y[i:i+n]+=0.5*rng.standard_normal(n)*np.exp(-np.arange(n)/(0.03*SR))
    return 0.25*y/np.abs(y).max()
def noise(total=30.0, kind="traffic"):
    n=int(total*SR); w=rng.standard_normal(n)
    if kind=="traffic": y=np.cumsum(w); y-=np.convolve(y,np.ones(800)/800,"same"); y/=np.sqrt(np.mean(y**2)); y*=0.03*(1+0.5*np.sin(2*np.pi*0.1*np.arange(n)/SR))
    else: y=w*0.05  # ruído branco (ventilador / chiado)
    return y
def save(name,y):
    pcm=(np.clip(y,-1,1)*32767).astype("<i2"); w=wave.open(f"{name}.wav","wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
sp,truth=speech_track(); mu=music(); tr=noise(kind="traffic"); wh=noise(kind="white")
sc={"fala":(sp,truth),"musica":(mu,[]),"ruido_transito":(tr,[]),"ruido_branco":(wh,[]),"fala+musica":(sp+mu*0.5,truth),"fala+ruido":(sp+tr*0.6,truth)}
for k,(y,tt) in sc.items(): save(k,y)
json.dump({k:v[1] for k,v in sc.items()},open("truth.json","w"))
print({k:round(float(np.sqrt(np.mean(v[0]**2))),3) for k,v in sc.items()}, truth)
