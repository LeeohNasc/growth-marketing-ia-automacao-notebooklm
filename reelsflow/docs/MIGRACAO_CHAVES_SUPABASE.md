# Migração para as chaves novas do Supabase (preparada, NÃO implantada)

Contexto e ordem de implantação: `PLANO_ETAPA3_SEGURANCA.md` (fase B). Nenhuma chave real foi lida, alterada
ou revogada.

## O que muda
- `supabase/functions/_shared/keys.ts` (novo): `resolveKey(env, "secret" | "publishable")` lê
  `SUPABASE_SECRET_KEYS` / `SUPABASE_PUBLISHABLE_KEYS` (JSON, chave `default` ou a definida em
  `SUPABASE_<TIPO>_KEY_NAME`) e, na falta, as legadas `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_ANON_KEY`.
  Valida o prefixo (`sb_secret_` / `sb_publishable_`); nunca registra valores, só a origem.
- `worker-tick`: chave de serviço via `resolveKey` (Storage do worker); registra a origem uma vez por instância.
- `delete-account`: chave publicável (cliente do usuário) e secreta (admin) via `resolveKey`; sem nenhuma
  chave → 503 `not_configured` em vez de erro genérico. `verify_jwt` continua ligado (valida o JWT do usuário,
  que não muda nesta migração).
- Nada muda no app da Vercel (já usa `sb_publishable_`), no cron/`pg_net` (usa segredo próprio do Vault) nem
  no banco.

## Implantação (quando autorizada)
Cada função deve ser enviada com o arquivo compartilhado: `index.ts` (+ `worker.bundle.js` no worker) e
`../_shared/keys.ts`. Com o fallback, a implantação funciona mesmo antes de desativar as legadas; o log
`key_source`/`secret` mostra qual chave está em uso (esperado em produção: `secret_keys`).

## Testes
| Teste | Onde | Resultado (01/12) |
|---|---|---|
| `apps/worker/test/supabase-keys.test.ts` (8) | CI (`test:db`) | aprovado |
| `apps/worker/test/storage-new-keys.local.test.ts` (2): Storage do worker com `sb_secret_` — enviar, listar, link assinado, baixar, remover; chave inválida recusada | Supabase local (fora do CI) | aprovado |
| `scripts/test-edge-delete-account.cjs` (12): função real no Deno com chaves novas — 401 sem/ token inválido, 200 membro único (usuário e workspace removidos), 409 proprietário único com equipe, origem no log sem valores, 503 sem chaves, **fallback só com legadas → 200** | Supabase local + Deno 2.1.4 | aprovado |
| `deno check` de `worker-tick` e `delete-account` | local | aprovado |

Não coberto localmente: `worker-tick` completo no runtime do Supabase com a chave nova (o Storage usa a mesma
classe testada acima). Verificação em produção = ponto de aprovação B3 do plano.

## Rollback
Reimplantar `worker-tick` v6 e `delete-account` v2 (código atual da `main`). As legadas continuam ativas até a
fase D, então o rollback não depende de chaves.
