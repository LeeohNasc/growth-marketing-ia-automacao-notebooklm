/**
 * Supabase FALSO para o teste de interface do editor (somente testes). Registra cada chamada e
 * guarda os arquivos enviados, para o teste inspecionar o arquivo final realmente enviado.
 * RLS, storage e worker reais são cobertos pelas suítes de banco/worker com Postgres.
 */
type Row = Record<string, unknown>;
const state = {
  card: null as Row | null,
  storage: new Map<string, Blob>(),
  calls: [] as { op: string; args: unknown }[],
  failNextUpload: false,
  polls: 0,
  mediaSeq: 0,
};
(window as unknown as { __fake: typeof state }).__fake = state;

/** V5.0: versão (sha256) sintética de toda mídia do harness: a transcrição falsa é do mesmo arquivo. */
export const FAKE_SHA = "a".repeat(64);
function tableQuery(table: string) {
  let patch: Row | null = null;
  let inVals: unknown[] = [];
  // V5.1: valores de .eq() (a fila de exportação lê studio_projects por id)
  const eqs: Record<string, unknown> = {};
  const q = {
    update(p: Row) {
      patch = p;
      return q;
    },
    select() {
      return q;
    },
    eq(col?: string, val?: unknown) {
      if (col) eqs[col] = val;
      if (patch && table === "studio_projects") {
        state.calls.push({ op: "update:studio_projects", args: patch });
        patch = null;
        return Promise.resolve({ data: null, error: null });
      }
      if (patch && table === "editorial_cards" && state.card) {
        state.calls.push({ op: "update:editorial_cards", args: patch });
        const contentChanged = ["page_name", "username", "headline", "format", "media_kind", "fit", "style", "focal", "avatar_path", "media_paths"].some(
          (k) => JSON.stringify(state.card![k]) !== JSON.stringify(patch![k]),
        );
        if (contentChanged && ["ready", "processing"].includes(String(state.card.render_status))) state.card.render_status = "draft";
        Object.assign(state.card, patch);
        patch = null;
        return Promise.resolve({ data: null, error: null });
      }
      return q;
    },
    order() {
      return q;
    },
    in(_col: string, vals: unknown[]) {
      inVals = Array.isArray(vals) ? vals : [];
      // V5.0: versão do arquivo das mídias (reutilização de transcrição)
      if (table === "media_assets") {
        const list = Promise.resolve({ data: inVals.map((id) => ({ id, sha256: FAKE_SHA })), error: null });
        return Object.assign(Object.create(q), { then: list.then.bind(list) });
      }
      return q;
    },
    limit() {
      // V4: transcrições salvas da mídia (?transcript / ?old-transcript no harness do Studio)
      if (table === "studio_transcripts") {
        const raw = (window as unknown as { __fakeTranscript?: Row }).__fakeTranscript;
        // V5.0: campos de versão/idioma com padrão (mesmo arquivo, português, motor atual)
        const t = raw ? { id: "transcricao-sintetica", media_id: inVals[0] ?? "media", media_sha256: FAKE_SHA, language: "pt", engine_version: 2, created_at: "2026-12-29T10:00:00Z", ...raw } : undefined;
        const list = Promise.resolve({ data: t ? [t] : [], error: null });
        // lista (Studio) ou .maybeSingle() (Auto Clips)
        return { then: list.then.bind(list), maybeSingle: () => Promise.resolve({ data: t ?? null, error: null }) };
      }
      return q;
    },
    maybeSingle() {
      // V5.1: projetos do Studio registrados pelo harness da fila de exportação
      const projects = (window as unknown as { __fakeProjects?: Record<string, Row> }).__fakeProjects;
      if (table === "studio_projects" && projects) {
        const p = projects[String(eqs.id)];
        state.calls.push({ op: "select:studio_projects", args: { ...eqs } });
        return Promise.resolve({ data: p && (!eqs.workspace_id || p.workspace_id === eqs.workspace_id) ? { ...p } : null, error: null });
      }
      if (table === "editorial_cards" && state.card) {
        // simula o worker: ~2 consultas depois do attach, o arquivo final fica pronto
        if (state.card.render_status === "processing" && ++state.polls >= 2) state.card.render_status = "ready";
        return Promise.resolve({ data: { ...state.card }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };
  return q;
}

const client = {
  from: (t: string) => tableQuery(t),
  async rpc(name: string, args: Row) {
    state.calls.push({ op: `rpc:${name}`, args });
    const c = (state.card ?? { workspace_id: "workspace-sintetico" }) as Row;
    switch (name) {
      // V5.1: estado/ligação do render do Studio (a fila de exportação usa os mesmos RPCs do editor)
      case "set_studio_render_state":
        return { data: args.p_state, error: null };
      case "attach_studio_render":
        return { data: "processing", error: null };
      case "set_card_render_state":
        c.render_status = args.p_state;
        c.render_error = args.p_error ?? null;
        return { data: args.p_state, error: null };
      case "begin_media_upload": {
        const f = (args.p_files as Row[])[0]!;
        const id = `00000000-0000-4000-8000-${String(++state.mediaSeq).padStart(12, "0")}`;
        const ext = f.mime === "video/mp4" ? "mp4" : "jpg";
        return { data: [{ media_id: id, storage_path: `${c.workspace_id}/${id}/original.${ext}`, original_filename: f.name }], error: null };
      }
      case "complete_media_upload":
        return { data: "uploaded", error: null };
      case "cancel_media_upload":
        return { data: null, error: null };
      case "attach_card_render":
        c.render_status = "processing";
        c.rendered_media_id = args.p_media;
        state.polls = 0;
        return { data: "processing", error: null };
      default:
        return { data: null, error: { message: `rpc não simulada: ${name}` } };
    }
  },
  storage: {
    from: () => ({
      async upload(path: string, blob: Blob, opts: Row) {
        state.calls.push({ op: "storage:upload", args: { path, size: blob.size, contentType: opts?.contentType } });
        if (state.failNextUpload && path.includes("/original.")) {
          state.failNextUpload = false;
          return { data: null, error: { message: "network" } };
        }
        // V5.1 (medição de memória): não guardar o arquivo enviado, como o upload real (só o tamanho)
        if ((window as unknown as { __fakeDropUploads?: boolean }).__fakeDropUploads) state.calls.push({ op: "storage:dropped", args: { size: blob.size } });
        else state.storage.set(path, blob);
        return { data: { path }, error: null };
      },
      // Biblioteca simulada: "lib/<arquivo>" aponta para /fixtures/<arquivo>.
      async createSignedUrl(path: string) {
        state.calls.push({ op: "storage:signed", args: { path } });
        return { data: { signedUrl: `/fixtures/${path.split("/").pop()}` }, error: null };
      },
      async copy(from: string, to: string) {
        state.calls.push({ op: "storage:copy", args: { from, to } });
        const blob = await (await fetch(`/fixtures/${from.split("/").pop()}`)).blob();
        state.storage.set(to, blob);
        return { data: { path: to }, error: null };
      },
    }),
  },
};
// sessão local simulada (o Studio usa o id do usuário na chave do rascunho de recuperação)
const auth = { async getSession() { return { data: { session: { user: { id: "00000000-0000-4000-8000-0000000000aa" } } }, error: null }; } };
export function createClient() {
  return Object.assign(client, { auth });
}
