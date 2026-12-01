# Migração para as chaves novas do Supabase (preparada, NÃO implantada)

Contexto e ordem geral: `PLANO_ETAPA3_SEGURANCA.md` (fase B). Nenhuma chave real foi lida, alterada ou revogada.

## 1. O que muda no código
- `supabase/functions/_shared/keys.ts`:
  - `resolveKey(env, "secret" | "publishable")`: lê `SUPABASE_SECRET_KEYS` / `SUPABASE_PUBLISHABLE_KEYS` (JSON,
    chave `default` ou `SUPABASE_<TIPO>_KEY_NAME`), valida o prefixo e, na falta, usa as legadas.
  - `probeStorageKey` + `chooseServiceKey`: testam a chave nova contra o Storage e decidem o que fazer se ela
    for **recusada** (seção 2).
  - Nunca registram valores; só origem (`secret_keys` / `legacy`) e estado.
- `worker-tick`: escolhe a chave uma vez por instância com `chooseServiceKey`; abre/resolve o alerta
  `supabase_key_rejected`.
- `delete-account`: chaves via `resolveKey`; se a exclusão receber 401/403 com a chave nova e a legada ainda
  existir, tenta **uma vez** com a legada; sem chaves → 503 `not_configured`; falha → 500 (nada é apagado).
- Sem mudança no app da Vercel, no cron/`pg_net` (segredo próprio do Vault) ou no banco.

## 2. Cabeçalhos: chave nova só em `apikey`
- **Medido:** o supabase-js 2.119, sem sessão, copia a chave em `Authorization: Bearer` (inclusive `sb_secret_`).
- **Documentação (página "API keys"):** chaves novas não vão em `Authorization: Bearer`, **exceto se o valor for
  idêntico ao `apikey`**; o gateway substitui `Bearer sb_…` por um JWT interno, e o Storage aceita só `apikey`.
- **Supabase local (medido):** `apikey`+`Bearer` e só `apikey` dão o mesmo resultado (válida 200; recusada
  400/403) — o diagnóstico anterior **não** gerava falso negativo, mas dependia da exceção documentada.
- **Correção:** `apikeyOnlyFetch` remove o `Bearer` quando ele é a própria chave `sb_`, no cliente de Storage do
  worker e no cliente admin da `delete-account`; o diagnóstico envia **exatamente os mesmos cabeçalhos**. Chaves
  legadas (JWT) e tokens de usuário seguem como antes (a produção atual não muda).
- `SUPABASE_KEYS_ALLOW_LEGACY=false` (fase D): proíbe qualquer uso da legada (ausência ou recusa).

## 3. Chave nova com formato válido, mas recusada (401/403)
**O fallback de `resolveKey` cobre só ausência ou formato inválido.** Uma chave `sb_secret_…` bem formada, porém
revogada, de outro projeto ou digitada errado, passa por ele. Efeito sem proteção (analisado no código):

| Componente | O que acontece com a chave recusada | Impacto |
|---|---|---|
| Links assinados do worker (`signedUrl`) | retorna `null` (não lança) | o conector Zernio trata como falha **temporária** (`media_url`): publicações são **retentadas** e podem esgotar tentativas |
| Limpeza de Storage, listagem, remoção | lançam erro | limpeza fica pendente com `last_error` (sem perda de dados) |
| `delete-account` | `deleteUser` falha | 500; **nada é apagado** (falha segura) |

**Achado (Supabase local, 01/12):** o Storage responde a uma chave recusada com **HTTP 400** e corpo
`{"statusCode":"403","error":"Unauthorized"}` — não com 401/403. O teste considera os dois formatos.

**Proteção adicionada:**
| Situação | `worker-tick` | `delete-account` |
|---|---|---|
| nova aceita | usa a nova (`ok`); resolve o alerta | usa a nova |
| nova recusada + legada presente | usa a legada (`degraded`) + alerta `supabase_key_rejected` (erro) | tenta de novo com a legada; registra a recusa |
| nova recusada + sem legada | mantém a nova (`rejected`) + alerta **crítico** | 500, usuário preservado |
| erro de rede/5xx no teste | mantém a nova (`unverified`), sem alternar | — |
| só legada configurada (produção hoje) | não testa (`legacy_only`), comportamento atual | usa a legada |

**Risco residual:** depois de desativar as legadas (fase D), não há para onde voltar — por isso a fase D só
ocorre depois de 24 h com o estado `ok` e sem o alerta `supabase_key_rejected`. Uma recusa que aconteça só
depois do teste da instância (ex.: chave revogada no meio do dia) é percebida no próximo início de instância
(normalmente minutos) ou pelos erros de Storage nos logs.

## 4. Procedimento de implantação (requer autorização)
**Pré-requisitos (sem impacto)**
1. Chaves legadas **ativas** (não desativar nada nesta fase).
2. Você confirma no painel (Settings → API Keys) que existe a chave secreta **`default`** e que o painel de
   segredos das funções lista `SUPABASE_SECRET_KEYS` / `SUPABASE_PUBLISHABLE_KEYS` (só nomes; nenhum valor).
3. Registrar o estado atual: versões (`worker-tick` v6, `delete-account` v2), sinal do worker, execuções do
   agendador, alertas abertos, publicações agendadas nas próximas 24 h.

**Implantação**
4. Publicar `delete-account` (com `../_shared/keys.ts`) e `worker-tick` (com `worker.bundle.js` e
   `../_shared/keys.ts`), mantendo `verify_jwt` como está (true / false).
5. Nos logs da função, conferir `tick key choice` → `key_source: secret_keys`, `key_status: ok`.

**Verificações (somente leitura ou dados de teste)**
6. Worker: sinal a cada minuto, agendador 100% bem-sucedido, nenhum alerta novo, 10 min.
7. Storage: o worker gera link assinado de um vídeo existente (próximo ciclo com publicação, ou verificação
   manual só leitura autorizada) e a limpeza `storage_gc` não acumula erros.
8. Autenticação: login/logout com sua sessão (o app não muda, mas confirma a plataforma).
9. Exclusão de conta: com uma conta **de teste criada para isso** (autorização à parte), ou adiar a
   verificação real e confiar nos testes locais (seção 4).
10. Monitorar 24 h antes de qualquer passo da fase D.

**Critérios para interromper (rollback imediato)**
- `key_status` diferente de `ok` (`degraded`, `rejected`, `unverified` persistente) ou alerta
  `supabase_key_rejected`;
- erro de Storage (`signed url failed`, `list failed`, `remove failed`) nos logs;
- sinal do worker atrasado > 3 min ou execução do agendador com falha;
- publicação agendada que falhe por `media_url`;
- erro 5xx em `delete-account`.

**Rollback (minutos)**: republicar `worker-tick` v6 e `delete-account` v2 (código da `main` anterior). As
legadas continuam ativas, então o rollback não depende de chaves.

## 5. Testes (01/12)
| Teste | Onde | Resultado |
|---|---|---|
| `apps/worker/test/supabase-keys.test.ts` (20): JSON, nomes, fallback por ausência/formato, erro sem valores, **recusa 401/403/400-com-403**, escolha `ok`/`degraded`/`rejected`/`unverified`/`legacy_only`, **legada proibida**, cabeçalhos (`sb_` só `apikey`; JWT com Bearer), `apikeyOnlyFetch` | CI | aprovado |
| `storage-new-keys.local.test.ts` (5): Storage do worker com `sb_secret_` só em `apikey` (enviar, listar, link, baixar, remover); recusada; **válida → `secret_keys`**; formato inválido → legada; **revogada/recusada → legada só se permitido**; **indisponibilidade → `unverified`** | Supabase local | aprovado |
| `scripts/test-edge-delete-account.cjs` (16): função real no Deno — 401, 200, 409, 503, origem no log sem valores, só legadas → 200, **nova recusada + legada → 200**, **nova recusada sem legada → 500 com usuário preservado**, **legada proibida → 500 sem nova tentativa** | Supabase local + Deno | aprovado |
| `deno check` de `worker-tick` e `delete-account` | local | aprovado |

Não coberto localmente: `worker-tick` completo no runtime do Supabase com a chave nova (o Storage usa a mesma
classe testada). É a verificação 5–7 do procedimento.
