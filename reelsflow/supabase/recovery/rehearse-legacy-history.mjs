import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { compare, repoMigrations } from "../../scripts/migration-history.mjs";

if (process.env.PGHOST !== "127.0.0.1" || process.env.PGDATABASE !== "criaflow_history_rehearsal") {
  throw new Error("Este ensaio requer o banco descartável criaflow_history_rehearsal em loopback");
}
const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = join(root, "supabase/migrations");
const old = JSON.parse(readFileSync(join(root, "docs/migrations/producao-2026-12-02.json"), "utf8"));
const files = repoMigrations(dir);
const { rows, pending } = compare(old, files);
assert.equal(rows.length, 13);
assert.equal(rows.filter(row => row.status === "equivalente").length, 11);
assert.deepEqual(rows.filter(row => row.status !== "equivalente").map(row => row.name).sort(),
  ["production_adjustments", "teams_limits_analytics"]);
assert.deepEqual(pending.map(row => Number(row.version.slice(-2))), [19,20,21,22,23,24,25,26,27]);
function sql(input) {
  execFileSync("psql", ["-Xq", "-v", "ON_ERROR_STOP=1"], { input, stdio: ["pipe","inherit","inherit"] });
}
const lit = v => "'" + String(v).replaceAll("'", "''") + "'";
const include = path => {
  assert.match(path, /^[/a-zA-Z0-9_.-]+$/);
  return "\\i " + path + "\n";
};
const ledger = "supabase_migrations.schema_migrations";
const historical = rows.map(row => row.file);
const seed = "insert into auth.users(id,email) values ('10000000-0000-4000-8000-000000000011','historico@exemplo.test');";
sql(include(join(root, "supabase/tests/supabase-shim.sql"))
  + historical.map(file => include(join(dir, file))).join("")
  + "create schema supabase_migrations; create table " + ledger + " (version text primary key, name text not null);\n"
  + "insert into " + ledger + " values " + old.map(x => "(" + lit(x.version) + "," + lit(x.name) + ")").join(",") + ";\n" + seed);

const ids = values => "array[" + values.map(lit).join(",") + "]::text[]";
const expectLedger = versions =>
  "do $check$ begin if (select array_agg(version order by version) from " + ledger + ") is distinct from " +
  ids([...versions].sort()) + " then raise exception 'histórico inesperado'; end if; end $check$;\n";
const oldVersions = old.map(x => x.version);
const mapped = rows.map(x => x.repoVersion);
const update = expectLedger(oldVersions)
  + "update " + ledger + " l set version = m.target from (values "
  + rows.map(x => "(" + lit(x.version) + "," + lit(x.repoVersion) + ")").join(",")
  + ") as m(source,target) where l.version = m.source;\n"
  + expectLedger(mapped)
  + pending.map(x => include(join(dir, x.file)) + "insert into " + ledger + " values (" + lit(x.version) + "," + lit(x.name) + ");\n").join("")
  + expectLedger([...mapped, ...pending.map(x => x.version)])
  + "do $check$ begin if to_regclass('public.studio_projects') is null or not exists (select 1 from auth.users where email='historico@exemplo.test') then raise exception 'esquema ou registro legado não preservado'; end if; end $check$;\n";
sql("begin;\n" + update + "rollback;\n" + expectLedger(oldVersions)
  + "do $check$ begin if to_regclass('public.studio_projects') is not null then raise exception 'rollback incompleto'; end if; end $check$;\n"
  + "begin;\n" + update + "commit;\n");
console.log("Histórico fictício: 13 remapeadas, somente 19–27 aplicadas, registro preservado, rollback e reaplicação OK.");
