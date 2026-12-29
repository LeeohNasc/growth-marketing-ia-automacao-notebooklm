"use client";
import { Play, Plus, Trash2, Volume2, VolumeX } from "lucide-react";
import { MUSIC_CATALOG, MUSIC_CATEGORIES, MUSIC_CATEGORY_LABEL, SFX_CATALOG, addSfx, removeSfx, sfxInfo, updateSfx, type SfxId, type StudioSfx } from "@reelsflow/domain";
import { Button } from "@/components/ui/button";

const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

/**
 * Creative Library V2 — efeitos sonoros (20 originais, licença CC0) e biblioteca de músicas (sem faixas
 * autorizadas ainda: estado vazio honesto). Inserir = no cursor da linha do tempo.
 */
export function SfxPanel({ list, t, total, edit, onChange, onPreview, onSeek, newId }: {
  list: readonly StudioSfx[];
  t: number;
  total: number;
  edit: boolean;
  onChange: (next: StudioSfx[]) => void;
  onPreview: (id: SfxId) => void;
  onSeek: (s: number) => void;
  newId: () => string;
}) {
  const full = list.length >= 40;
  return (
    <div className="grid gap-3" data-testid="sfx-panel">
      <section className="grid gap-1.5 rounded-lg border p-2" aria-label="Biblioteca de músicas">
        <h3 className="text-sm font-semibold">Biblioteca de músicas</h3>
        {MUSIC_CATALOG.length === 0 ? (
          <p className="text-xs text-muted-foreground" data-testid="music-library-empty">
            Ainda não há músicas licenciadas na biblioteca. Use o seu próprio áudio (MP3/M4A) em &quot;Música de fundo&quot; — envie só faixas que você tem direito de usar.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{MUSIC_CATALOG.length} faixas em {MUSIC_CATEGORIES.filter((c) => MUSIC_CATALOG.some((m) => m.category === c)).map((c) => MUSIC_CATEGORY_LABEL[c]).join(", ")}.</p>
        )}
      </section>

      <section className="grid gap-2 rounded-lg border p-2" aria-label="Efeitos sonoros">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">Efeitos sonoros</h3>
          <span className="text-[11px] text-muted-foreground">Originais Zellon AI · livres de direitos</span>
        </div>
        <ul className="grid grid-cols-1 gap-1 @xs:grid-cols-2" aria-label="Catálogo de efeitos">
          {SFX_CATALOG.map((s) => (
            <li key={s.id} className="flex items-center gap-1 rounded-md border px-1.5 py-1 text-xs" data-sfx={s.id}>
              <button type="button" className="inline-flex size-7 shrink-0 items-center justify-center rounded hover:bg-accent" aria-label={`Ouvir ${s.label}`} onClick={() => onPreview(s.id)}>
                <Play className="size-3.5" aria-hidden />
              </button>
              <span className="min-w-0 flex-1 truncate" title={s.label}>{s.label}</span>
              <span className="tabular-nums text-muted-foreground">{s.durationS.toFixed(1)}s</span>
              <button
                type="button"
                className="inline-flex size-7 shrink-0 items-center justify-center rounded hover:bg-accent disabled:opacity-40"
                aria-label={`Inserir ${s.label} em ${fmt(t)}`}
                disabled={!edit || full || t >= total}
                onClick={() => onChange(addSfx(list, { id: newId(), sfxId: s.id, atS: t, volume: 1 }))}
              >
                <Plus className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        {full && <p className="text-[11px] text-muted-foreground">Limite de 40 efeitos por vídeo.</p>}
      </section>

      {list.length > 0 && (
        <section className="grid gap-1.5" aria-label="Efeitos no vídeo">
          <h3 className="text-sm font-semibold">No vídeo ({list.length})</h3>
          <ul className="grid gap-1.5">
            {list.map((s) => {
              const info = sfxInfo(s.sfxId);
              return (
                <li key={s.id} className="grid gap-1 rounded-md border p-2 text-xs" data-testid="sfx-item">
                  <div className="flex items-center gap-1.5">
                    <button type="button" className="font-medium underline-offset-2 hover:underline" onClick={() => onSeek(s.atS)} aria-label={`Ir para ${info.label} em ${fmt(s.atS)}`}>
                      {info.label}
                    </button>
                    <span className="tabular-nums text-muted-foreground">em {fmt(s.atS)}</span>
                    <span className="ml-auto" />
                    <button type="button" className="inline-flex size-7 items-center justify-center rounded hover:bg-accent" aria-label={s.muted ? `Ativar ${info.label}` : `Silenciar ${info.label}`} aria-pressed={Boolean(s.muted)} disabled={!edit} onClick={() => onChange(updateSfx(list, s.id, { muted: !s.muted }))}>
                      {s.muted ? <VolumeX className="size-3.5" aria-hidden /> : <Volume2 className="size-3.5" aria-hidden />}
                    </button>
                    <button type="button" className="inline-flex size-7 items-center justify-center rounded text-destructive hover:bg-accent" aria-label={`Remover ${info.label}`} disabled={!edit} onClick={() => onChange(removeSfx(list, s.id))}>
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  </div>
                  <label className="grid grid-cols-[4.5rem_minmax(0,1fr)_2.5rem] items-center gap-2">
                    <span className="text-muted-foreground">Volume</span>
                    <input type="range" min={0} max={2} step={0.05} value={s.volume} disabled={!edit} onChange={(e) => onChange(updateSfx(list, s.id, { volume: Number(e.target.value) }))} className="accent-[var(--color-primary)]" aria-label={`Volume de ${info.label}`} />
                    <span className="text-right tabular-nums text-muted-foreground">{Math.round(s.volume * 100)}%</span>
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    <Button type="button" size="sm" variant="outline" disabled={!edit} onClick={() => onChange(updateSfx(list, s.id, { atS: Math.max(0, s.atS - 0.1) }))}>−0,1 s</Button>
                    <Button type="button" size="sm" variant="outline" disabled={!edit} onClick={() => onChange(updateSfx(list, s.id, { atS: Math.min(total, s.atS + 0.1) }))}>+0,1 s</Button>
                    <Button type="button" size="sm" variant="outline" disabled={!edit} onClick={() => onChange(updateSfx(list, s.id, { atS: t }))}>Mover para o cursor</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
