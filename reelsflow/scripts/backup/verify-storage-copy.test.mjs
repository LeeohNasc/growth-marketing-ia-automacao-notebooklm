import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("verifica leitura dupla e detecta divergências no Storage recuperado", t => {
  const root = mkdtempSync(join(tmpdir(), "criaflow-storage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const first = join(root, "first");
  const second = join(root, "second");
  const before = join(root, "before.json");
  const after = join(root, "after.json");
  for (const dir of [first, second]) {
    mkdirSync(dir);
    writeFileSync(join(dir, "clip"), "video");
  }
  const contents = JSON.stringify({ Contents: [{ Key: "clip", Size: 5, ETag: "fixture" }] });
  writeFileSync(before, contents);
  writeFileSync(after, contents);

  const verifier = fileURLToPath(new URL("./verify-storage-copy.mjs", import.meta.url));
  const run = (...copies) => spawnSync(process.execPath, [verifier, before, after, ...copies], { encoding: "utf8" });
  const capture = run(first, second);
  assert.equal(capture.status, 0, capture.stderr);
  const readback = run(first);
  assert.equal(readback.status, 0, readback.stderr);
  assert.equal(readback.stdout, capture.stdout);

  writeFileSync(join(second, "clip"), "other");
  assert.equal(run(first, second).status, 1);
  writeFileSync(join(first, "extra"), "x");
  assert.equal(run(first).status, 1);
});
