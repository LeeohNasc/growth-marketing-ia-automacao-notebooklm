"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Mic, Square } from "lucide-react";
import { ALL_FORMATS, AudioSample, AudioSampleSource, BlobSource, BufferTarget, Input, Mp4OutputFormat, Output } from "mediabunny";
import { canMixAudio, PcmReader } from "@/lib/split/render";

/** Arquivo real AAC M4A, usando a mesma infraestrutura de áudio do renderizador. */
async function convertRecording(blob: Blob) {
  if (!(await canMixAudio())) throw new Error("Este navegador não consegue codificar áudio AAC.");
  const input = new Input({source: new BlobSource(blob), formats: ALL_FORMATS});
  let output: Output | undefined;
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error("Não foi encontrado áudio na gravação.");
    const duration = Math.min(60, await input.computeDuration());
    if (!(duration > .1)) throw new Error("Grave pelo menos um segundo.");
    const target = new BufferTarget();
    output = new Output({format: new Mp4OutputFormat({fastStart:"in-memory"}), target});
    const audio = new AudioSampleSource({codec:"aac", bitrate:128000});
    output.addAudioTrack(audio);
    await output.start();
    const reader = new PcmReader(track, 0, duration, false);
    const frames = Math.floor(duration * 48000);
    for (let i = 0; i < frames; i += 4096) {
      const len = Math.min(4096, frames-i), [l,r] = await reader.read(len);
      const data = new Float32Array(len*2); data.set(l); data.set(r,len);
      const sample = new AudioSample({data,format:"f32-planar",numberOfChannels:2,sampleRate:48000,timestamp:i/48000});
      try { await audio.add(sample); } finally { sample.close(); }
    }
    await output.finalize();
    if (!target.buffer) throw new Error("Não foi possível finalizar a gravação.");
    return new File([target.buffer], "Narração.m4a", {type:"audio/mp4"});
  } catch (e) { await output?.cancel().catch(() => {}); throw e; }
  finally { input.dispose(); }
}

export function Narration({disabled, hasMusic, onUse}: {disabled: boolean; hasMusic: boolean; onUse: (f:File) => Promise<boolean>}) {
  const [state,setState] = useState<"idle"|"request"|"recording"|"converting"|"ready"|"uploading">("idle");
  const [message,setMessage] = useState("");
  const [file,setFile] = useState<File|null>(null);
  const preview=useRef<HTMLAudioElement|null>(null);
  const recorder = useRef<MediaRecorder|null>(null), stream = useRef<MediaStream|null>(null), timer = useRef<ReturnType<typeof setTimeout>|null>(null);
  const alive = useRef(true);
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current=null; if (recorder.current?.state === "recording") recorder.current.stop(); };
  useEffect(() => { alive.current = true; return () => { alive.current=false; if (timer.current) clearTimeout(timer.current); if(recorder.current?.state==="recording") recorder.current.stop(); stream.current?.getTracks().forEach(t=>t.stop()); }; },[]);
  useEffect(() => { if(!file || state!=="ready" || !preview.current)return; const u=URL.createObjectURL(file); preview.current.src=u; return ()=>URL.revokeObjectURL(u); },[file,state]);
  async function start() {
    setMessage(""); setState("request");
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("Microfone indisponível neste navegador.");
      const media=await navigator.mediaDevices.getUserMedia({audio:true});
      if(!alive.current) {media.getTracks().forEach(t=>t.stop());return;}
      stream.current=media;
      const mime=["audio/webm;codecs=opus","audio/mp4"].find(t=>MediaRecorder.isTypeSupported(t));
      const r = new MediaRecorder(media,mime?{mimeType:mime}:undefined);
      recorder.current=r; const chunks:Blob[]=[];
      r.ondataavailable=e=>{if(e.data.size) chunks.push(e.data);};
      r.onstop=async()=>{
        media.getTracks().forEach(t=>t.stop()); stream.current=null;
        if(!alive.current)return;
        setState("converting");
        try {const f=await convertRecording(new Blob(chunks,{type:r.mimeType})); if(alive.current){setFile(f);setState("ready");}}
        catch(e){if(alive.current){setMessage(e instanceof Error?e.message:"Falha na conversão.");setState("idle");}}
      };
      r.onerror=()=>{stop(); media.getTracks().forEach(t=>t.stop()); if(alive.current)setMessage("Falha durante a gravação.");};
      r.start(250); setState("recording"); timer.current=setTimeout(stop,60000);
    } catch(e){stream.current?.getTracks().forEach(t=>t.stop());if(alive.current){setState("idle");setMessage(e instanceof Error?e.message:"Não foi possível acessar o microfone.");}}
  }
  return <section className="grid gap-2 rounded-md border p-2">
    <h3 className="text-sm font-semibold">Narração</h3>
    <p className="text-xs text-muted-foreground">Grave até 60 s. Ouça antes de salvar na Biblioteca. A narração usa a faixa de áudio de fundo{hasMusic?" e substitui a música atual":""}.</p>
    {state==="idle"&&<Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>void start()}><Mic/> Gravar microfone</Button>}
    {state==="recording"&&<Button type="button" size="sm" variant="outline" onClick={stop}><Square/> Parar gravação</Button>}
    {state==="request"||state==="converting"||state==="uploading"?<p role="status" className="text-xs">{state==="request"?"Aguardando microfone…":state==="converting"?"Preparando áudio…":"Salvando áudio…"}</p>:null}
    {state==="ready"&&file&&<><audio controls ref={preview} className="w-full" aria-label="Ouvir narração gravada"/><div className="flex flex-wrap gap-2"><Button type="button" size="sm" disabled={disabled} onClick={async()=>{setState("uploading"); const ok=await onUse(file); if(alive.current){if(ok){setFile(null);setState("idle");}else setState("ready");}}}>{hasMusic?"Substituir música pela narração":"Usar narração"}</Button><Button type="button" size="sm" variant="ghost" onClick={()=>{setFile(null);setState("idle");}}>Descartar</Button></div></>}
    {message&&<p role="alert" className="text-xs text-destructive">{message}</p>}
  </section>;
}
