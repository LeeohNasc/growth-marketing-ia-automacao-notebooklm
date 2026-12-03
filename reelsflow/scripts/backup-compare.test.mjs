import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const script = fileURLToPath(new URL('./backup/comparar.sh', import.meta.url));
const hash = 'a'.repeat(32);
const categories = [
  'colunas', 'constraints', 'enums', 'funcoes', 'grants_coluna',
  'grants_tabela', 'indices', 'policies', 'rls', 'triggers',
];
const original = [
  '== schema (inventario)',
  ...categories.map((category) => `${category} | 1 | ${hash}`),
  '== dados (fingerprint)',
  'public.vazia | 0 | -',
  `public.com_dados | 1 | ${hash}`,
  `public.worker (volátil) | 1 | ${hash}`,
  '== metadados',
  'auth_mig | 123 (4)',
  'storage_mig | 100 (4)',
  'postgres | 17',
  'extensao | pgcrypto 1.3',
].join('\n') + '\n';

function compare(t, a, b) {
  const dir = mkdtempSync(join(tmpdir(), 'criaflow-backup-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const origin = join(dir, 'origem.txt');
  const restore = join(dir, 'restaurado.txt');
  writeFileSync(origin, a);
  if (b !== undefined) writeFileSync(restore, b);
  const r = spawnSync('bash', [script, origin, restore], { encoding: 'utf8' });
  assert.ifError(r.error);
  return { status: r.status, text: r.stdout + r.stderr };
}

test('accepts complete evidence and ignores volatile row contents and extension version', (t) => {
  const other = original.replace(`public.worker (volátil) | 1 | ${hash}`, 'public.worker (volátil) | 0 | -')
    .replace('pgcrypto 1.3', 'pgcrypto 1.2');
  const r = compare(t, original, other);
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /^RESULTADO: APROVADO$/m);
});
test('rejects two equally truncated evidence files', (t) => {
  const truncated = original.split('== metadados')[0];
  const r = compare(t, truncated, truncated);
  assert.equal(r.status, 1, r.text);
  assert.doesNotMatch(r.text, /APROVADO/);
});
test('rejects missing restore evidence', (t) => {
  assert.equal(compare(t, original, undefined).status, 1);
});
test('rejects duplicated schema categories and invalid table fingerprints', (t) => {
  for (const corrupt of [
    original.replace('constraints', 'colunas'),
    original.replace(`com_dados | 1 | ${hash}`, 'com_dados | 1 | -'),
  ]) assert.equal(compare(t, corrupt, corrupt).status, 1);
});
test('reports true divergences in nonvolatile data, table list and metadata', (t) => {
  const other = original
    .replace(`com_dados | 1 | ${hash}`, `com_dados | 2 | ${hash}`)
    .replace('public.worker (volátil)', 'public.outro (volátil)')
    .replace('postgres | 17', 'postgres | 16');
  const r = compare(t, original, other);
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /FALHA dados \(tabelas não voláteis\)/);
  assert.match(r.text, /FALHA dados \(lista de tabelas voláteis\)/);
  assert.match(r.text, /FALHA metadados/);
  assert.doesNotMatch(r.text, /APROVADO/);
});
