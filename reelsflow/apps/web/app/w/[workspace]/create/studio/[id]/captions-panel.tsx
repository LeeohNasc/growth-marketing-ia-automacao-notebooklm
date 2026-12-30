"use client";
import { useEffect, useRef, useState } from "react";
import { Download, FileText, FileUp, Plus, Trash2, Wand2 } from "lucide-react";
import {
  CAPTION_PRESET_IDS,
  CAPTION_ANIMS,
  CAPTION_ANIM_LABEL,
  type CaptionAnim,
  CAPTION_PRESET_LABEL,
  TRANSCRIBE_LANGUAGES,
  TRANSCRIBE_SPOKEN,
  captionsOnTimeline,
  captionsToSrt,
  captionsToVtt,
  clipStarts,
  parseSrt,
  removeCue,
  removeTrack,
  setCaptionStyle,
  setTrack,
  timelineToSource,
  updateCue,
  type CaptionPreset,
  type StudioCaptions,
  type StudioConfig,
  type TranscribeLanguage,
  type TranscribeSpoken,
  formatClock,
  flagCaptions,
  suggestCaptionFixes,
  applyCaptionFix,
  normalizeGlossary,
  type ReusableTranscript,
  type ReuseVerdict,
} from "@reelsflow/domain";

export type SavedLookup = ReuseVerdict;
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { FontPicker } from "@/components/creative/font-picker";
import { cn } from "@/lib/utils";
import { LibrarySelect } from "@/components/creative/library-prefs";

const CAPTION_PRESET_OPTIONS = CAPTION_PRESET_IDS.map((p) => ({ id: p, label: CAPTION_PRESET_LABEL[p] }));

export type CaptionSaveState = "idle" | "pending" | "saved" | "error" | "unavailable";
export type TranscribeState = { phase: "idle" | "running" | "error"; message?: string };

const LANG_LABEL: Record<TranscribeLanguage, string> = { pt: "Português", en: "Inglês", es: "Espanhol" };
const fmt = (s: number) => formatClock(s, true);
/** Quantos trechos a lista mostra de uma vez (a edição longa continua possível pela busca no tempo). */
const LIST_LIMIT = 150;

/**
 * M5 — painel de legendas. Os tempos editados aqui são do VÍDEO ORIGINAL (as legendas ficam presas à origem e
 * acompanham os cortes). "Ir" leva o cursor ao ponto correspondente da linha do tempo.
 */
export function CaptionsPanel({
  cfg,
  caps,
  t,
  edit,
  mediaNames,
  focusMedia,
  saveState,
  transcribe,
  fontError,
  onChange,
  onTranscribe,
  onSeek,
  findSaved,
  onUseSaved,
}: {
  cfg: StudioConfig;
  caps: StudioCaptions;
  t: number;
  edit: boolean;
  mediaNames: Record<string, string>;
  focusMedia: string | null;
  saveState: CaptionSaveState;
  transcribe: TranscribeState;
  fontError: string | null;
  onChange: (next: StudioCaptions) => void;
  onTranscribe: (mediaId: string, spoken: TranscribeSpoken, target: TranscribeLanguage | null) => void;
  onSeek: (t: number) => void;
  /** V5.0: procura transcrição salva compatível (mesmo arquivo, workspace), sem IA */
  findSaved?: (mediaId: string) => Promise<SavedLookup>;
  onUseSaved?: (mediaId: string, saved: ReusableTranscript) => void;
}) {
  const mediaIds = [...new Set(cfg.clips.map((c) => c.mediaId))];
  const [picked, setPicked] = useState<string | null>(null);
  const media = picked && mediaIds.includes(picked) ? picked : focusMedia && mediaIds.includes(focusMedia) ? focusMedia : (mediaIds[0] ?? null);
  // V5.0: transcrição salva compatível com este vídeo (consulta ao trocar de vídeo; nunca aplicada sozinha)
  const [saved, setSaved] = useState<{ media: string; v: SavedLookup } | null>(null);
  useEffect(() => {
    if (!media || !findSaved) return;
    let alive = true;
    void findSaved(media).then(
      (v) => alive && setSaved({ media, v }),
      () => alive && setSaved({ media, v: { kind: "none" } }),
    );
    return () => {
      alive = false;
    };
  }, [media, findSaved, transcribe.phase]);
  const savedNow = saved && saved.media === media ? saved.v : null;
  const track = media ? caps.tracks[media] : undefined;
  const [lang, setLang] = useState<TranscribeLanguage>(track?.language ?? "pt");
  // idioma FALADO (o que está no áudio; "auto" detecta) é separado do idioma DESEJADO das legendas ("same" = sem tradução)
  const [spoken, setSpoken] = useState<TranscribeSpoken>("auto");
  const [target, setTarget] = useState<TranscribeLanguage | "same">(track?.language ?? "pt");
  const [srtMsg, setSrtMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const st = caps.style;

  /** Tempo da timeline de um instante da origem (primeiro clipe da mídia que o contém). */
  const toTimeline = (mediaId: string, s: number): number | null => {
    const starts = clipStarts(cfg);
    for (let i = 0; i < cfg.clips.length; i++) {
      const c = cfg.clips[i]!;
      if (c.mediaId === mediaId && s >= c.inS && s < c.outS) return starts[i]! + (s - c.inS);
    }
    return null;
  };

  async function importSrt(file: File) {
    setSrtMsg(null);
    if (!media) return;
    if (file.size > 2_000_000) return setSrtMsg("Arquivo grande demais (máximo 2 MB).");
    const r = parseSrt(await file.text());
    if (!r.ok || !r.cues.length) return setSrtMsg("Não foi possível ler o arquivo de legendas (SRT ou VTT).");
    const prefix = `s${Date.now().toString(36)}`;
    onChange(setTrack(caps, media, { language: lang, source: "srt", cues: r.cues.map((c, i) => ({ id: `${prefix}${i}`, ...c })) }));
    setSrtMsg(`${r.cues.length} legendas importadas (tempos do vídeo original).`);
  }

  function addHere() {
    const loc = timelineToSource(cfg, t);
    if (!loc) return;
    const cur = caps.tracks[loc.mediaId];
    const clip = cfg.clips.find((c) => c.id === loc.clipId)!;
    const s = loc.sourceS;
    const e = Math.min(clip.outS, s + 2);
    if (e - s < 0.25) return;
    const id = `m${Date.now().toString(36)}`;
    onChange(setTrack(caps, loc.mediaId, { language: cur?.language ?? lang, source: cur?.source ?? "manual", cues: [...(cur?.cues ?? []), { id, s, e, t: "Nova legenda" }] }));
    setPicked(loc.mediaId);
  }

  function downloadSubs(kind: "srt" | "vtt") {
    const cues = captionsOnTimeline(cfg, caps);
    const text = kind === "srt" ? captionsToSrt(cues) : captionsToVtt(cues);
    const url = URL.createObjectURL(new Blob([text], { type: kind === "srt" ? "application/x-subrip" : "text/vtt" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `legendas.${kind}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const cues = track?.cues ?? [];
  // começa a lista perto do cursor (listas longas)
  const here = media ? timelineToSource(cfg, t) : null;
  const firstIdx = here && here.mediaId === media ? Math.max(0, cues.findIndex((c) => c.e >= here.sourceS) - 5) : 0;
  const shown = cues.slice(firstIdx, firstIdx + LIST_LIMIT);
  const anyCues = Object.values(caps.tracks).some((x) => x.cues.length > 0);
  // V3.1: revisão antes de publicar (a transcrição pode ter ouvido errado)
  const flagged = Object.values(caps.tracks).reduce((n, x) => n + flagCaptions(x.cues).length, 0);
  const firstFlag = track ? flagCaptions(track.cues)[0] : undefined;
  // V4: o destaque palavra a palavra só é exato quando a transcrição trouxe tempos reais por palavra
  // V4 2.2: glossário do cliente (nomes e termos) para SUGERIR correções da transcrição; salvo neste navegador por workspace
  const glossaryKey = typeof window !== "undefined" ? `zellon.glossario.${window.location.pathname.split("/")[2] ?? ""}` : "";
  const [glossary, setGlossary] = useState<string[]>(() => {
    try {
      return normalizeGlossary(JSON.parse(globalThis.localStorage?.getItem(glossaryKey) ?? "[]"));
    } catch {
      return [];
    }
  });
  const saveGlossary = (text: string) => {
    const g = normalizeGlossary(text.split(","));
    setGlossary(g);
    try {
      globalThis.localStorage?.setItem(glossaryKey, JSON.stringify(g));
    } catch {
      /* armazenamento indisponível: vale só nesta sessão */
    }
  };
  const fixes = media && track ? suggestCaptionFixes(track.cues, glossary) : [];
  const estimatedWords = !!track && track.cues.length > 0 && track.cues.every((c) => !c.words?.length);

  return (
    <div className="grid gap-3" data-testid="captions-panel">
      <div className="flex min-h-0 items-center justify-end gap-2 empty:hidden">
        {/* Studio 5.0: o título visível já está no topo do painel contextual. */}
        <h2 className="sr-only">Legendas</h2>
        <span className={cn("text-[11px]", saveState === "error" || saveState === "unavailable" ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
          {saveState === "pending" ? "Salvando…" : saveState === "saved" ? "Salvas" : saveState === "error" ? "Erro ao salvar" : saveState === "unavailable" ? "Não salvas" : ""}
        </span>
      </div>
      {saveState === "unavailable" && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
          Este ambiente ainda não guarda legendas (atualização do banco pendente). Elas funcionam na prévia e na exportação desta sessão, mas se perdem ao fechar a página. Exporte o SRT para guardar.
        </p>
      )}
      {fontError && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
          {fontError}
        </p>
      )}
      {!mediaIds.length && <p className="text-xs text-muted-foreground">Adicione um clipe para criar legendas.</p>}

      {media && (
        <section className="grid gap-2 rounded-lg border p-2" aria-label="Origem das legendas">
          <label className="grid gap-1 text-[11px] text-muted-foreground">
            Vídeo
            <NativeSelect value={media} onChange={(e) => setPicked(e.target.value)}>
              {mediaIds.map((id) => (
                <option key={id} value={id}>
                  {mediaNames[id] ?? "Vídeo"}
                  {caps.tracks[id]?.cues.length ? ` (${caps.tracks[id]!.cues.length})` : ""}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="grid gap-1 text-[11px] text-muted-foreground">
            Idioma falado
            <NativeSelect value={spoken} onChange={(e) => setSpoken(TRANSCRIBE_SPOKEN.find((l) => l === e.target.value) ?? "auto")} disabled={!edit} data-testid="captions-spoken">
              <option value="auto">Detectar automaticamente</option>
              {TRANSCRIBE_LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {LANG_LABEL[l]}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="grid gap-1 text-[11px] text-muted-foreground">
            Idioma das legendas
            <NativeSelect
              value={target}
              onChange={(e) => {
                const v = TRANSCRIBE_LANGUAGES.find((l) => l === e.target.value) ?? "same";
                setTarget(v);
                if (v !== "same") setLang(v); // SRT importado e legendas manuais seguem o idioma escolhido
              }}
              disabled={!edit}
              data-testid="captions-target"
            >
              <option value="same">Igual ao falado (sem tradução)</option>
              {TRANSCRIBE_LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {LANG_LABEL[l]}
                </option>
              ))}
            </NativeSelect>
            <span className="text-[10px] leading-snug">Se for diferente do falado, as legendas são traduzidas pela IA, com os mesmos tempos.</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => onTranscribe(media, spoken, target === "same" ? null : target)} disabled={!edit || transcribe.phase === "running"} data-testid="captions-transcribe">
              <Wand2 className="size-3.5" aria-hidden /> {transcribe.phase === "running" ? "Processando…" : "Gerar legendas"}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={!edit}>
              <FileUp className="size-3.5" aria-hidden /> Importar SRT
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".srt,.vtt,application/x-subrip,text/vtt,text/plain"
              className="hidden"
              data-testid="captions-srt-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void importSrt(f);
              }}
            />
            {savedNow?.kind === "reusable" && onUseSaved && (
              <Button type="button" size="sm" variant="outline" onClick={() => onUseSaved(media, savedNow.best)} disabled={!edit || transcribe.phase === "running"} data-testid="captions-use-saved">
                <FileText className="size-3.5" aria-hidden /> Usar transcrição salva
              </Button>
            )}
            {track && (
              <Button type="button" size="sm" variant="ghost" onClick={() => onChange(removeTrack(caps, media))} disabled={!edit}>
                <Trash2 className="size-3.5" aria-hidden /> Remover
              </Button>
            )}
          </div>
          {savedNow?.kind === "reusable" && (
            <p className="text-[11px] text-muted-foreground" data-testid="captions-saved-info">
              Transcrição salva deste arquivo:{" "}
              {[savedNow.best.language ? LANG_LABEL[savedNow.best.language as TranscribeLanguage] ?? savedNow.best.language : null, `${savedNow.best.segments.length} trechos`, savedNow.best.wordTimes === "real" ? "tempo por palavra" : "sem tempo por palavra", new Date(savedNow.best.createdAt).toLocaleDateString("pt-BR")].filter(Boolean).join(" · ")}
              . Usar não consome cota{track?.cues.length ? " e substitui as legendas atuais deste vídeo (dá para desfazer)" : ""}.
            </p>
          )}
          {savedNow?.kind === "incompatible" && (
            <p className="text-[11px] text-muted-foreground" data-testid="captions-saved-info">
              {savedNow.reason === "file_changed" ? "Há transcrição antiga, mas de outra versão do arquivo: não é reutilizada." : "Há transcrição salva, mas em outro idioma."}
            </p>
          )}
          {transcribe.phase === "running" && transcribe.message && (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {transcribe.message}
            </p>
          )}
          {transcribe.phase === "error" && transcribe.message && (
            <p role="alert" className="text-xs text-destructive">
              {transcribe.message}
            </p>
          )}
          {srtMsg && <p className="text-xs text-muted-foreground">{srtMsg}</p>}
        </section>
      )}

      <section className="grid gap-2 rounded-lg border p-2" aria-label="Estilo das legendas">
        <label className="grid gap-1 text-[11px] text-muted-foreground">
          Estilo
          <LibrarySelect kind="caption" label="Estilo da legenda" testId="captions-preset" options={CAPTION_PRESET_OPTIONS} value={st.preset} disabled={!edit} onChange={(v) => onChange(setCaptionStyle(caps, { preset: v as CaptionPreset }))} />
        </label>
        <div className="grid gap-1 text-[11px] text-muted-foreground">
          Fonte
          <FontPicker label="Fonte da legenda" value={st.font} disabled={!edit} onChange={(font) => onChange(setCaptionStyle(caps, { font }))} />
        </div>
        <label className="grid grid-cols-[5rem_minmax(0,1fr)_3rem] items-center gap-2 text-sm">
          <span className="text-muted-foreground">Tamanho</span>
          <input type="range" min={0.03} max={0.12} step={0.005} value={st.size} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { size: Number(e.target.value) }))} className="accent-[var(--color-primary)]" />
          <span className="text-right text-xs tabular-nums text-muted-foreground">{Math.round(st.size * 1000) / 10}%</span>
        </label>
        <label className="grid grid-cols-[5rem_minmax(0,1fr)_3rem] items-center gap-2 text-sm">
          <span className="text-muted-foreground">Altura</span>
          <input type="range" min={0.1} max={0.95} step={0.01} value={st.y} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { y: Number(e.target.value) }))} className="accent-[var(--color-primary)]" />
          <span className="text-right text-xs tabular-nums text-muted-foreground">{Math.round(st.y * 100)}%</span>
        </label>
        <label className="grid grid-cols-[5rem_minmax(0,1fr)_3rem] items-center gap-2 text-sm">
          <span className="text-muted-foreground">Palavras</span>
          <input type="range" min={1} max={12} step={1} value={st.maxWords} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { maxWords: Number(e.target.value) }))} className="accent-[var(--color-primary)]" />
          <span className="text-right text-xs tabular-nums text-muted-foreground">{st.maxWords}</span>
        </label>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={st.uppercase} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { uppercase: e.target.checked }))} /> Maiúsculas
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={st.wordHighlight} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { wordHighlight: e.target.checked }))} /> Destacar palavra falada
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={st.box} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { box: e.target.checked }))} /> Tarja
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={st.stroke} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { stroke: e.target.checked }))} /> Contorno
          </label>
        </div>
        <div className="flex flex-wrap gap-3">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Cor
            <input type="color" value={st.color} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { color: e.target.value }))} className="h-7 w-10 cursor-pointer rounded border bg-transparent" aria-label="Cor da legenda" />
          </label>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Destaque
            <input type="color" value={st.highlight} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { highlight: e.target.value }))} className="h-7 w-10 cursor-pointer rounded border bg-transparent" aria-label="Cor do destaque" />
          </label>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={!!st.shadow} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { shadow: e.target.checked }))} /> Sombra
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={st.reveal === "words"} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { reveal: e.target.checked ? "words" : undefined }))} /> Palavra por palavra
          </label>
        </div>
        <label className="grid gap-1 text-[11px] text-muted-foreground">
          Animação de cada bloco
          <LibrarySelect kind="caption-anim" label="Animação da legenda" neutral={["none"]} options={CAPTION_ANIMS.map((a) => ({ id: a, label: CAPTION_ANIM_LABEL[a] }))} value={st.anim ?? "none"} disabled={!edit} onChange={(v) => onChange(setCaptionStyle(caps, { anim: v as CaptionAnim }))} />
        </label>
        {st.stroke && (
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <label className="flex items-center gap-2">
              Contorno
              <input type="color" value={st.strokeColor ?? "#000000"} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { strokeColor: e.target.value }))} className="h-7 w-10 cursor-pointer rounded border bg-transparent" aria-label="Cor do contorno" />
            </label>
            <label className="flex min-w-40 flex-1 items-center gap-2">
              Espessura
              <input type="range" min={0.02} max={0.3} step={0.01} value={st.strokeWidth ?? 0.14} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { strokeWidth: Number(e.target.value) }))} className="flex-1 accent-[var(--color-primary)]" aria-label="Espessura do contorno" />
            </label>
          </div>
        )}
        {st.box && (
          <div className="grid gap-1.5 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2">
                Tarja
                <input type="color" value={st.boxColor ?? "#000000"} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { boxColor: e.target.value }))} className="h-7 w-10 cursor-pointer rounded border bg-transparent" aria-label="Cor da tarja" />
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={st.boxMode === "word"} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { boxMode: e.target.checked ? "word" : "block" }))} /> Só atrás da palavra falada
              </label>
            </div>
            <label className="grid grid-cols-[5rem_minmax(0,1fr)_3rem] items-center gap-2">
              <span>Opacidade</span>
              <input type="range" min={0.1} max={1} step={0.05} value={st.boxOpacity ?? 0.62} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { boxOpacity: Number(e.target.value) }))} className="accent-[var(--color-primary)]" aria-label="Opacidade da tarja" />
              <span className="text-right tabular-nums">{Math.round((st.boxOpacity ?? 0.62) * 100)}%</span>
            </label>
            <label className="grid grid-cols-[5rem_minmax(0,1fr)_3rem] items-center gap-2">
              <span>Cantos</span>
              <input type="range" min={0} max={0.6} step={0.05} value={st.boxRadius ?? 0.25} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { boxRadius: Number(e.target.value) }))} className="accent-[var(--color-primary)]" aria-label="Arredondamento da tarja" />
              <span className="text-right tabular-nums">{Math.round((st.boxRadius ?? 0.25) * 100)}%</span>
            </label>
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">O destaque e o &quot;palavra por palavra&quot; só funcionam quando há tempo de cada palavra (SRT ou transcrição com palavras).</p>
      </section>

      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={addHere} disabled={!edit || !cfg.clips.length}>
          <Plus className="size-3.5" aria-hidden /> Legenda no cursor
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => downloadSubs("srt")} disabled={!anyCues} data-testid="captions-download-srt">
          <Download className="size-3.5" aria-hidden /> Baixar SRT
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => downloadSubs("vtt")} disabled={!anyCues} data-testid="captions-download-vtt">
          <Download className="size-3.5" aria-hidden /> Baixar VTT
        </Button>
      </div>

      <section className="grid gap-2 rounded-lg border p-2" aria-label="Revisão inteligente">
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={!!st.emphasis} disabled={!edit} data-testid="captions-emphasis" onChange={(e) => onChange(setCaptionStyle(caps, { emphasis: e.target.checked ? "#ffd400" : undefined }))} />
          Destacar a palavra importante de cada bloco (números, siglas, palavras-chave)
          {st.emphasis && <input type="color" value={st.emphasis} disabled={!edit} onChange={(e) => onChange(setCaptionStyle(caps, { emphasis: e.target.value }))} className="h-6 w-8 cursor-pointer rounded border bg-transparent" aria-label="Cor das palavras importantes" />}
        </label>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={!!st.balance} disabled={!edit} data-testid="captions-balance" onChange={(e) => onChange(setCaptionStyle(caps, { balance: e.target.checked || undefined }))} />
          Equilibrar as linhas (evita uma palavra sozinha na última linha)
        </label>
        <label className="grid gap-1 text-xs">
          Glossário (nomes e termos corretos, separados por vírgula)
          <input className="h-8 rounded-md border bg-background px-2 text-xs" defaultValue={glossary.join(", ")} placeholder="Ex.: Zellon, Reels, sua marca" onBlur={(e) => saveGlossary(e.target.value)} data-testid="captions-glossary" />
        </label>
        {fixes.length > 0 && (
          <ul className="grid gap-1" aria-label="Correções sugeridas" data-testid="captions-fixes">
            {fixes.slice(0, 8).map((f) => (
              <li key={`${f.cueId}-${f.index}`} className="flex items-center justify-between gap-2 text-[11px]">
                <span>Sugestão: “{f.from}” → “{f.to}” (glossário)</span>
                <Button type="button" size="sm" variant="outline" disabled={!edit} onClick={() => media && onChange(applyCaptionFix(caps, media, f))}>Aplicar</Button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] text-muted-foreground">As sugestões nunca são aplicadas sozinhas. O tempo de cada palavra é preservado.</p>
      </section>
      {estimatedWords && (
        <p className="text-[11px] text-muted-foreground" data-testid="captions-estimated-words">
          Tempos de cada palavra estimados: esta legenda não tem tempos reais por palavra (transcrição anterior à V4, SRT ou texto manual). O destaque palavra a palavra é aproximado.
        </p>
      )}
      {flagged > 0 && (
        <p role="status" data-testid="captions-review" className="rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-[11px]">
          <span className="font-semibold">Revise antes de publicar:</span> {flagged} trecho(s) com possível palavra sensível (a transcrição automática pode ter ouvido errado)
          {firstFlag ? <>, ex.: “{firstFlag.words[0]}” — {firstFlag.t}</> : "."}
        </p>
      )}
      {media && cues.length > 0 && (
        <ul className="grid gap-2" aria-label="Trechos da legenda">
          {firstIdx > 0 && <li className="text-[11px] text-muted-foreground">… {firstIdx} trechos antes (mova o cursor para vê-los)</li>}
          {shown.map((c, k) => {
            const tl = toTimeline(media, c.s);
            // Studio 5.0: destaca o trecho sob o cursor e mostra número e intervalo no topo do cartão.
            const active = Boolean(here && here.mediaId === media && here.sourceS >= c.s && here.sourceS < c.e);
            return (
              <li key={c.id} aria-current={active ? "true" : undefined}
                className={cn("grid gap-1.5 rounded-lg border bg-card/60 p-2 transition-colors", active ? "border-primary bg-primary/10" : "border-border/70", tl === null && "opacity-60")}>
                <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                  <span className={cn("grid h-5 min-w-5 place-items-center rounded px-1 font-semibold text-tech", active ? "bg-primary text-primary-foreground" : "bg-muted")}>{firstIdx + k + 1}</span>
                  <span className="text-tech">{fmt(c.s)} → {fmt(c.e)}</span>
                  <span className="text-tech">· {(c.e - c.s).toFixed(1)} s</span>
                </div>
                <textarea
                  defaultValue={c.t}
                  key={`${c.id}:${c.t}`}
                  rows={2}
                  maxLength={200}
                  disabled={!edit}
                  aria-label="Texto do trecho"
                  className="w-full resize-none rounded-md border bg-background px-2 py-1.5 text-xs leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== c.t) onChange(updateCue(caps, media, c.id, { t: v }));
                  }}
                />
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                  <label className="flex items-center gap-1">
                    Início
                    <input
                      type="number"
                      step={0.05}
                      min={0}
                      defaultValue={c.s}
                      key={`s${c.id}:${c.s}`}
                      disabled={!edit}
                      className="w-16 rounded border bg-background px-1 py-0.5 tabular-nums"
                      onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v !== c.s) onChange(updateCue(caps, media, c.id, { s: v }));
                      }}
                    />
                  </label>
                  <label className="flex items-center gap-1">
                    Fim
                    <input
                      type="number"
                      step={0.05}
                      min={0}
                      defaultValue={c.e}
                      key={`e${c.id}:${c.e}`}
                      disabled={!edit}
                      className="w-16 rounded border bg-background px-1 py-0.5 tabular-nums"
                      onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v !== c.e) onChange(updateCue(caps, media, c.id, { e: v }));
                      }}
                    />
                  </label>
                  {tl !== null ? (
                    <button type="button" className="rounded px-1 font-medium text-primary-on-tint underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onSeek(tl)}>
                      Ir ({fmt(tl)})
                    </button>
                  ) : (
                    <span>fora dos cortes</span>
                  )}
                  <button type="button" className="ml-auto text-destructive" onClick={() => onChange(removeCue(caps, media, c.id))} disabled={!edit} aria-label="Excluir trecho">
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                </div>
              </li>
            );
          })}
          {cues.length > firstIdx + LIST_LIMIT && <li className="text-[11px] text-muted-foreground">… mais {cues.length - firstIdx - LIST_LIMIT} trechos</li>}
        </ul>
      )}
    </div>
  );
}
