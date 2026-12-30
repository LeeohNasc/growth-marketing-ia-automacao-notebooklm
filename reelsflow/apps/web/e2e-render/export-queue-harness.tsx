import { createRoot } from "react-dom/client";
import { DEFAULT_BRAND_KIT, type BrandKit } from "@reelsflow/domain";
import { ExportQueuePanel, type ExportProject } from "../app/w/[workspace]/create/export/export-queue";
import { ConfirmProvider } from "../components/ui/confirm";

/**
 * V5.1: fila de exportação real (renderizador do Studio no Chromium) com Supabase falso.
 * Parâmetros: ?n=quantidade &src=fixture &dur=segundos &fail=índices(1-based) separados por vírgula &mobile=1
 * Um item "com falha" usa uma origem inexistente: o download falha de verdade e a fila deve seguir.
 */
const qs = new URLSearchParams(location.search);
const n = Math.max(1, Math.min(10, Number(qs.get("n") ?? 3)));
const src = qs.get("src") ?? "source.mp4";
const dur = Number(qs.get("dur") ?? 4);
const srcDur = Number(qs.get("srcdur") ?? dur);
if (qs.get("drop")) (window as unknown as { __fakeDropUploads: boolean }).__fakeDropUploads = true;
const fail = new Set((qs.get("fail") ?? "").split(",").filter(Boolean).map(Number));
const WS = "workspace-sintetico";
const LOGO = "00000000-0000-4000-8000-00000000a0a0";
(globalThis as { __rfLibraryPaths?: Record<string, string> }).__rfLibraryPaths = { [LOGO]: "lib/logo.png" };
const pid = (i: number) => `00000000-0000-4000-8000-${String(0xe00 + i).padStart(12, "0")}`;
const rows: Record<string, Record<string, unknown>> = {};
const projects: ExportProject[] = [];
for (let i = 1; i <= n; i++) {
  const mediaId = fail.has(i) ? "nao-existe.mp4" : src;
  const id = pid(i);
  const captions = qs.get("caps")
    ? { version: 1, tracks: { [mediaId]: { language: "pt", source: "manual", cues: [{ s: 0.2, e: Math.min(dur, 2), t: `Legenda ${i}` }] } } }
    : null;
  rows[id] = { id, workspace_id: WS, title: `Corte ${i}`, config: { version: 1, format: "9:16", music: null, clips: [{ id: `c${i}`, mediaId, sourceDurationS: srcDur, inS: 0, outS: dur }] }, captions };
  projects.push({ id, title: `Corte ${i}`, durationS: dur, format: "9:16", clips: 1, exported: false, renderedMediaId: null, thumbUrl: null, flagged: 0, problem: null, updatedAt: "2026-12-29T10:00:00Z" });
}
(window as unknown as { __fakeProjects: unknown }).__fakeProjects = rows;
const kit: BrandKit = { ...DEFAULT_BRAND_KIT, brandName: "Marca Teste", logoMediaId: LOGO, watermark: { enabled: true, position: "tr", size: 0.18, opacity: 0.9 } };
if (qs.get("mobile")) Object.defineProperty(navigator, "userAgentData", { value: { mobile: true } });
createRoot(document.getElementById("root")!).render(
  <ConfirmProvider>
    <div className="mx-auto max-w-3xl p-4">
      <ExportQueuePanel
        slug="teste"
        workspaceId={WS}
        userId={qs.get("user") ?? "00000000-0000-4000-8000-0000000000aa"}
        canEdit
        projects={projects}
        kits={[{ id: "00000000-0000-4000-8000-00000000b0b0", name: "Kit Teste", kit }]}
        preselect={qs.get("pre") ? projects.map((p) => p.id) : []}
        storageFreeBytes={qs.get("full") ? 1024 : 500 * 1024 * 1024}
      />
    </div>
  </ConfirmProvider>,
);
document.body.dataset.ready = "1";
