import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chunks, compare, digest, repoMigrations } from "./migration-history.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("normalização ignora comentários, espaços e o ';' final; detecta comando diferente", () => {
  const a = "-- cabeçalho\ncreate table x (id int);\n\nselect 1;\n";
  const b = "create   table x (\n  id int -- chave\n);\nselect 1";
  assert.deepEqual(chunks(a), chunks(b));
  assert.equal(digest(a), digest(b));
  assert.notEqual(digest(a), digest("create table x (id bigint);\nselect 1;"));
  assert.notEqual(digest(a), digest("select 1;\ncreate table x (id int);"), "ordem importa");
});

test("compare: mapeia por nome, separa pendentes e gera reparo só para os mapeados", () => {
  const prod = [{ version: "20990101000000", name: "a", digest: digest("select 1;") }];
  const repo = [
    { file: "20000101000001_a.sql", version: "20000101000001", name: "a", digest: digest("select 1;") },
    { file: "20000101000002_b.sql", version: "20000101000002", name: "b", digest: digest("select 2;") },
  ];
  const out = compare(prod, repo);
  assert.equal(out.rows[0].status, "equivalente");
  assert.deepEqual(out.pending.map((p) => p.name), ["b"]);
  assert.deepEqual(out.repair, ["supabase migration repair --status reverted 20990101000000", "supabase migration repair --status applied 20000101000001"]);
});

// Trava de regressão: migrations já aplicadas em produção não podem ser editadas no repositório.
// Snapshot da produção (somente leitura, 02/12/2026): docs/migrations/producao-2026-12-02.json.
test("migrations já aplicadas em produção continuam equivalentes ao repositório", () => {
  const prod = JSON.parse(readFileSync(join(root, "docs/migrations/producao-2026-12-02.json"), "utf8"));
  const out = compare(prod, repoMigrations(join(root, "supabase/migrations")));
  const status = Object.fromEntries(out.rows.map((r) => [r.name, r.status]));
  // Diferenças conhecidas e documentadas em docs/HISTORICO_MIGRATIONS.md (mesmo estado final).
  const known = { teams_limits_analytics: "difere", production_adjustments: "difere" };
  for (const r of out.rows) assert.equal(status[r.name], known[r.name] ?? "equivalente", `${r.name}: ${r.status}`);
  assert.equal(out.rows.filter((r) => r.status === "equivalente").length, 11);
  assert.ok(out.rows.every((r) => r.file), "toda migration da produção tem arquivo no repositório");
});
