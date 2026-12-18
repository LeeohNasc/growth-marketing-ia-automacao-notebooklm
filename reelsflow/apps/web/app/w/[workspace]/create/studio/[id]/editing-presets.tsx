"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { baseTransform, clipSpeed, normalizeColor, setClipColor, updateClip, updateAdvanced, setStudioFormat, STUDIO_FORMATS, type StudioFormat, type StudioClip, type StudioConfig, type ClipTransform, type ClipColor } from "@reelsflow/domain";
type Preset = {name: string; transform: ClipTransform; speed: number; volume: number; color?: ClipColor; format: StudioFormat};
function parse(raw: string): Preset[] {
  try { const rows = JSON.parse(raw); if(!Array.isArray(rows))return [];
    return rows.slice(0,20).flatMap((r):Preset[]=>typeof r?.name==="string"&&r.name.trim()&&STUDIO_FORMATS.includes(r.format)?[{name:r.name.slice(0,40),transform:baseTransform(r.transform??{}),speed:clipSpeed(r),volume:Number.isFinite(r.volume)?Math.min(2,Math.max(0,r.volume)):1,color:normalizeColor(r.color),format:r.format}]:[]);
  } catch{return [];}
}
export function EditingPresets({scope,clip,format,disabled,onApply}:{scope:string;clip:StudioClip;format:StudioFormat;disabled:boolean;onApply:(f:(c:StudioConfig)=>StudioConfig)=>void}) {
  const key="zellon:editing-presets:"+scope;
  const [rows,setRows]=useState<Preset[]>([]),[name,setName]=useState(""),[entry,setEntry]=useState(""),[error,setError]=useState("");
  useEffect(()=>{const timer=setTimeout(()=>{try{setRows(parse(localStorage.getItem(key)??"[]"));}catch{setRows([]);}setEntry("");},0);return ()=>clearTimeout(timer);},[key]);
  function persist(next:Preset[]) {try{localStorage.setItem(key,JSON.stringify(next));setRows(next);setError("");}catch{setError("Não foi possível salvar neste dispositivo.");}}
  return <details className="rounded-md border p-2">
    <summary className="cursor-pointer text-sm font-medium">Presets de edição</summary>
    <div className="mt-2 grid gap-2">
      <p className="text-xs text-muted-foreground">Reutilize formato, cor, velocidade, enquadramento e volume. Salvo neste navegador. Aplicar substitui os ajustes e os quadros-chave do clipe, sem copiar mídia.</p>
      <div className="flex gap-1"><Input aria-label="Nome do preset" value={name} maxLength={40} placeholder="Nome do preset" onChange={e=>setName(e.target.value)}/><Button type="button" size="sm" disabled={!name.trim()||disabled||rows.length>=20&&!rows.some(r=>r.name===name.trim())} onClick={()=>{const n=name.trim();persist([...rows.filter(r=>r.name!==n),{name:n,transform:baseTransform(clip),speed:clipSpeed(clip),volume:clip.volume,format,color:clip.color}]);setEntry(n);setName("");}}>Salvar</Button></div>
      <NativeSelect aria-label="Preset salvo" value={entry} onChange={e=>setEntry(e.target.value)}><option value="">Escolher preset</option>{rows.map(r=><option key={r.name} value={r.name}>{r.name}</option>)}</NativeSelect>
      <div className="flex flex-wrap gap-1"><Button type="button" size="sm" variant="outline" disabled={!entry||disabled} onClick={()=>{const p=rows.find(r=>r.name===entry);if(p)onApply(c=>{let n=setStudioFormat(c,p.format);n=updateClip(n,clip.id,{...p.transform,volume:p.volume});n=updateAdvanced(n,clip.id,{speed:p.speed,rotation:p.transform.rotation,opacity:p.transform.opacity,keyframes:undefined});return setClipColor(n,clip.id,p.color??null);});}}>Aplicar ao clipe</Button><Button size="sm" type="button" variant="ghost" disabled={!entry} onClick={()=>{persist(rows.filter(r=>r.name!==entry));setEntry("");}}>Excluir preset</Button></div>
      {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  </details>;
}
