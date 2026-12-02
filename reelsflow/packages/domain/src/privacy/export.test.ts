import { describe, expect, it } from "vitest";
import {
  buildPersonalDataExport,
  EXPORT_MEDIA_URL_TTL_SECONDS,
  EXPORT_ROW_LIMIT,
  EXPORT_SPEC,
  FORBIDDEN_EXPORT_COLUMNS,
  FORBIDDEN_EXPORT_TABLES,
  type ExportReader,
  type ReadQuery,
  type Row,
} from "./export";

const ME = "user-me";
const OTHER = "user-other";
const OWNED = "ws-owned";
const GUEST = "ws-guest";

/** Banco falso: devolve linhas por tabela, filtrando pelos campos de `eq` (imita o que a RLS + filtro fariam). */
function fakeReader(data: Record<string, Row[]>, opts: { failTable?: string } = {}) {
  const queries: ReadQuery[] = [];
  const signed: { paths: string[]; ttl: number }[] = [];
  const reader: ExportReader = {
    async read(q) {
      queries.push(q);
      if (q.table === opts.failTable) return { rows: [], error: "permission denied" };
      const rows = (data[q.table] ?? []).filter((r) => Object.entries(q.eq).every(([k, v]) => r[k] === v));
      const off = q.offset ?? 0;
      return { rows: rows.slice(off, off + q.limit).map((r) => Object.fromEntries(q.columns.map((c) => [c, r[c]]))) };
    },
    async signMedia(paths, ttl) {
      signed.push({ paths, ttl });
      return Object.fromEntries(paths.map((p) => [p, `https://signed.example/${p}`]));
    },
  };
  return { reader, queries, signed };
}

const subject = { id: ME, email: "eu@exemplo.com", created_at: "2026-11-01T00:00:00Z", last_sign_in_at: null };

const base = (): Record<string, Row[]> => ({
  profiles: [{ id: ME, display_name: "Eu", locale: "pt-BR", default_timezone: "America/Sao_Paulo" }],
  workspace_members: [
    { workspace_id: OWNED, user_id: ME, role: "owner" },
    { workspace_id: OWNED, user_id: OTHER, role: "editor" },
    { workspace_id: GUEST, user_id: ME, role: "editor" },
    { workspace_id: GUEST, user_id: OTHER, role: "owner" },
  ],
  workspaces: [
    { id: OWNED, name: "Meu estúdio", slug: "meu", settings: { default_caption: "oi" } },
    { id: GUEST, name: "Cliente X", slug: "cliente-x", settings: {} },
  ],
  social_accounts: [
    { id: "acc-1", workspace_id: OWNED, platform: "instagram", display_name: "@meu", settings: { segredo: "não deve sair" } },
    { id: "acc-2", workspace_id: GUEST, platform: "tiktok", display_name: "@cliente" },
  ],
  media_assets: [
    { id: "m1", workspace_id: OWNED, name: "a", storage_path: `${OWNED}/m1.mp4`, deleted_at: null },
    { id: "m2", workspace_id: OWNED, name: "b (lixeira)", storage_path: `${OWNED}/m2.mp4`, deleted_at: "2026-11-30T00:00:00Z" },
    { id: "m3", workspace_id: GUEST, name: "do cliente", storage_path: `${GUEST}/m3.mp4`, deleted_at: null },
  ],
  notifications: [
    { id: "n1", workspace_id: OWNED, user_id: ME, type: "publication.published" },
    { id: "n2", workspace_id: OWNED, user_id: OTHER, type: "publication.published" },
  ],
});

describe("exportação de dados pessoais (LGPD art. 18, V)", () => {
  it("nunca lê tabelas ou colunas proibidas", async () => {
    const { reader, queries } = fakeReader(base());
    await buildPersonalDataExport(reader, subject);
    for (const q of queries) {
      expect(FORBIDDEN_EXPORT_TABLES as readonly string[]).not.toContain(q.table);
      for (const c of q.columns) expect(FORBIDDEN_EXPORT_COLUMNS as readonly string[]).not.toContain(c);
      expect(q.columns.filter((c) => /token|secret|password|cipher/i.test(c) && c !== "token_expires_at")).toEqual([]);
    }
  });

  it("a especificação também não contém nada proibido (proteção contra edição futura)", () => {
    for (const [table, cols] of Object.entries(EXPORT_SPEC)) {
      expect(FORBIDDEN_EXPORT_TABLES as readonly string[]).not.toContain(table);
      for (const c of cols) expect(FORBIDDEN_EXPORT_COLUMNS as readonly string[]).not.toContain(c);
      expect(cols).not.toContain("settings");
    }
  });

  it("conteúdo completo só do workspace em que é dono; no outro, só a participação", async () => {
    const { reader, queries } = fakeReader(base());
    const out = await buildPersonalDataExport(reader, subject);
    expect(out.memberships.map((m) => [m.workspace_name, m.role]).sort()).toEqual([["Cliente X", "editor"], ["Meu estúdio", "owner"]]);
    expect(out.owned_workspaces).toHaveLength(1);
    expect(out.owned_workspaces[0]!.workspace).toMatchObject({ id: OWNED, name: "Meu estúdio" });
    expect(out.owned_workspaces[0]!.tables.social_accounts.rows.map((r) => r.id)).toEqual(["acc-1"]);
    // nenhuma consulta de conteúdo no workspace do cliente
    expect(queries.filter((q) => q.eq.workspace_id === GUEST)).toEqual([]);
    expect(JSON.stringify(out)).not.toContain("do cliente");
  });

  it("não identifica outras pessoas: papéis da equipe sem ids e só as notificações do titular", async () => {
    const { reader } = fakeReader(base());
    const out = await buildPersonalDataExport(reader, subject);
    expect(out.owned_workspaces[0]!.member_roles).toEqual([
      { role: "owner", is_you: true },
      { role: "editor", is_you: false },
    ]);
    const json = JSON.stringify(out);
    expect(json).not.toContain(OTHER);
    expect(out.own_notifications.rows.map((r) => r.id)).toEqual(["n1"]);
    expect(json).not.toContain("não deve sair");
  });

  it("links de mídia: só itens fora da lixeira, com validade curta (2 h) e intactos após a sanitização", async () => {
    const { reader, signed } = fakeReader(base());
    const out = await buildPersonalDataExport(reader, subject);
    expect(signed).toEqual([{ paths: [`${OWNED}/m1.mp4`], ttl: EXPORT_MEDIA_URL_TTL_SECONDS }]);
    expect(EXPORT_MEDIA_URL_TTL_SECONDS).toBe(7200);
    expect(Object.keys(out.owned_workspaces[0]!.media_download_urls)).toEqual([`${OWNED}/m1.mp4`]);
    // o item da lixeira continua listado (é dado do titular), só sem link
    expect(out.owned_workspaces[0]!.tables.media_assets.rows).toHaveLength(2);
  });

  it("acima do teto de linhas marca truncated em vez de falhar", async () => {
    const data = base();
    data.media_assets = Array.from({ length: EXPORT_ROW_LIMIT + 3 }, (_, i) => ({ id: `m${i}`, workspace_id: OWNED, storage_path: `${OWNED}/${i}.mp4`, deleted_at: null }));
    const { reader } = fakeReader(data);
    const out = await buildPersonalDataExport(reader, subject);
    const dump = out.owned_workspaces[0]!.tables.media_assets;
    expect(dump.rows).toHaveLength(EXPORT_ROW_LIMIT);
    expect(dump.truncated).toBe(true);
    expect(new Set(dump.rows.map((r) => r.id)).size).toBe(EXPORT_ROW_LIMIT); // paginação sem repetir linhas
    expect(out.owned_workspaces[0]!.tables.campaigns.truncated).toBe(false);
    expect(out.meta.complete).toBe(false);
  });

  it("erro numa tabela fica registrado nela e o resto do arquivo sai", async () => {
    const { reader } = fakeReader(base(), { failTable: "campaigns" });
    const out = await buildPersonalDataExport(reader, subject);
    expect(out.owned_workspaces[0]!.tables.campaigns).toEqual({ rows: [], truncated: false, error: "permission denied" });
    expect(out.owned_workspaces[0]!.tables.social_accounts.rows).toHaveLength(1);
    expect(out.meta.complete).toBe(false);
    expect(out.meta.errors.join()).toContain("campaigns");
  });

  it("metadados: versão do formato, data e base legal", async () => {
    const { reader } = fakeReader(base());
    const out = await buildPersonalDataExport(reader, subject, new Date("2026-12-02T10:00:00Z"));
    expect(out.meta).toMatchObject({ format_version: 2, generated_at: "2026-12-02T10:00:00.000Z", complete: true, errors: [] });
    expect(out.meta.legal_basis).toContain("art. 18, V");
    expect(out.subject).toEqual(subject);
  });

  it("paginação: lê em páginas com ordem estável até o fim (6.200 linhas, sem truncar)", async () => {
    const data = base();
    data.campaigns = Array.from({ length: 6200 }, (_, i) => ({ id: `c${i}`, workspace_id: OWNED, name: `c${i}` }));
    const { reader, queries } = fakeReader(data);
    const out = await buildPersonalDataExport(reader, subject);
    expect(out.owned_workspaces[0]!.tables.campaigns.rows).toHaveLength(6200);
    expect(out.owned_workspaces[0]!.tables.campaigns.truncated).toBe(false);
    const pages = queries.filter((q) => q.table === "campaigns");
    expect(pages.map((q) => q.offset)).toEqual([0, 1000, 2000, 3000, 4000, 5000, 6000]);
    expect(pages.every((q) => q.order === "id")).toBe(true);
  });

  it("sanitização recursiva: chaves sensíveis em JSON aninhado, tokens em texto e e-mails de terceiros", async () => {
    const data = base();
    data.notifications = [
      {
        id: "n9", user_id: ME, workspace_id: OWNED, type: "invitation.accepted",
        payload: { by: "fulano@cliente.com", me: "eu@exemplo.com", nested: [{ access_token: "abc", ok: 1, deep: { api_key: "k", refresh_token: "r" } }],
          url: "https://x.example/cb?code=SEGREDO&state=1", note: "Bearer abcdefghijklmnop123 e sk_live_ABCDEFGH12345678 e eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlLWRl" },
      },
    ];
    data.workspaces![0]!.settings = { webhook_secret: "s", default_caption: "contato: outra@pessoa.com", Authorization: "x" };
    const { reader } = fakeReader(data);
    const out = await buildPersonalDataExport(reader, subject);
    const json = JSON.stringify(out);
    for (const leaked of ["fulano@cliente.com", "outra@pessoa.com", "access_token\"", "api_key", "refresh_token", "SEGREDO", "abcdefghijklmnop123", "sk_live_ABCDEFGH", "eyJhbGciOi", "webhook_secret", "Authorization"]) {
      expect(json, leaked).not.toContain(leaked);
    }
    expect(json).toContain("eu@exemplo.com"); // o próprio e-mail fica
    const p = out.own_notifications.rows.find((r) => r.id === "n9")!.payload as Record<string, unknown>;
    expect(p.nested).toEqual([{ ok: 1, deep: {} }]);
    expect(p.url).toBe("https://x.example/cb?code=[removido]&state=1");
  });
});
