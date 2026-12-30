import { createRoot } from "react-dom/client";
import { addClip, addOverlay, addText, DEFAULT_BRAND_KIT, EMPTY_CAPTIONS, EMPTY_STUDIO, makeClip, makeMusic, makeText, setTrack, type StudioConfig } from "@reelsflow/domain";
import { StudioEditor } from "../app/w/[workspace]/create/studio/[id]/editor";
import { ConfirmProvider } from "../components/ui/confirm";

const params0 = new URLSearchParams(location.search);
// V4: com transcrição, o 1º vídeo é "fala" simulada (tom em 1–2 s e 3–3,5 s, silêncio no resto) para confirmar pelo áudio
const ids = { a: params0.has("transcript") || params0.has("old-transcript") ? "speech-bursts.mp4" : "source.mp4", b: "vertical-noaudio.mp4" };
const initial: StudioConfig = addText(
  addClip(addClip(EMPTY_STUDIO, makeClip("first", ids.a, 4)), makeClip("second", ids.b, 3)),
  { ...makeText("text", 0.5, 7), text: "Texto de teste" },
);
const root = createRoot(document.getElementById("root")!);
const params = new URLSearchParams(location.search);
// ?transcript (V4): legenda vinda de transcrição automática + transcrição com tempos reais por palavra (pausa de 1,6 s)
const fromTranscript = params.has("transcript");
const captions = fromTranscript
  ? setTrack(EMPTY_CAPTIONS, ids.a, { language: "pt", source: "transcript", cues: [{ id: "cue", s: 1, e: 2, t: "Oi ZELON" }, { id: "cue2", s: 3, e: 3.5, t: "Agora 90% mais" }] })
  : setTrack(EMPTY_CAPTIONS, ids.a, { language: "pt", source: "manual", cues: [{ id: "cue", s: 1, e: 2, t: "Legenda de teste" }] });
// ?old-transcript: transcrição anterior à V4 (sem tempos por palavra)
if (params.has("old-transcript")) (window as unknown as { __fakeTranscript: unknown }).__fakeTranscript = { segments: [{ s: 0.2, e: 0.9, t: "Oi" }, { s: 2.6, e: 3.6, t: "Agora" }] };
if (fromTranscript) (window as unknown as { __fakeTranscript: unknown }).__fakeTranscript = { segments: [
  { s: 1, e: 2, t: "Oi ZELON", w: [[1, 1.4, "Oi"], [1.4, 2, "ZELON"]] },
  { s: 3, e: 3.5, t: "Agora 90% mais", w: [[3, 3.2, "Agora"], [3.2, 3.35, "90%"], [3.35, 3.5, "mais"]] },
] };
const multitrack = params.has("audio-layers");
// ?long: um único clipe de 150 s (só a estimativa de tamanho importa; a prévia usa a mesma origem curta).
const long = params.has("long");
const layers = multitrack ? { ...addOverlay(initial, { id: "overlay", mediaId: ids.a, sourceDurationS: 4, atS: 0 }) ?? initial, music: makeMusic("music.mp3", "Trilha de teste", 6) } : initial;
root.render(<ConfirmProvider><StudioEditor
  slug="teste" workspaceId="workspace-sintetico" canEdit={!params.has("viewer")}
  project={{ id: "studio-sintetico", title: "Projeto de teste", config: params.has("empty") ? EMPTY_STUDIO : long ? addClip(EMPTY_STUDIO, makeClip("long", ids.a, 150)) : layers,
    renderStatus: "draft", renderError: null, renderedMediaId: null, renderStartedAt: null, captions }}
  captionsAvailable
  // ?brand (V5.0): um kit sem logotipo, com destaque e fonte própria
  brandKits={params.has("brand") ? [{ id: "kit-sintetico", name: "Marca Teste", kit: { ...DEFAULT_BRAND_KIT, accent: "#ff3366", fonts: { title: "montserrat", captions: "montserrat" }, caption: { ...DEFAULT_BRAND_KIT.caption, font: "montserrat" } } }] : undefined}
  library={[
    { id: ids.a, name: "Vídeo horizontal", durationS: long ? 150 : 4, size: "1920×1080", hasAudio: true, status: "ready", kind: "video" },
    { id: ids.b, name: "Vídeo vertical", durationS: 3, size: "1080×1920", hasAudio: false, status: "ready", kind: "video" },
    ...(multitrack ? [{ id: "music.mp3", name: "Trilha de teste", durationS: 6, size: null, hasAudio: true, status: "ready", kind: "audio" as const }] : []),
  ]}
/></ConfirmProvider>);
document.body.dataset.ready = "1";
