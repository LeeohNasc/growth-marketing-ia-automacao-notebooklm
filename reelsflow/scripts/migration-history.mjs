#!/usr/bin/env node
// Compara o histórico de migrations da PRODUÇÃO com os arquivos do repositório, pelo CONTEÚDO.
// Somente leitura: não conecta em nada.
// Saída: mapeamento arquivo ↔ versão, equivalência, pendências e os comandos de reparo SUGERIDOS.
// Entrada: [{version, name, digest}] — digest = md5 da lista "h1,h2,…" (10 primeiros hex do md5 de cada comando
// normalizado), exatamente como a consulta de docs/HISTORICO_MIGRATIONS.md calcula.
//
// uso: node scripts/migration-history.mjs <prod.json> [--json]
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const md5 = (s) => createHash("md5").update(s).digest("hex");

/** Mesma normalização da consulta SQL: sem comentários `--`, dividido em `;` + quebra de linha, sem espaços. */
export function chunks(sql) {
  const noComments = sql.replace(/--[^\n]*/g, "");
  return noComments
    .split(/;\s*\n/)
    .map((c) => c.replace(/\s+/g, "").replace(/;$/, ""))
    .filter(Boolean)
    .map((c) => md5(c).slice(0, 10));
}

export const digest = (sql) => md5(chunks(sql).join(","));

export function compare(prod, repoFiles) {
  const byName = new Map(repoFiles.map((f) => [f.name, f]));
  const rows = [];
  for (const p of prod) {
    const f = byName.get(p.name);
    if (!f) {
      rows.push({ version: p.version, name: p.name, file: null, status: "sem_arquivo" });
      continue;
    }
    rows.push({ version: p.version, name: p.name, file: f.file, repoVersion: f.version, status: p.digest === f.digest ? "equivalente" : "difere" });
    byName.delete(p.name);
  }
  const pending = [...byName.values()].map((f) => ({ file: f.file, version: f.version, name: f.name }));
  const repair = [
    ...rows.filter((r) => r.file).map((r) => `supabase migration repair --status reverted ${r.version}`),
    ...rows.filter((r) => r.file).map((r) => `supabase migration repair --status applied ${r.repoVersion}`),
  ];
  return { rows, pending, repair };
}

export function repoMigrations(dir) {
  return readdirSync(dir)
    .filter((f) => /^\d{14}_.+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const [, version, name] = file.match(/^(\d{14})_(.+)\.sql$/);
      return { file, version, name, digest: digest(readFileSync(join(dir, file), "utf8")) };
    });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [input, flag] = process.argv.slice(2);
  if (!input) {
    console.error("uso: node scripts/migration-history.mjs <prod.json> [--json]");
    process.exit(2);
  }
  const prod = JSON.parse(readFileSync(input, "utf8"));
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "supabase", "migrations");
  const out = compare(prod, repoMigrations(dir));
  if (flag === "--json") {
    console.log(JSON.stringify(out, null, 2));
  } else {
    console.log("Produção ↔ repositório");
    for (const r of out.rows) console.log(`${r.version} ${r.name.padEnd(28)} ${r.file ?? "—"}  ${r.status}`);
    console.log("\nNo repositório e NÃO aplicadas na produção:");
    for (const p of out.pending) console.log(`  ${p.file}`);
    console.log("\nReparo SUGERIDO do histórico (não executar sem autorização; só altera supabase_migrations.schema_migrations):");
    for (const c of out.repair) console.log(`  ${c}`);
  }
}
