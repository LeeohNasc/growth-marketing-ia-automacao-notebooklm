import { createRoot } from "react-dom/client";
import { addClip, addText, EMPTY_CAPTIONS, EMPTY_STUDIO, makeClip, makeText, setTrack, type StudioConfig } from "@reelsflow/domain";
import { StudioEditor } from "../app/w/[workspace]/create/studio/[id]/editor";
import { ConfirmProvider } from "../components/ui/confirm";

const ids = { a: "source.mp4", b: "vertical-noaudio.mp4" };
const initial: StudioConfig = addText(
  addClip(addClip(EMPTY_STUDIO, makeClip("first", ids.a, 4)), makeClip("second", ids.b, 3)),
  { ...makeText("text", 0.5, 7), text: "Texto de teste" },
);
const captions = setTrack(EMPTY_CAPTIONS, ids.a, { language: "pt", source: "manual", cues: [{ id: "cue", s: 1, e: 2, t: "Legenda de teste" }] });
const root = createRoot(document.getElementById("root")!);
const params = new URLSearchParams(location.search);
root.render(<ConfirmProvider><StudioEditor
  slug="teste" workspaceId="workspace-sintetico" canEdit={!params.has("viewer")}
  project={{ id: "studio-sintetico", title: "Projeto de teste", config: params.has("empty") ? EMPTY_STUDIO : initial,
    renderStatus: "draft", renderError: null, renderedMediaId: null, renderStartedAt: null, captions }}
  captionsAvailable
  library={[
    { id: ids.a, name: "Vídeo horizontal", durationS: 4, size: "1920×1080", hasAudio: true, status: "ready", kind: "video" },
    { id: ids.b, name: "Vídeo vertical", durationS: 3, size: "1080×1920", hasAudio: false, status: "ready", kind: "video" },
  ]}
/></ConfirmProvider>);
document.body.dataset.ready = "1";
