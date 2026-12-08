# Zellon AI V4.0 — status de homologação

Data: 08/12/2026 · Branch `claude/zellon-v4` (a partir da V3.0 `a2402f1`) · sem PR, sem merge · Homologação: https://criaflow-demo.vercel.app (Supabase `criaflow-demo`, só dados fictícios). Produção não tocada.

**Veredito: homologação GO com ressalvas · produção NO-GO.** Uma falha pré-existente na retentativa (B1) impede marcar "recuperação após falha" como aprovada.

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
| CI (`verify`) | verde em `05bf59b` e `a1a2f18` |
| Banco local (`test-db.sh`) | 223 + 142 aprovados (5 ignorados), incluindo 9 novos da migration 30 |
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
| Recuperação ("Tentar novamente" após corrigir o perfil) | **FALHOU — B1** |

### Integridade após a migration 30

Backup `backup_pre_v4` (campanhas, alvos, mídias, publicações; sem acesso de `authenticated`). Comparação: 4/4 campanhas, 26/26 publicações (status, horário, conta, mídia), 2/2 alvos e 2/2 mídias idênticos. Histórico: 25 migrations. 0 tabelas públicas sem RLS. `authenticated` sem EXECUTE nas funções-gatilho e sem UPDATE em `approved_by`.

## Bloqueio

**B1 (P1, pré-existente desde antes da V3, código não alterado na V4).** Quando todas as publicações de uma campanha chegam a estado final, o worker a marca `completed` (`apps/worker/src/publishing/automations.ts:169`). "Tentar novamente" (`retryJobsAction`) reagenda a publicação, mas o worker só promove publicações de campanhas `active` (`apps/worker/src/publishing/scheduler.ts:15,30`). A publicação fica "Agendada" para sempre, sem aviso. Afeta a Publicação Rápida de um perfil e o multiperfil. Evidência: publicação `3ca68ab8…` reagendada para 03:53:39 UTC, ainda `scheduled` às 03:56 com a campanha `completed`. Nenhuma duplicata. Correção proposta (não aplicada, aguarda autorização): ao reagendar uma publicação de campanha `completed`, reabrir a campanha (`active`) na mesma transação do `reschedule_job`, com teste de banco e E2E.

## Pendências

- P1 não iniciado: prévia do feed do Instagram, planejamento em lote, filtros por rede e formato (já existem filtros por campanha, conta e situação; drag-drop já existia).
- Política de aprovação: só conteúdo salvo como "planejado" exige aprovação; um editor ainda pode agendar direto. Exigir aprovação para todo editor é decisão de produto (P2 "aprovação colaborativa").
- Herdadas da V3: cadastro com e-mail real (obrigatório antes de liberação comercial), SMTP/Site URL da demo, chaves de teste Zernio/Stripe, backup de produção.
- Dados de teste deixados na demo: perfil simulado "Perfil de teste (falha)" (hoje em modo sucesso), itens planejados/agendados de 08–09/12 e a publicação presa de B1.
