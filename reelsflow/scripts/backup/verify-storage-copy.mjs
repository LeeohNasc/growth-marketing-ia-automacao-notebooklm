import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";

const [before, after, first, second] = process.argv.slice(2);
assert.ok(first, "Uso: node verify-storage-copy.mjs antes.json depois.json cópia1 [cópia2]");
async function inventory(path) {
  const value = JSON.parse(await readFile(path, "utf8"));
  assert.ok(!value.IsTruncated, "Inventário não contém o bucket completo");
  const items = value.Contents ?? [];
  const map = new Map();
  for (const {Key, Size, ETag} of items) {
    assert.ok(typeof Key === "string" && Key.split("/").every(p => p && p !== "." && p !== ".." && !p.includes("\\")), "Chave sem representação segura no disco");
    assert.ok(Number.isSafeInteger(Size) && Size >= 0 && typeof ETag === "string", "Metadado inválido");
    assert.ok(!map.has(Key), "Inventário com chave duplicada");
    map.set(Key, { Size, ETag });
  }
  return map;
}
async function localFiles(base) {
  const files = new Set();
  async function walk(dir) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, item.name);
      if (item.isDirectory()) await walk(path);
      else {
        assert.ok(item.isFile(), "Cópia contém entrada não regular");
        files.add(relative(base, path).split(sep).join("/"));
      }
    }
  }
  await walk(base);
  return files;
}
async function evidence(path) {
  const size = (await stat(path)).size;
  const digest = createHash("sha256");
  for await (const block of createReadStream(path)) digest.update(block);
  return { size, sha256: digest.digest("hex") };
}
try {
  const source = await inventory(before);
  const current = await inventory(after);
  assert.deepEqual(current, source, "Origem mudou durante as cópias");
  const roots = second ? [resolve(first), resolve(second)] : [resolve(first)];
  for (const root of roots) assert.deepEqual(await localFiles(root), new Set(source.keys()), "Cópia incompleta ou com arquivos extras");
  const manifest = [];
  for (const key of [...source.keys()].sort()) {
    const [left, right] = await Promise.all(roots.map(root => evidence(join(root, key))));
    assert.equal(left.size, source.get(key).Size, "Tamanho divergente da origem");
    if (right) assert.deepEqual(left, right, "Leituras com conteúdo divergente");
    manifest.push({ key, ...left });
  }
  console.log(JSON.stringify({ files: manifest.length, bytes: manifest.reduce((n,x)=>n+x.size,0), manifest }));
} catch (error) {
  // Não imprimir valores reais do AssertionError ou caminhos de objetos.
  console.error("Falha na verificação do Storage:", error.code === "ERR_ASSERTION" ? error.message.split("\n")[0] : error.code ?? "entrada inválida");
  process.exitCode = 1;
}
