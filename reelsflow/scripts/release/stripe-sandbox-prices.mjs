#!/usr/bin/env node
// Gera (NÃO aplica) o SQL que cadastra preços de TESTE da Stripe em public.billing_prices da homologação.
//
// Uso (na sua máquina ou num ambiente com a chave de teste já configurada; nunca cole a chave no chat):
//   STRIPE_SECRET_KEY=sk_test_... node scripts/release/stripe-sandbox-prices.mjs \
//     business@1:month=price_xxx business@1:year=price_yyy pro@2:month=price_zzz > precos.sql
//
// O valor, a moeda e o intervalo vêm da própria Stripe (nada é digitado à mão). O script recusa:
//   * chave que não seja de teste (sk_test_/rk_test_);
//   * preço inativo, de Live Mode, não recorrente, ou com intervalo diferente do pedido;
//   * intervalo diferente de month/year ou plano/versão em formato inválido.
// O SQL resultante só insere se a versão do plano existir, e não duplica (on conflict do nothing).
// Ativar a versão do plano continua sendo uma decisão comercial separada: public.billing_activate_plan_version(id).

const key = process.env.STRIPE_SECRET_KEY ?? "";
if (!/^(sk|rk)_test_/.test(key)) {
  console.error("Recusado: STRIPE_SECRET_KEY precisa ser uma chave de TESTE (sk_test_ ou rk_test_).");
  process.exit(2);
}
const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("Informe pelo menos um item no formato plano@versao:intervalo=price_id");
  process.exit(2);
}

const sqlText = (s) => `'${String(s).replace(/'/g, "''")}'`;
const out = ["-- Gerado por scripts/release/stripe-sandbox-prices.mjs (modo de teste). Revise antes de aplicar.", "begin;"];
let failed = 0;

for (const a of args) {
  const m = /^([a-z]+)@(\d+):(month|year)=(price_[A-Za-z0-9]+)$/.exec(a);
  if (!m) {
    console.error(`✗ formato inválido: ${a}`);
    failed++;
    continue;
  }
  const [, plan, version, interval, priceId] = m;
  const r = await fetch(`https://api.stripe.com/v1/prices/${priceId}`, { headers: { authorization: `Bearer ${key}` } });
  const p = await r.json();
  if (!r.ok) {
    console.error(`✗ ${priceId}: Stripe respondeu ${r.status} (${p?.error?.code ?? "erro"})`);
    failed++;
    continue;
  }
  const problems = [];
  if (p.livemode) problems.push("é de Live Mode");
  if (!p.active) problems.push("está inativo");
  if (p.type !== "recurring" || !p.recurring) problems.push("não é recorrente");
  else if (p.recurring.interval !== interval || p.recurring.interval_count !== 1) problems.push(`intervalo ${p.recurring.interval_count}×${p.recurring.interval} (pedido: 1×${interval})`);
  if (!Number.isInteger(p.unit_amount) || p.unit_amount <= 0) problems.push("sem valor unitário fixo");
  if (problems.length) {
    console.error(`✗ ${priceId}: ${problems.join(", ")}`);
    failed++;
    continue;
  }
  console.error(`✓ ${plan} v${version} ${interval}: ${(p.unit_amount / 100).toFixed(2)} ${p.currency.toUpperCase()} (${priceId})`);
  out.push(
    `insert into public.billing_prices (plan_version_id, billing_interval, currency, unit_amount, stripe_price_id, livemode, active)`,
    `select v.id, ${sqlText(interval)}, ${sqlText(p.currency)}, ${p.unit_amount}, ${sqlText(priceId)}, false, true`,
    `from public.billing_plan_versions v where v.plan = ${sqlText(plan)} and v.version = ${Number(version)}`,
    `on conflict do nothing;`,
  );
}
out.push("commit;");
if (failed) {
  console.error(`${failed} item(ns) recusado(s); nenhum SQL emitido.`);
  process.exit(1);
}
console.log(out.join("\n"));
