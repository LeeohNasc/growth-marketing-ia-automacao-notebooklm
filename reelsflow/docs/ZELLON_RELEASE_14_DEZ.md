# Zellon AI — Operação de conclusão (11 a 14/12/2026)

Documento de acompanhamento da branch `claude/zellon-redesign` (base `bbadbaf`, Fase 0 aprovada).
Homologação: https://criaflow-demo.vercel.app (Supabase `criaflow-demo`, dados fictícios, contas simuladas).
Produção **não foi alterada**: nenhum deploy, nenhuma migration, nenhuma cobrança, nenhuma publicação real.

> Status geral em 12/12 (Fase 9.1): **D7 (cookie sem `Secure`) corrigido e validado (E2E 25/25); backup/restauração e
> rollback 19–34 reexecutados com evidência; revisão independente do PR #35 sem bloqueador de auth/RLS. Decisão:
> NO-GO comercial mantido** — depende de configuração (seção 12.5) e da correção do Preview da Vercel (12.1, aguarda
> autorização).

## 1. Fases do redesign

| Fase | Status | Commit(s) | Testes / evidência | Pendências |
|---|---|---|---|---|
| 0 Casca, menu, títulos | Aprovada | `bbadbaf` | — | — |
| 1 Início (dashboard) | Concluída | `1626da6`, `b15dba3` | indicadores só com dado real (RPC `publication_analytics`); "—" sem métrica; loading próprio; contadores iguais a menu e Publicações (f0nav) | — |
| 2 Biblioteca | Concluída | `6bc8836` | 3 larguras sem rolagem lateral; seleção + "Publicar" leva ao Composer com a mídia | filtro por tipo não incluído (P2) |
| 3 Calendário | Concluída | `8a84d33`, `92e8859` | regras de horário/fuso/permissão intactas; ícone do Instagram corrigido (id de gradiente duplicado) | títulos truncam no mês em 1366 (P2) |
| 4 Composer | Concluída | `dee07e4`, `92e8859`, `9278f14`, `4d11f59`, `3ac749f` | fluxos de criar/editar preservados; ver defeitos D2–D5 | legenda por rede e "Descartar" não incluídos (P3) |
| 5 Publicações | Concluída | `ef96158`, `b15dba3` | worker não alterado nesta fase; motivo de falha só do banco | busca por texto não incluída (P2) |
| 6 Studio | Concluída | `2ddb9e5` | criar rascunho nos 3 editores (E2E); altura do editor corrigida | miniaturas neutras (P2) |
| 7 Mobile | Concluída | `597243e`, `9278f14` | barra inferior (Início, Calendário, Criar, Biblioteca, Mais), toque 48 px, some no Composer/editores; teclado virtual não cobre a legenda | — |
| 8 Homologação final | Em andamento | `f7acd0f` (+ acima) | seção 3 | seção 6 |

Larguras: 1920, 1366 e 390 px sem rolagem horizontal em 9 telas (`f0cap`); 18/18 telas alcançáveis pela navegação, 0 erros de JS (`f0reach`); 61/61 verificações de navegação (`f0nav`).

## 2. Testes automatizados (branch em `3ac749f`)

| Suíte | Resultado |
|---|---|
| `pnpm lint` (5 pacotes) | ok |
| `tsc` web e worker | ok |
| domínio | 153/153 |
| conectores | 79/79 |
| scripts (`node --test`) | 0 falhas |
| banco (`scripts/test-db.sh`, RLS + migrations 1–34) | 241/241 |
| worker integração (pg) | 153 ok, 5 pulados (exigem Supabase local) |
| corrida/B1 com postgres.js (driver da Edge Function) | 11/11 |
| CI `verify` | ver seção 7 |

Regressão das migrations 31, 32, 33: cobertas pelas suítes de banco/worker acima (`retry-reopen`, `visual-planner`, `editor-plans-only`), todas verdes.

## 3. Auditoria funcional na homologação (`scratchpad` f8e2e, operações reais)

Rodada `f8h`: **24/25**. Única falha: cookie sem `Secure` (D7, mitigado).

- Sessão: sem sessão → login; senha errada → aviso; workspace alheio não abre; sair → rota protegida volta ao login.
- Papéis (API com token real do editor): aprovar → 403/42501; agendar planejado → 403/42501. Editor não vê "Agendar" no lote.
- Composer: incompatível (imagem + YouTube) recusa e não deixa rascunho; clique duplo em Agendar → 1 publicação; repetir o mesmo pedido → "já agendado", sem duplicar.
- Calendário (lista) e Prévia do feed abrem sem erro.
- Planejar em lote: salva como planejado (rascunho); salvar → recarregar → salvar → "já estava salvo — nada foi duplicado".
- Studio: Novo vídeo, Novo Card Editorial, Nova Tela Dividida criam rascunho e abrem o editor, sem erro de JS.
- Publicação simulada pelo worker real da homologação (perfil que publica + perfil que falha): seção 3.1.

### 3.1 Publicação simulada, falha e nova tentativa (worker real da homologação, campanha `1022230d`)
1. Composer agenda 1 imagem em 2 perfis simulados para 01:33 UTC (um configurado para falha definitiva).
2. Worker: perfil de teste → `published` 01:33:01 (1 tentativa); perfil "falha" → `failed_permanent` (1 tentativa); campanha → `completed`.
3. Perfil "falha" volta ao modo sucesso; duas retentativas **simultâneas** (`reschedule_job`, token do owner) → 204/204;
   campanha volta a `active` uma única vez (`campaign_reopened`: true, false); continuam 2 publicações.
4. No novo horário: perfil "falha" → `published` 13:45:01 (1 tentativa); campanha → `completed` de novo.
   Posts remotos simulados desde 01:30: **1 por perfil** — nada reenviado, nada duplicado.
5. O perfil simulado "falha" ficou em modo sucesso (estado anterior ao teste).

## 4. Defeitos

| # | Sev. | Defeito | Causa | Correção | Contraprova |
|---|---|---|---|---|---|
| D1 | P0 (publicação confiável) | "Tentar novamente" podia deixar a publicação "Agendada" para sempre numa campanha que o worker concluía no mesmo instante | TOCTOU no worker: escolhia campanhas sem pendências e concluía em outro comando, sem reconferir | migration 34 `app.complete_campaign_if_done` (trava a campanha e reconfere) + worker usa a função, com volta ao caminho antigo se ela não existir | 2 testes reproduzem a corrida (vermelhos antes, verdes depois) com pg e postgres.js; teste de rollback |
| D2 | P0 (operação principal) | Em 1366×900, o painel fixo do lote cobria "Salvar como planejado" | regressão da fase 4: `sticky` preso ao grid inteiro | conteúdos + opções num bloco próprio | `elementFromPoint` = campo de horários antes; E2E salva depois |
| D3 | P1 | Composer recusado por incompatibilidade deixava campanha em rascunho com publicação parcial | rascunho mantido para "retomar", mas não retomado com outro conjunto de perfis | arquiva o rascunho (mesma RPC já usada) | E2E: 0 rascunho ativo após a recusa |
| D4 | P1 | Lote salvo, página recarregada e salvo de novo → lote duplicado | chave de idempotência só na memória da página | chave também na aba (sessionStorage) | E2E: 2º salvamento → "já estava salvo" |
| D5 | P1 | Celular: barra de ações do Composer cobria a legenda com o teclado aberto | barra fixa de ~160 px | fixa só a partir de 640 px | medição 390×450 |
| D6 | P2 | Contadores divergentes (menu 7 × aba 8; "Agendadas" 133 incluía planejados) | grupos de status diferentes entre telas | mesmos critérios em todas | f0nav: menu = Início = aba |
| D7 | P3 | Cookie de sessão sem `Secure` | padrão do `@supabase/ssr` | **corrigido (Fase 9.1, `436baea`)**: `secure` ligado quando o site é HTTPS; `httpOnly` segue desligado por exigência do cliente do navegador | E2E `f91a`/`f91b` 25/25 (`secure=true sameSite=Lax`) |
| D8 | P2 | Ícone do Instagram em branco no calendário; grade do Composer sobreposta; abas duplicadas; cabeçalho quebrando em 1366 | id de SVG duplicado; `aspect-ratio` em grid com altura máxima | `useId`; `auto-rows-max` | capturas r4 |
| D9 | P2 (dado) | 1 publicação da homologação presa em "Agendada" desde 08/12 numa campanha concluída | defeito B1 antes da migration 31 chegar à homologação | nenhuma (resíduo de teste) | auditoria: retentativa 03:50 sem `campaign_reopened` |

Pendentes conhecidos (não bloqueiam): textos de erro citam "Instagram" para toda rede (`lib/labels.ts`, P2); token `border-sidebar-border` sem mapeamento (P3); `test-homolog/quick-publish.cjs` desatualizado após a migration 33 (P3).

## 5. Migrations

Produção (`reelsflow-dev`, leitura em 12/12) tem 13 migrations: 1–11, 15 e 17 (os números 12, 13, 14, 16 e 18 não
existem nesta branch). Pendentes para produção: **19–34 = 16 migrations** (a versão anterior deste documento dizia
"18–34 (17)": errado, corrigido na Fase 9). Homologação tem todas.
Observação: na homologação a 34 ficou registrada como `20261212003932` (versão gerada pelo aplicador); o conteúdo é o do arquivo `20261212000034`.
Rollback por migration: `docs/rollback/*_down.sql`, agora para **todas** as 19–34 (25, 26 e 29 foram escritas na Fase 9;
19 é correção de defeito e o arquivo só documenta como reaplicar a versão anterior). Prova: seção 11.4.

## 6. Prontidão comercial e bloqueios

| Área | Situação verificada | Bloqueio / ação necessária (dono) |
|---|---|---|
| Cadastro e confirmação de e-mail | fluxo existe; na demo o e-mail sai pelo SMTP padrão do Supabase (poucos envios/h) e o link aponta para `localhost` | configurar SMTP próprio e Site URL/Redirect URLs no Auth de produção; testar cadastro com e-mail real |
| Recuperação de senha | mesma dependência de SMTP/Site URL | idem |
| Sessão e papéis | E2E ok (seção 3); RLS 241/241 | — |
| Zernio (conexão, reconexão, publicação) | coberto por testes com respostas simuladas; **nunca exercitado contra a API real** | chave de teste Zernio + conta social de teste |
| Idempotência e retries | comprovados (testes + worker real da homologação) | — |
| Limites por plano | testes de banco (quotas/entitlements) | validar com assinatura real de teste |
| Stripe (checkout, webhooks, upgrade/downgrade, cancelamento, expiração) | contrato e fluxo com Stripe simulada local; **sandbox real nunca executado** | conta Stripe em modo teste, preços de teste, endpoint de webhook apontado para a homologação |
| Migrations | 19–35 pendentes em produção (17; não existe 18) | janela de implantação autorizada, após backup |
| Backup/restore | procedimento comprovado localmente (banco + 109 arquivos) | **backup de produção não executado** (exige senha do banco e service_role, só na máquina do dono) |
| Monitoramento/logs | heartbeat do worker, vigia a cada 5 min, alertas operacionais no banco | e-mail de alerta está desligado; definir destino |
| Segredos | nenhum segredo no repositório nem nos artefatos | — |

## 7. Plano de rollback
1. **App (Vercel):** promover de volta o deployment de produção anterior (telas não dependem das migrations novas para abrir).
2. **Worker (`worker-tick`):** reimplantar a versão anterior, salva em `docs/rollback/worker-tick-prod-v7/` (cópia lida da produção em 12/12); a migration 34 é inócua sem o worker novo e pode ser removida com `docs/rollback/20261212000034_down.sql`.
3. **Banco:** cada migration 19–34 tem `docs/rollback/<versão>_down.sql`, aplicados em ordem reversa (34 → 19); cadeia provada em Postgres local (seção 11.4). Rollbacks de 21–27 apagam dados criados depois da implantação (planos, projetos do Studio/Split, métricas): se houver perda de dado relevante, restaurar o backup feito imediatamente antes (por isso o backup comprovado é pré-requisito).
4. Critério para acionar: login quebrado, publicação duplicada/indevida, erro de cobrança ou alerta crítico do worker por mais de 10 min.

## 8. Checklist de lançamento
- [x] Fases 1–8 integradas e na homologação
- [x] Testes automatizados verdes; CI `verify` verde em `3ac749f`
- [x] E2E de sessão, papéis, Composer, lote, calendário, feed, Studio, worker, falha e retentativa
- [x] Corrida retentativa × conclusão corrigida e testada (migration 34)
- [x] PR em rascunho (#35), sem merge
- [x] Worker com a migration 34 implantado e verificado na homologação (11.1)
- [x] Backup/restore e cadeia de rollback 19–34 comprovados localmente (11.3, 11.4)
- [ ] Backup de produção + restauração verificada (dono)
- [ ] SMTP + Site URL/Redirect URLs de produção; cadastro e recuperação com e-mail real (dono)
- [ ] Stripe sandbox real: checkout, webhook, upgrade/downgrade, cancelamento, expiração (dono fornece conta de teste)
- [ ] Zernio com chave de teste: conectar, reconectar, publicar em conta de teste (dono)
- [ ] Consulta de leitura em produção por publicações presas do defeito B1 (autorização)
- [ ] Janela de implantação das migrations 19–35 + deploy do `worker-tick` (autorização)
- [ ] Autorização final do responsável

## 9. Decisão
**NO-GO para lançamento comercial hoje.** Nenhum P0 de código aberto; o produto está pronto para homologação final.
Faltam itens que dependem de ação externa: backup de produção comprovado, SMTP/Auth, Stripe e Zernio reais e a
janela de migrations. Com eles concluídos e verdes, a recomendação passa a GO.

## 10. CI e PR
- CI `verify`: **sucesso** em `3ac749f`, `d996d95` e `c29ea3a`.
- PR em rascunho: https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/pull/35 (não fazer merge).

## 11. Fase 9 — prontidão comercial (12/12)

Nenhuma alteração em produção, nenhum merge, nenhuma cobrança, nenhuma publicação real. Leituras em produção:
`list_migrations`, `list_edge_functions`, `get_edge_function worker-tick` e `/auth/v1/settings` (público).

### 11.1 Homologação: correção do worker implantada só lá
- Antes do deploy: ticks da homologação registram `zernio_configured:false` e `email_configured:false`; o Vault tem
  só `worker_tick_secret`; as 3 contas Zernio da demo são fictícias e seus jobs estão parados desde 07/12 (o worker
  não as processa sem chave). As únicas contas que publicam são as 2 simuladas (`platform = mock`), sem rede externa.
- Bundle do worker regenerado (`c29ea3a`): agora contém `app.complete_campaign_if_done` (antes: 0 ocorrências).
- `worker-tick` da homologação: versão 6 → **7** (fixada em `c29ea3a`, `verify_jwt` desligado como antes).
  Produção continua na versão 7 própria, de 01/12 (não tocada).
- Ciclo real após o deploy (campanha `25d8e46c`, 2 perfis simulados, um em falha definitiva):
  1. 15:12:00 perfil de teste → `published` (1 tentativa); perfil "falha" → `failed_permanent`; 15:13:01 campanha → `completed`
     (`{published:1, failed_permanent:1}`). Único erro nos logs desde o deploy: essa falha forçada.
  2. Perfil "falha" volta a sucesso; duas retentativas **simultâneas** (`reschedule_job`) → 204/204; `campaign_reopened` = true, false.
  3. Ticks de 15:15 a 15:18 **não** concluíram a campanha com a publicação agendada (o cenário do D1).
  4. 15:19:01 perfil "falha" → `published` (1 tentativa); 15:20:00 campanha → `completed` (`{published:2}`).
  - Limite da evidência: o Postgres da homologação não conta chamadas de função (`track_functions = none`); que o worker
    usou `complete_campaign_if_done` é inferido (função existe → caminho novo; o antigo só roda com erro 42883, ausente nos logs).

### 11.2 Auditoria de configuração (somente nomes e presença; nenhum valor lido ou impresso)

**Vercel `reelsflow` (produção, `reelsflow-xi.vercel.app`)**

| Variável | Production | Preview | Observação |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` / `..._PUBLISHABLE_KEY` / `NEXT_PUBLIC_SITE_URL` | sim | sim | **Preview aponta para o banco de PRODUÇÃO** |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (sensíveis) | **não** | sim | não dá para saber se é `sk_test_` sem ler o valor; o código recusa `sk_live_` sem `BILLING_ALLOW_LIVE=true` |
| `STRIPE_PRICE_*` (3), `STRIPE_PORTAL_CONFIGURATION` | **não** | sim | o código atual lê preços do banco (`billing_prices`), não dessas variáveis |
| `SUPABASE_SERVICE_ROLE_KEY` | **não** | **não** | sem ela `billingConfig().configured = false`: **checkout desligado em qualquer ambiente** |
| `AUTH_RATE_SECRET` | **não** | **não** | sem ela o limite de tentativas só-por-e-mail fica DESLIGADO (por segurança); continua o limite por IP |
| `BILLING_RECONCILE_TOKEN` | não | não | rota `/api/billing/reconcile` responde 401 |
| `ZERNIO_SELF_CONNECT` | não | não | sem ela a conexão de contas pela própria tela fica oculta |

**Vercel `criaflow-demo` (homologação)**: só `NEXT_PUBLIC_*` (Supabase da demo), `NEXT_PUBLIC_SITE_URL` da demo,
`ENABLE_SIMULATED_ACCOUNTS=true` e `AUTH_RATE_SECRET`. Sem Stripe, sem service role, sem Zernio — por desenho.

**Supabase Auth** (`/auth/v1/settings`, demo e produção iguais): cadastro aberto, confirmação de e-mail obrigatória
(`mailer_autoconfirm=false`), só provedor e-mail. **SMTP e Site URL não são legíveis por API pública** sem o token de
gestão; o achado anterior (link de confirmação da demo apontando para `localhost`) continua sem contraprova.

**Edge Functions**: produção tem `worker-tick` (v7), `delete-account`, `meta-data-deletion`; **não tem `zernio-connect`**
(necessária para conectar contas Zernio pela tela). Homologação tem `worker-tick` e `demo-setup`. Nomes de secrets de
Edge Functions não são listáveis pelas ferramentas desta sessão.

### 11.3 Backup e restauração
`selftest-source.sh` (Supabase local descartável com as migrations 1–34 e dados fictícios) → `backup-restore-verify.sh`:
**COMPROVADA** em 37 s — 82 tabelas idênticas por hash, 74 políticas, 73 RLS, 53 grants, 134 funções (corpo),
58 gatilhos, 16 papéis, 8 extensões; arquivos do Storage 3/3 íntegros (sha256 lido do destino). Exit 0.
Limite: origem local, não a produção. Backup de produção **não executado** (exige senha do banco e service_role).

### 11.4 Migrations 19–34: revisão e prova de rollback
- Revisão de operações destrutivas: só `media_assets.kind` (28) é recriada (coluna gerada; mesmos valores para vídeo e
  imagem; reescreve a tabela — em produção são poucos registros). Os demais `delete` estão dentro de funções.
- Rollbacks que faltavam escritos: 25 (Split), 26 (métricas), 29 (reservas Zernio) e 19 (documental: não reverter).
- `scripts/release/rollback-chain.sh` (Postgres efêmero local): aplica 1–34 → reverte 34→19 → catálogo
  (colunas, funções com hash do corpo, políticas, gatilhos, constraints, índices, buckets, enums) **igual ao de 1–17**
  (856 = 856 objetos; única diferença: `meta_data_deletion`, intencional) → reaplica 19–34 → **igual ao de 1–34**.
- Achado durante a prova: os rollbacks 31–33 apagam a linha em `supabase_migrations.schema_migrations`; num banco sem
  essa tabela (fora do Supabase) eles falham inteiros — no Supabase real a tabela existe. Sem mudança.

### 11.5 Plano de implantação (para quando houver autorização; nada disto foi executado)
1. Congelar: pausar a fila (`workspaces.queue_paused`) só se houver publicações nos 30 min da janela.
2. Backup de produção com `backup-restore-verify.sh` (ou workflow `reelsflow-backup`, modo backup) e guardar a evidência.
3. Ler produção (somente leitura): publicações `scheduled` em campanhas `completed` (resíduo do defeito B1, como D9 na homologação).
4. Aplicar 19 → 34 em ordem, uma por transação, parando no primeiro erro (rollback: `docs/rollback/` em ordem reversa).
5. Implantar `worker-tick` de `c29ea3a` (ou do commit final); conferir heartbeat e `tick done` sem erro por 5 min.
6. Configurar Vercel/Auth (seção 11.6) e promover o deploy do app.
7. Fumaça: login, cadastro com e-mail real, Composer com conta de teste, checkout em modo teste.
8. Critérios de rollback: seção 7.

### 11.6 O que depende só do responsável (onde configurar, sem enviar nada pelo chat)
| # | Ação | Onde |
|---|---|---|
| 1 | Decidir se Preview do projeto `reelsflow` pode continuar ligado ao banco de produção (recomendo trocar para o Supabase da homologação) | Vercel → reelsflow → Settings → Environment Variables (Preview) |
| 2 | `SUPABASE_SERVICE_ROLE_KEY` e `AUTH_RATE_SECRET` (≥ 32 caracteres aleatórios) no ambiente que terá cobrança | Vercel → Environment Variables (Sensitive) |
| 3 | Stripe em modo teste: `STRIPE_SECRET_KEY` (`sk_test_…`), webhook apontando para `/api/billing/webhook` do ambiente de teste e `STRIPE_WEBHOOK_SECRET`; preços de teste cadastrados em `billing_prices` | Stripe Dashboard (Test mode) → Developers; Vercel |
| 4 | SMTP próprio + Site URL + Redirect URLs (produção e homologação) | Supabase → Authentication → Emails/SMTP e URL Configuration |
| 5 | Zernio: `ZERNIO_API_KEY` de teste + deploy de `zernio-connect` + `ZERNIO_SELF_CONNECT=true` | Supabase → Edge Functions → Secrets; Vercel |
| 6 | Destino dos alertas por e-mail (`RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL`) | Supabase → Edge Functions → Secrets |
| 7 | Executar o backup de produção e enviar só o arquivo de evidência | máquina do responsável ou workflow `reelsflow-backup` |
| 8 | Autorizar a janela de migrations 19–35 + worker | — |

### 11.7 Regressão final (12/12, branch em `9fd0652`)
| Verificação | Resultado |
|---|---|
| `tsc` web/worker, `pnpm lint` | ok |
| domínio / conectores | 153/153 · 79/79 |
| banco (RLS + migrations 1–34) / worker (pg) | 241/241 · 153 ok + 5 pulados |
| corrida B1/D1 com postgres.js | 11/11 |
| CI `verify` | sucesso em `c29ea3a` |
| E2E homologação `f9c` | **24/25** (única falha: D7, cookie sem `Secure`) |
| Varredura de segredos no diff inteiro do PR (main…HEAD) | só `postgres:postgres` do Supabase local de testes |
| Faturamento sem Stripe (homologação) | tela de plano abre com limites reais, 0 erros JS; checkout 403; webhook 503 "Cobrança não configurada"; reconciliação sem token 401 |

Notas da rodada: a 1ª execução (`f9a`) falhou no cenário "incompatível" porque a Biblioteca ganhou 2 vídeos do
Studio no topo e o script escolheu vídeo em vez de imagem; o app agiu certo (agendou um conteúdo compatível). A campanha
criada por engano (perfil simulado + YouTube fictício, 16/12) foi arquivada e seus jobs cancelados. A 2ª (`f9b`) só
esperava 6 s pelo aviso; o aviso aparece (≈ 8–10 s na primeira chamada do servidor). Script corrigido; `f9c` verde.
Observação de UX (P2, comportamento anterior ao redesign): a incompatibilidade imagem × YouTube só é avisada depois de
"Agendar"; a prévia mostra a imagem como "YouTube · Shorts" antes disso.

### 11.8 Decisão da Fase 9
**NO-GO para lançamento comercial com as configurações atuais.** O código está pronto para homologação final
(sem P0/P1 abertos, rollback e backup comprovados localmente, worker corrigido verificado), mas faltam evidências
que só existem com ação do responsável: cobrança nunca rodou contra a Stripe (sandbox) — e hoje a produção não tem
nem as variáveis para isso —, Zernio nunca rodou contra a API, SMTP/Site URL sem contraprova, backup de produção não
executado e migrations 19–34 não aplicadas. Passa a GO quando os itens 1–8 da seção 11.6 estiverem feitos e a fumaça
da seção 11.5 (passo 7) estiver verde.

## 12. Fase 9.1 — correção dos bloqueios de lançamento (12/12, somente homologação)

### 12.1 Preview da Vercel ligado ao banco de produção (auditoria; correção AGUARDA autorização)
- Projeto `reelsflow`: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` e `NEXT_PUBLIC_SITE_URL` são
  UMA entrada cada, com alvos production + preview + development → todo Preview usa o Supabase de produção.
- Só Preview: `STRIPE_SECRET_KEY` (sensível; tipo da chave não verificável por aqui), `STRIPE_WEBHOOK_SECRET`,
  `STRIPE_PRICE_*` e `STRIPE_PORTAL_CONFIGURATION` (21/11). A cobrança está inerte sem `SUPABASE_SERVICE_ROLE_KEY`.
- Sem Git ligado ao projeto: Previews só nascem por CLI. Existem Previews antigos (21/11, 25/11, 04/12) apontando para
  produção; todos atrás do SSO da Vercel (302 sem login) → risco interno (membros do time), não público.
- Correção proposta (não executada): separar as 3 entradas (produção/desenvolvimento mantêm o valor; Preview passa a
  apontar para a homologação `oejdfucnvrsusdbjkfmm` e `https://criaflow-demo.vercel.app`); conferir no Stripe se a chave
  de Preview é `sk_test_`/`rk_test_` e, se não for, removê-la; opcional e irreversível: apagar os Previews antigos.

### 12.2 Cookie de sessão sem `Secure` (D7) — corrigido
- `apps/web/lib/supabase/cookie-options.ts` + `cookieOptions` nos 3 clientes (`proxy.ts`, `server.ts`, `client.ts`).
- Homologação (deploy `dpl_9ZjsBGZvnrkGH7ju8nPUEkAZfsqh`): E2E `f91a` 25/25, `f91b` 25/25; navegação `f0nav` 61/61;
  alcance `f0reach` 18/18; 0 erro de JS. Antes de `f91b`, as 3 contas Zernio fictícias da demo foram pausadas de novo
  (tinham sido reativadas em 12/12 04:38 UTC por ação na interface; pausa/retomada não é auditada — ver 12.3).

### 12.3 Revisão independente do PR #35 (auth, RLS, permissões, worker, cobrança, migrations)
Sem achado bloqueante em autenticação/RLS: `zernio-connect` valida usuário pelo próprio Auth, papel admin/owner (de novo
dentro da transação), sessão e reserva de uso único; `authenticated` não tem INSERT/UPDATE em `publication_jobs` nem em
`campaigns.status` (só via RPCs com `has_role`); ações de contas agora conferem o workspace. Achados:

| # | Gravidade | Achado | Ação |
|---|---|---|---|
| R1 | importante (custo/operação) | Cada tentativa de conexão Zernio cria um perfil novo na Zernio, nunca apagado | confirmar se o plano Zernio limita/cobra perfis; se sim, apagar/reaproveitar perfil vazio |
| R2 | pré-existente | Editor pode retentar publicação `needs_review` (resultado incerto); a 31 agora reabre a campanha | checkpoint é mantido (mitiga), falta teste de que não duplica post |
| R3 | pré-existente | Sessão em cookie legível por JS (exigência do `@supabase/ssr`) e nenhuma Content-Security-Policy | adicionar CSP |
| R4 | pré-existente | Pausar/retomar conta não gera auditoria | auditar `account.paused/resumed` |
| R5 | menor | Sincronização de métricas inclui contas pausadas | filtrar `status = 'active'` ou documentar |
| R6 | menor | Migration 28 reescreve `media_assets` com lock exclusivo | janela de baixo tráfego + `lock_timeout` |
| R7 | menor | `Secure` depende só de `NEXT_PUBLIC_SITE_URL` | validar SITE_URL https em produção |

### 12.4 Documentação de migrations
Fonte única: `docs/HISTORICO_MIGRATIONS.md` (seção "Atualização 12/12/2026"). Produção: 13 migrations (1–11, 15, 17).
Pendentes: **19–34 = 16** (12, 13, 14, 16 e 18 só existem em branches antigas). Seções 5 e 8 e corpo do PR alinhados.
Homologação: exatamente 1–11, 15, 17, 19–34 (leitura do histórico em 12/12).

### 12.5 Configuração guiada
`docs/release/CHECKLIST_CONFIG_HOMOLOGACAO.md`: URLs do Auth, SMTP, Stripe Sandbox (eventos exatos do webhook, chave
restrita, variáveis da demo), Zernio de teste (sem sandbox conhecido → só conta de teste sua) e o que NÃO cobre.

### 12.6 Backup e rollback — evidências
`docs/release/evidencias/BACKUP_ROLLBACK_2026-12-12.md`: restauração isolada COMPROVADA (82 tabelas idênticas;
políticas 74, RLS 73, grants 53, funções 134, gatilhos 58; 3/3 arquivos; 34 s) e cadeia 19→34→19→34 OK (856 = 856
objetos; única diferença esperada `meta_data_deletion`). Tudo em bancos locais descartáveis com dados fictícios.
**Não prova o backup da produção** — passos para você no próprio arquivo.

### 12.7 Regressão (branch em `436baea` + documentação)
| Verificação | Resultado |
|---|---|
| `tsc` web | OK |
| `pnpm lint` | OK |
| domínio / conectores | 153/153 · 79/79 |
| CI `verify` em `436baea` | sucesso |
| E2E homologação `f91b` | **25/25** |
| Navegação `f0nav` / alcance `f0reach` | 61/61 · 18/18 |
| Banco (241) e worker (153 + 5 pulados) | sem mudança de código desde a Fase 9 (não reexecutados) |

### 12.8 Decisão da Fase 9.1
**NO-GO comercial mantido**, agora por dependências de configuração e de autorização, não de código:
correção do Preview (12.1), Stripe Sandbox/SMTP/Auth/Zernio (12.5), confirmação do backup de produção (12.6) e
decisão sobre R1. Próximo marco: homologação comercial ponta a ponta na demo com Stripe de teste.

## 13. Sprint final (12/12) — bloqueios técnicos fechados

| Frente | Feito | Evidência |
|---|---|---|
| A — Vercel/Supabase | Preview do `reelsflow` isolado: 3 variáveis `NEXT_PUBLIC_*` divididas (produção/dev com os mesmos valores — hash conferido; Preview → homologação). Produção respondeu 200 após a mudança | API da Vercel (alvos por entrada) |
| B — Stripe | Sem credencial de teste em ambiente autorizado (a do Preview de produção não pode ser copiada). Cobrança ponta a ponta LOCAL com Stripe simulada e webhooks assinados: 21/22 → falha era o teste (título); corrigido | `scratchpad/billing92/flow.log` |
| C — Zernio/publicação | R1: tentativa cancelada/com erro apaga só o perfil vazio que criou (Zernio: perfis são gratuitos e ilimitados nos planos atuais, então o risco era baixo). R2: migration 35 bloqueia retentativa de `needs_review` com checkpoint externo. R4: auditoria de pausa/retomada. R5: métricas ignoram contas pausadas | Deno 2/2; banco 243/243 |
| C — segurança | R3: Content-Security-Policy (connect-src só site + Supabase do ambiente); zod sem JIT → **0 violações** em 10 telas | `cspcheck` na homologação |
| D — testes/release | `scripts/release/apply-pending.sh` (uma transação por migration, histórico, trava de projeto, idempotente) testado local; `docs/release/PRODUCTION_CHECKLIST.md`; `docs/release/ACOES_DO_RESPONSAVEL.md` | aplicação 17/17 e reexecução = 0 |

Homologação (`ba7a968`→`f29875a`): migration 35 aplicada; `worker-tick` v8 (heartbeat ok); app com CSP.
Regressão: web/worker `tsc`, lint, domínio 153, conectores 79, banco 243, worker 153 (+5 pulados), retry-reopen 11,
cadeia 19→35→19→35 idêntica, E2E 25/25, navegação 61/61, alcance 18/18, exportação do Studio no navegador ok.
**Produção:** só a separação de variáveis de Preview (autorizada). Pendentes em produção: **19–35 = 17**.

