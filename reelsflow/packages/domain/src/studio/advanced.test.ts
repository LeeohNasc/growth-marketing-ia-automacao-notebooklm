import { describe, expect, it } from "vitest";
import { baseTransform, sourceAt, transformAt, transitionAt } from "./advanced";
import { EMPTY_STUDIO, addClip, makeClip, totalDuration, clipDuration, freezeAt, locate, updateAdvanced, splitAt, normalizeStudio, removeSourceRange, normalizeWatermark, watermarkRect } from "./timeline";
import { silentRanges } from "./waveform";

const cfg = () => addClip(addClip(EMPTY_STUDIO, makeClip("a","m1",10)), makeClip("b","m2",6));
describe("Studio RC3", () => {
  it("velocidade altera tempo, corte e posição absoluta da origem", () => {
    const c=updateAdvanced(cfg(),"a",{speed:2});
    expect(totalDuration(c)).toBe(11);
    expect(locate(c,2)?.sourceS).toBe(4);
    expect(splitAt(c,2,"c").clips.map(x=>[x.inS,x.outS,clipDuration(x)])).toEqual([[0,4,2],[4,10,3],[0,6,6]]);
    expect(normalizeStudio(c)).toEqual(c);
  });
  it("congela quadro no instante original e mantém o vídeo", () => {
    const original=updateAdvanced(cfg(),"a",{speed:2});
    const c=freezeAt(original,2,"right","freeze");
    expect(totalDuration(c)).toBe(13);
    expect(c.clips.map(x=>x.id)).toEqual(["a","freeze","right","b"]);
    expect(locate(c,3)?.sourceS).toBe(4);
    expect(locate(c,3)?.clip.muted).toBe(true);
    expect(normalizeStudio(c).clips[1]?.freezeFrameS).toBe(4);
  });
  it("limita parâmetros e interpola os quadros-chave", () => {
    const c=updateAdvanced(cfg(),"a",{speed:10,rotation:300,opacity:-2,keyframes:[{sourceS:0,...baseTransform({})},{sourceS:4,...baseTransform({rotation:90,opacity:.5})}]});
    expect(c.clips[0]).toMatchObject({speed:4,rotation:180,opacity:0});
    expect(transformAt(c.clips[0]!,2)).toMatchObject({rotation:45,opacity:.75});
    expect(sourceAt(c.clips[0]!,1)).toBe(4);
  });
  it("transição simétrica sem alterar duração", () => {
    const c=updateAdvanced(cfg(),"a",{transition:{kind:"white",seconds:2}});
    expect(transitionAt(c.clips,0,9.5,clipDuration)).toMatchObject({color:"white",alpha:.5});
    expect(transitionAt(c.clips,1,0,clipDuration)).toMatchObject({color:"white",alpha:1});
    expect(totalDuration(c)).toBe(16);
  });
  it("detecta silêncio por PCM e remove somente o intervalo escolhido", () => {
    const peaks=new Float32Array(40).fill(.4);peaks.fill(.01,10,30);
    expect(silentRanges({durationS:2,peaks},0,2)).toEqual([{from:.5,to:1.5}]);
    const c=removeSourceRange(cfg(),"a",2,4,"c");
    expect(c.clips.map(x=>[x.id,x.inS,x.outS])).toEqual([["a",0,2],["c",4,10],["b",0,6]]);
    expect(totalDuration(c)).toBe(14);
  });
  it("imagem livre normalizada mantém proporção e limites", () => {
    const w=normalizeWatermark({mediaId:"00000000-0000-4000-8000-000000000001",size:.8,free:true,x:1,y:0,rotation:40,startS:1,endS:2})!;
    expect(w).toMatchObject({free:true,rotation:40,startS:1,endS:2});
    expect(watermarkRect(w,{width:100,height:50},1000,1000)).toEqual({x:200,y:0,w:800,h:400});
  });
});

import { addOverlay, activeOverlays, normalizeOverlays } from "./overlay";
it("duas sobreposições concorrentes, com limite de uma por trilha",()=>{
  const a=addOverlay(cfg(),{id:"v2",mediaId:"m2",sourceDurationS:6,atS:0})!;
  const b=addOverlay(a,{id:"v3",mediaId:"m2",sourceDurationS:6,atS:0,track:3})!;
  expect(activeOverlays(b,1).map(o=>o.overlay.id)).toEqual(["v2","v3"]);
  expect(normalizeOverlays(b.overlays,16)).toEqual(b.overlays);
});
