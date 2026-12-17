// Cópia dos ARQUIVOS do Supabase Storage com verificação de integridade.
//
//   backup  <pasta>  baixa cada objeto listado em <pasta>/storage_objects.tsv (gerado do catálogo storage.objects)
//                    pela API do Storage com a chave service_role; confere tamanho e MD5 (eTag) contra os metadados
//                    do banco; grava <pasta>/storage/<bucket>/<nome> e <pasta>/storage_manifest.tsv (sha256 de cada um).
//   verify  <pasta>  baixa de novo cada objeto de um DESTINO (outra URL/chave) e compara o sha256 com o manifesto.
//   upload  <pasta>  envia os arquivos para um DESTINO pela API (x-upsert) — usado na recuperação para um projeto novo.
//
// Variáveis: STORAGE_URL (https://<ref>.supabase.co ou http://127.0.0.1:<porta>) e STORAGE_SERVICE_KEY.
// A chave vem só do ambiente e nunca é impressa. Nenhum modo apaga nada; `backup` e `verify` só leem a origem/destino.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";

const [mode, dir] = process.argv.slice(2);
const { STORAGE_URL, STORAGE_SERVICE_KEY } = process.env;
if (!["backup", "verify", "upload"].includes(mode) || !dir || !STORAGE_URL || !STORAGE_SERVICE_KEY) {
  console.error("uso: STORAGE_URL=… STORAGE_SERVICE_KEY=… node storage-files.mjs backup|verify|upload <pasta>");
  process.exit(64);
}
if (mode === "upload" && /\.supabase\.co/.test(STORAGE_URL) && process.env.ALLOW_REMOTE_UPLOAD !== "1") {
  console.error("upload para projeto remoto exige ALLOW_REMOTE_UPLOAD=1 (proteção contra gravar em produção por engano)");
  process.exit(64);
}
const headers = { authorization: `Bearer ${STORAGE_SERVICE_KEY}`, apikey: STORAGE_SERVICE_KEY };
const enc = (name) => name.split("/").map(encodeURIComponent).join("/");
const url = (bucket, name) => `${STORAGE_URL.replace(/\/$/, "")}/storage/v1/object/authenticated/${bucket}/${enc(name)}`;
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const md5 = (buf) => createHash("md5").update(buf).digest("hex");

async function get(bucket, name) {
  for (let i = 1; ; i++) {
    const r = await fetch(url(bucket, name), { headers });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    if (i >= 3 || r.status < 500) throw new Error(`HTTP ${r.status}`);
    await new Promise((s) => setTimeout(s, 1000 * i));
  }
}

const rows = (file) =>
  readFileSync(join(dir, file), "utf8").split("\n").filter(Boolean).map((l) => l.split("\t"));
let ok = 0;
const bad = [];

if (mode === "backup") {
  // bucket, name, size, eTag, mimetype
  const out = [];
  for (const [bucket, name, size, etag, mime] of rows("storage_objects.tsv")) {
    try {
      const buf = await get(bucket, name);
      const problems = [];
      if (size && Number(size) !== buf.length) problems.push(`tamanho ${buf.length} ≠ ${size}`);
      const e = (etag || "").replace(/"/g, "");
      if (e && !e.includes("-") && e !== md5(buf)) problems.push("md5 ≠ eTag");
      const path = join(dir, "storage", bucket, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, buf);
      out.push([bucket, name, buf.length, sha(buf), mime || ""].join("\t"));
      if (problems.length) bad.push(`${bucket}/${name}: ${problems.join(", ")}`);
      else ok++;
    } catch (err) {
      bad.push(`${bucket}/${name}: download falhou (${err.message})`);
    }
  }
  writeFileSync(join(dir, "storage_manifest.tsv"), out.join("\n") + (out.length ? "\n" : ""));
} else {
  for (const [bucket, name, size, hash, mime] of rows("storage_manifest.tsv")) {
    try {
      if (mode === "upload") {
        const path = join(dir, "storage", bucket, name);
        if (!existsSync(path)) throw new Error("arquivo ausente no backup");
        const r = await fetch(url(bucket, name).replace("/authenticated", ""), {
          method: "POST",
          headers: { ...headers, "x-upsert": "true", "content-type": mime || "application/octet-stream" },
          body: readFileSync(path),
        });
        if (!r.ok) throw new Error(`upload HTTP ${r.status}`);
      }
      const buf = await get(bucket, name);
      if (buf.length === Number(size) && sha(buf) === hash) ok++;
      else bad.push(`${bucket}/${name}: conteúdo diferente do backup`);
    } catch (err) {
      bad.push(`${bucket}/${name}: ${err.message}`);
    }
  }
}
// Logs públicos (BACKUP_PUBLIC_LOG=1): só o motivo, sem o caminho do objeto.
const pub = process.env.BACKUP_PUBLIC_LOG === "1";
for (const b of bad.slice(0, 20)) console.log(`   FALHA ${pub ? b.replace(/^.*?: /, "<objeto>: ") : b}`);
console.log(`   arquivos ${mode}: ${ok} íntegros, ${bad.length} com falha`);
process.exit(bad.length ? 2 : 0);
