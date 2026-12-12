# Zellon AI — Operação de conclusão (11 a 14/12/2026)

Documento de acompanhamento da branch `claude/zellon-redesign` (base `bbadbaf`, Fase 0 aprovada).
Homologação: https://criaflow-demo.vercel.app (Supabase `criaflow-demo`, dados fictícios, contas simuladas).
Produção **não foi alterada**: nenhum deploy, nenhuma migration, nenhuma cobrança, nenhuma publicação real.

> Status geral em 12/12 13:35 UTC: **Fases 1–8 integradas e na homologação; auditoria funcional em andamento.
> Decisão de lançamento: NO-GO até fechar os bloqueios da seção 6** (nenhum deles é de código do redesign).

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
| D7 | P3 | Cookie de sessão sem `Secure` | padrão do `@supabase/ssr` | não alterado (auth perto do lançamento); HSTS com preload ativo mitiga | cabeçalhos verificados |
| D8 | P2 | Ícone do Instagram em branco no calendário; grade do Composer sobreposta; abas duplicadas; cabeçalho quebrando em 1366 | id de SVG duplicado; `aspect-ratio` em grid com altura máxima | `useId`; `auto-rows-max` | capturas r4 |
| D9 | P2 (dado) | 1 publicação da homologação presa em "Agendada" desde 08/12 numa campanha concluída | defeito B1 antes da migration 31 chegar à homologação | nenhuma (resíduo de teste) | auditoria: retentativa 03:50 sem `campaign_reopened` |

Pendentes conhecidos (não bloqueiam): textos de erro citam "Instagram" para toda rede (`lib/labels.ts`, P2); token `border-sidebar-border` sem mapeamento (P3); `test-homolog/quick-publish.cjs` desatualizado após a migration 33 (P3).

## 5. Migrations

Produção (`reelsflow-dev`, leitura) tem **1–17**. Pendentes para produção: **18–34 (17 migrations)**, incluindo billing, Studio, Split, reservas OAuth do Zernio e 30–34. Homologação tem 1–34.
Observação: na homologação a 34 ficou registrada como `20261212003932` (versão gerada pelo aplicador); o conteúdo é o do arquivo `20261212000034`.
Rollback por migration: `docs/rollback/*_down.sql` (34: só remove a função; o worker volta sozinho ao caminho anterior).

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
| Migrations | 18–34 pendentes em produção (17) | janela de implantação autorizada, após backup |
| Backup/restore | procedimento comprovado localmente (banco + 109 arquivos) | **backup de produção não executado** (exige senha do banco e service_role, só na máquina do dono) |
| Monitoramento/logs | heartbeat do worker, vigia a cada 5 min, alertas operacionais no banco | e-mail de alerta está desligado; definir destino |
| Segredos | nenhum segredo no repositório nem nos artefatos | — |

## 7. Plano de rollback
1. **App (Vercel):** promover de volta o deployment de produção anterior (telas não dependem das migrations novas para abrir).
2. **Worker (`worker-tick`):** reimplantar a versão anterior; a migration 34 é inócua sem ele e pode ser removida com `docs/rollback/20261212000034_down.sql`.
3. **Banco:** cada migration 18–34 tem `docs/rollback/<versão>_down.sql`; se houver perda de dado, restaurar o backup feito imediatamente antes (por isso o backup comprovado é pré-requisito).
4. Critério para acionar: login quebrado, publicação duplicada/indevida, erro de cobrança ou alerta crítico do worker por mais de 10 min.

## 8. Checklist de lançamento
- [x] Fases 1–8 integradas e na homologação
- [x] Testes automatizados verdes; CI `verify` verde em `3ac749f`
- [x] E2E de sessão, papéis, Composer, lote, calendário, feed, Studio, worker, falha e retentativa
- [x] Corrida retentativa × conclusão corrigida e testada (migration 34)
- [x] PR em rascunho (#35), sem merge
- [ ] Backup de produção + restauração verificada (dono)
- [ ] SMTP + Site URL/Redirect URLs de produção; cadastro e recuperação com e-mail real (dono)
- [ ] Stripe sandbox real: checkout, webhook, upgrade/downgrade, cancelamento, expiração (dono fornece conta de teste)
- [ ] Zernio com chave de teste: conectar, reconectar, publicar em conta de teste (dono)
- [ ] Consulta de leitura em produção por publicações presas do defeito B1 (autorização)
- [ ] Janela de implantação das migrations 18–34 + deploy do `worker-tick` (autorização)
- [ ] Autorização final do responsável

## 9. Decisão
**NO-GO para lançamento comercial hoje.** Nenhum P0 de código aberto; o produto está pronto para homologação final.
Faltam itens que dependem de ação externa: backup de produção comprovado, SMTP/Auth, Stripe e Zernio reais e a
janela de migrations. Com eles concluídos e verdes, a recomendação passa a GO.

## 10. CI e PR
- CI `verify`: **sucesso** em `3ac749f`.
- PR em rascunho: https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/pull/35 (não fazer merge).
