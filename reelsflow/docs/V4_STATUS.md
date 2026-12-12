# Zellon AI V4.0 — status de homologação

Data: 08/12/2026 · Branch `claude/zellon-v4` (a partir da V3.0 `a2402f1`) · sem PR, sem merge · Homologação: https://criaflow-demo.vercel.app (Supabase `criaflow-demo`, só dados fictícios). Produção não tocada.

**Veredito: homologação GO · produção NO-GO.** O defeito de retentativa B1 (pré-existente) foi corrigido pela migration 31 e validado com worker real na demo.

## Entregue (P0)

| Item | Como |
|---|---|
| Planejamento separado da publicação: planejado → aprovado → agendado | `campaigns.editorial_status` (migration 30). Planejado = campanha em rascunho; o worker nunca enfileira rascunho |
| Bloqueio de publicação não aprovada | gatilhos no banco: campanha planejada não ativa; publicação de campanha planejada só fica em rascunho ou cancelada; aprovar exige admin; `approved_by/at` gravados pelo banco |
| Criar conteúdo clicando na data | "+" em cada dia do calendário e botão "Criar conteúdo neste dia" → Composer com a data preenchida (`?date=`) |
| Vários perfis no Composer | caixas de seleção; um alvo por perfil; deduplicação pelo conjunto de perfis |
| Fuso por publicação | seletor no Composer (padrão = fuso do workspace), gravado na campanha e na publicação |
| Ações no calendário | selo Planejado/Aprovado + Aprovar / Agendar / Cancelar |

Escopo sem alteração: drag-drop, fila, worker, Zernio, idempotência existentes reaproveitados. Agendamento direto ("Agendar") segue como antes e conta como aprovado.

## Testes

| Tipo | Resultado |
|---|---|
| CI (`verify`) | verde em `05bf59b`, `a1a2f18`, `90fe603` e `6ad551a` (`d7051be` falhou no typecheck do teste novo; corrigido em `6ad551a`) |
| Banco local (`test-db.sh`) | 223 + 149 aprovados (5 ignorados): 9 novos da migration 30 e 7 novos da 31 (`apps/worker/test/retry-reopen.test.ts`, worker e fila reais) |
| Contraprova B1 | sem a migration 31, 4 dos 7 testes novos falham (os outros 3 são guardas de regressão) |
| Domínio / conectores | 144 / 79 aprovados; typecheck e lint limpos |

### E2E na homologação (navegador real + worker real, contas simuladas)

| Cenário | Resultado |
|---|---|
| Clique na data do calendário | abre o Composer em `?date=2026-12-09` com a data preenchida |
| Planejado em Nova York 22:42 | gravado 03:42 UTC (`draft`/`planned`); exibido 00:42 no calendário (fuso do workspace) |
| Planejado em Lisboa 14:00 | gravado 14:00 UTC |
| Bloqueio: 2 planejados com horário vencido (03:42 e 03:43 UTC) | continuam `draft`, 0 tentativas, 0 publicações externas, 12+ min após o horário |
| Planejado em 2 perfis → Aprovar → Agendar | aprovação registrada; 2 publicações `scheduled` |
| Perfil "Perfil de teste" | `published` 03:45:02, 1 tentativa, 1 publicação externa |
| Perfil "Perfil de teste (falha)" (forçado a falhar) | `failed_permanent`, 1 tentativa, 0 publicações externas; o outro perfil não foi afetado |
| Cancelar planejado | campanha `archived`, publicação `cancelled` |
| Agendar 2× o mesmo item | 2ª vez: "já estava agendada — nada foi duplicado"; 1 campanha, 1 publicação |
| Mesmo item com um perfil a mais | recusado: "Parte desses perfis já tem este vídeo agendado…" |
| Planejar 2× o mesmo item | retomado; 1 campanha, 1 publicação |
| Recuperação (1ª rodada, antes da correção) | falhou — B1 |
| Recuperação após a migration 31 (item 04:27 UTC, 2 perfis) | perfil OK `published` 04:27:01; perfil "falha" `failed_permanent`; campanha `completed` 04:28. Perfil corrigido + "Tentar novamente" (clique duplo) → 1 só reagendamento, campanha `active` (auditoria `campaign_reopened: true`), 2 publicações no total; `published` 04:37:02 na 1ª tentativa; campanha `completed` de novo 04:38 (resumo `published: 2`); 1 post remoto por perfil, o primeiro não reenviado |

### Integridade após a migration 30

Backup `backup_pre_v4` (campanhas, alvos, mídias, publicações; sem acesso de `authenticated`). Comparação: 4/4 campanhas, 26/26 publicações (status, horário, conta, mídia), 2/2 alvos e 2/2 mídias idênticos. Histórico: 25 migrations. 0 tabelas públicas sem RLS. `authenticated` sem EXECUTE nas funções-gatilho e sem UPDATE em `approved_by`.

## B1 — corrigido (migration 31)

**Defeito (pré-existente):** o worker conclui a campanha quando todas as publicações terminam (`apps/worker/src/publishing/automations.ts:169`); "Tentar novamente" reagendava a publicação, mas o worker só promove campanhas `active` (`scheduler.ts:15,30`): a retentativa ficava "Agendada" para sempre.

**Correção:** `reschedule_job` (mesma assinatura e permissões) reativa, na mesma transação, a campanha `completed` de uma publicação que volta para a fila; o worker a conclui de novo quando tudo termina. Campanha arquivada é recusada (fecha também uma brecha antiga: dava para reagendar publicação falha de campanha arquivada). Rascunho/planejado continua rascunho. Trava campanha antes da publicação, na mesma ordem de `set_campaign_status`. Nada é inserido, então não há duplicata. Worker e fila sem alteração. Rollback: `docs/rollback/20261209000031_down.sql`.

**Testes (`retry-reopen.test.ts`):** retentativa após `failed_permanent` com `completed → active → completed`; publicação concluída não reenviada; duas retentativas simultâneas (1 publicação, 1 post); publicação já publicada recusada; leitor e outro workspace recusados; campanha arquivada não reabre nem publica; planejado continua `draft` e não sai; campanha ainda ativa não muda.

**Risco residual (baixo, pré-existente):** se a retentativa for confirmada nos milissegundos entre a leitura e a gravação do `completeCampaigns` do worker, a campanha pode ser concluída com a publicação agendada; basta reagendar de novo. Não corrigido, por exigir mudança no worker.

## Controle da demo antes do teste

Backup `backup_pre_v4_b1` (campanhas, publicações, estado das contas, definição anterior da função). 15 publicações fictícias pendentes em contas Zernio (1 `queued` para 08/12 21:30 UTC, 1 `publishing` presa, 10 agendadas até 20/12) → as 3 contas fictícias Zernio foram **pausadas** (reverter: `update public.social_accounts set paused = false where provider = 'zernio'`). Publicação simulada de 09/12 13:00 cancelada. Depois do teste: 24/24 publicações Zernio sem mudança, 0 tabelas sem RLS, worker com 42/42 chamadas 202 entre 04:00 e 04:41 UTC.

## Pendências

- P1 não iniciado: prévia do feed do Instagram, planejamento em lote, filtros por rede e formato (já existem filtros por campanha, conta e situação; drag-drop já existia).
- Política de aprovação: só conteúdo salvo como "planejado" exige aprovação; um editor ainda pode agendar direto. Exigir aprovação para todo editor é decisão de produto (P2 "aprovação colaborativa").
- Herdadas da V3: cadastro com e-mail real (obrigatório antes de liberação comercial), SMTP/Site URL da demo, chaves de teste Zernio/Stripe, backup de produção.
- Dados de teste deixados na demo: perfil simulado "Perfil de teste (falha)" (em modo sucesso), 3 planejados em rascunho, contas fictícias Zernio pausadas e a publicação `3ca68ab8…` presa da 1ª rodada (anterior à correção; recuperável reagendando pelo calendário).
- Migration 31 aplicada só na homologação; histórico da demo com 26 migrations.
