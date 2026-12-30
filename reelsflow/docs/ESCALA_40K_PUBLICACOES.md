# Publicação automática: 40.000 publicações/dia (10.000 clientes × 4)

Rodada 24 — 28/12/2026. Ambiente: homologação `oejdfucnvrsusdbjkfmm` (Supabase Free) e PG16 efêmero local.
Nenhuma publicação real; provedor Zernio **simulado** nos testes de carga.

## 1. Defeito corrigido (crítico)

`claimPublications`, `claimJobs` e `reconcileUncertain` usavam `update ... where id in (select ... limit N for update skip locked)`.
Quando as estatísticas diziam "quase tudo publicado" e um pico virava fila antes do próximo ANALYZE (situação normal
num horário de pico), o planejador escolhia *nested loop semi join*, reexecutava a subconsulta por linha e **ignorava o LIMIT**.

| Medição (n itens vencidos, limite 10) | Antes | Depois |
|---|---|---|
| n = 300 | 300 reivindicados | 10 |
| n = 2.000 | 2.000 reivindicados | 10 |

Consequência antes da correção: um único ciclo podia colocar milhares de itens em `preparing` com lease de 120 s,
estourar o tempo da Edge Function e gerar ondas de expiração/reprocessamento (sem duplicar posts graças ao checkpoint,
mas com atrasos e carga desnecessária). Correção: seleção em CTE (`with picked as (... limit ... skip locked) update ... from picked`).
Teste de regressão `apps/worker/test/claim-limit.test.ts` reproduz o gatilho: **falha no código antigo (1.500 ≠ 5) e passa no novo**.

## 2. Publicação na homologação (prioridade 1)

| Item | Valor |
|---|---|
| Commit | `e6f67e3` (branch `claude/zellon-estabilizacao`) |
| worker-tick | v9 → **v10** (carregador fixado no commit; pacote sha256 `aa203b2b…8615e`, idêntico ao local) |
| Cron `reelsflow-worker-tick` | corpo `{}` → `{"concurrency":8,"poll_budget_ms":5000,"tick_budget_ms":40000}` |
| Backup | carregador v9 (fixado em `271792a`) + `backup_plano_teste.cron_worker_tick_antes_v10` (md5 `b07f7e8e…`) |
| Verificação | logs `tick done` com `concurrency:8`, sem erros, 214–296 ms por ciclo ocioso |

Rollback (≈1 min, sem perda de dados):
1. `select cron.alter_job(1, command := (select command from backup_plano_teste.cron_worker_tick_antes_v10));`
2. Republicar worker-tick com o carregador fixado em `271792a` (verify_jwt false).

## 3. Capacidade — teórica × medida × validada

| Tipo | Valor | Base |
|---|---|---|
| Necessidade média | 40.000/dia ≈ **28/min** | 10.000 × 4 |
| Necessidade de pico (hipótese) | 20% do dia em 1 h → **≈ 133/min**; pior caso "todos no mesmo minuto" = 10.000 de uma vez | horários populares (19h–21h) — **não medido** |
| Teórica edge atual (antes) | **3/min** | 1 invocação/min × concorrência 3 × espera 40 s |
| Teórica edge ajustada (agora) | ≈ 8 × (40 s / duração por item) por minuto; com provedor de 5–10 s por item ≈ **30–60/min** | fórmula; **não medida sob carga no edge** |
| **Medida** (código real do worker, Zernio simulada, PG local) | 540/min (1.000 itens); **964/min (10.000 de uma vez)**; 149–998/min com provedor lento (5–30 s) | §4 |
| **Validada em produção** | **nenhuma** | ZERNIO_API_KEY ausente; nenhuma publicação real autorizada |

Conclusão: o código e o banco suportam 40 mil/dia com folga (medido). O gargalo é o **executor**:
a Edge Function no plano Free (CPU 2 s/requisição, duração máx. 150 s, 1 cron/min) cobre a média,
mas **não** cobre um pico concentrado de milhares no mesmo minuto — a fila drena em dezenas de minutos.

## 4. Testes de carga (provedor simulado, código real)

Falhas injetadas: 3% HTTP 429 (com Retry-After), 2% HTTP 500, 1% "resposta perdida após criar o post".

| Cenário | Resultado | Duplicados | Conta/perfil errado | Isolamento |
|---|---|---|---|---|
| 1.000 itens, 4 executores × 10 | 1.000/1.000 em 111 s | 0 | 0 | 0 violações |
| 10.000 de uma vez (antes da correção) | 10.000/10.000 em 334 s | 0 | 0 | 0 |
| **10.000 de uma vez (após a correção, provedor sem idempotência)** | 10.000/10.000 em 622 s (315×429, 208×500, 113 perdidas) | **0** | **0** | **0** |
| 2.000, provedor sem idempotência | 2.000/2.000 em 74 s | 0 | 0 | 0 |
| **Queda (kill -9) no meio, provedor lento 5–30 s** | na queda: 35 em andamento, 252 posts criados; retomada: **2.000/2.000**, 2.000 posts | **0** | **0** | **0** |

Observação honesta: o 10k pós-correção foi mais lento (622 s × 334 s) porque agora cada ciclo pega só o que pode
processar; antes, ciclos "pegavam tudo" e os leases expirados escondiam o problema. A recuperação após a queda
depende da expiração do lease (120 s) — itens interrompidos atrasam no máximo ~2–4 min, sem duplicar.

## 5. Arquitetura recomendada por fase

| Fase | Executor | Custo adicional | Cobre |
|---|---|---|---|
| Até ~1.000 clientes | Edge Function + pg_cron (atual, ajustado) | US$ 0 | média e picos moderados |
| 1.000–10.000 clientes | **Worker contínuo existente** (`apps/worker/src/main.ts`, `runLoop`) em 1–2 contêineres | ≈ US$ 5–10/mês por contêiner (a contratar, **requer aprovação**) | picos de milhares; medido 964/min com 4×10 |
| > 10.000 / multi-região | Avaliar Cloudflare Queues | ver §6 | — |

O worker contínuo já existe, usa o mesmo `tick()` testado acima, tem heartbeat, watchdog (`reelsflow-worker-watchdog`),
reapers de lease e reconciliação de incertos. Nenhum código novo é necessário — só hospedagem.

## 6. Avaliação Cloudflare Workers + Queues (preços lidos em 28/12/2026)

- Workers Paid: US$ 5/mês, 10 M requisições e 30 M ms de CPU incluídos; Queues: 1 M operações/mês incluídas,
  US$ 0,40/M adicionais; 3 operações por mensagem (escrita, leitura, exclusão) + 1 leitura por nova tentativa.
- 40.000/dia ≈ 1,2 M mensagens/mês ≈ 3,6 M operações → ≈ **US$ 1,04 + US$ 5 = ~US$ 6/mês**.
- Limites úteis: consumidor até 15 min de duração, CPU até 5 min, 250 consumidores simultâneos, lotes de até 100.

**Recomendação: não migrar agora.** O custo é baixo, mas exige reescrever o executor (Postgres via Hyperdrive,
sem ffmpeg para o processamento de mídia, novo modelo de deduplicação). A fila já está no Postgres com garantias
testadas (0 duplicados em todos os cenários). Reavaliar só se o worker contínuo não bastar.

## 7. Limites de API

- Zernio: limites **não documentados**; o cliente respeita 429 + Retry-After sem consumir tentativas. Testado com 3% de 429.
- Meta (direto): limite diário de publicações por conta via API existe (consultável em `content_publishing_limit`); valor exato **não reconferido nesta rodada** — a confirmar na documentação da Meta antes do lançamento. Com 4/dia por cliente a folga é provável, não garantida.
- Regra estrutural: no máximo 1 publicação em andamento por conta (índice único) + espaçamento mínimo por conta.

## 8. Limites oficiais da Zernio e controle automático (rodada 25, 28/12/2026)

Fonte: docs.zernio.com/guides/rate-limits, /guides/idempotency e /webhooks (lidas em 28/12/2026).

- O orçamento é **do workspace Zernio**, não da chave nem de cada cliente: uma única integração central atende todos.
  Faixa por contas conectadas: 0–2 → 60 req/min; 3–1.000 → 600; 2.000 → 1.200; 5.000 → 3.000; **10.000 → 6.000**.
- **Medido na nossa conta hoje (GET /v1/profiles):** `X-RateLimit-Limit: 60` → faixa gratuita.
- Cadência por conta: 25 posts/hora; Instagram 100/dia; Facebook 250; TikTok 15. Com 4/dia por cliente, folga ampla.
- **Risco a confirmar:** workspaces **sem faturamento** recebem `402 workspace_billing_required` em escritas via chave.
  Se a nossa conta Zernio não tiver faturamento ativo, a primeira publicação real falhará com 402
  (o worker já espera sem gastar tentativa e abre alerta crítico `zernio_payment_required`).

Requisições por publicação (configuração v11: espera de 5 s por ciclo): conferir conta (1) + criar (1) + 1 consulta
por ciclo até concluir (≈ 2–3) → **≈ 4–5 por publicação**.

| Contas conectadas | Limite | Publicações/min teóricas (÷5) | 40.000/dia exige (média) |
|---|---|---|---|
| 0–2 | 60 | ≈ 12 | — (faixa só vale até 2 contas) |
| 3–1.000 | 600 | ≈ 120 | 28/min ≈ 140 req/min |
| 10.000 | 6.000 | ≈ 1.200 | idem — folga de ~40× |

Implementado e testado (commit 879effd, worker-tick v11):
1. Leitura do saldo (`X-RateLimit-*` da v1 e `RateLimit-*` da v2) em toda resposta; com o saldo esgotado o cliente
   espera até 3 s ou recusa **localmente** com 429 antes de enviar. Escritas param com 10% de reserva,
   para que as consultas de posts já enviados continuem. Como todos os executores leem o mesmo contador remoto,
   o ajuste é coletivo sem coordenação extra.
2. Erro no formato oficial aninhado `{ error: { code, details, requestId } }` agora é lido
   (antes `duplicate_content` e `idempotency_conflict` caíam como erro genérico); espera do corpo
   (`details.retryAfterSeconds`) quando falta o cabeçalho.
3. `409 duplicate_content` que aponta post com o **nosso** `externalId` é adotado; o de outra publicação nunca.
4. **429 não gasta mais tentativa** (antes, num pico, publicações sadias virariam falha definitiva).

Rollback do worker: carregador fixado em `e6f67e3` (v10) ou `271792a` (v9).
Pendência de baixo risco: `zernio-connect` segue na v1 (cliente sem as melhorias 1–2); atualização exige
republicar o conteúdo completo da função.
Melhoria futura (fora do escopo atual): webhooks `post.published/post.failed` reduziriam as consultas a ≈ 2 req/publicação.
