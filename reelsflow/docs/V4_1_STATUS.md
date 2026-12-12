# Zellon AI V4.1 — Visual Content Planner · status de homologação

Data: 08/12/2026 · Branch `claude/zellon-v4.1` (a partir da V4.0 `ce5c9b3`) · sem PR, sem merge · Homologação: https://criaflow-demo.vercel.app (Supabase `criaflow-demo`, só dados fictícios). Produção não tocada. Nenhuma API paga, nenhuma rede real.

**Veredito: homologação GO com ressalvas · produção NO-GO.** As ressalvas (carrossel, quantidade semanal explícita, política de aprovação só na aplicação) estão em "Pendências".

## Entregue

| Requisito | Como |
|---|---|
| Upload de vários pôsteres | Uploader aceita JPEG (até 8 MB) junto com vídeos; miniatura reduzida `thumb.jpg` (640 px) gerada no navegador |
| Calendário visual | Mês/semana/dia/lista já existiam; acrescentados filtros por **rede**, **formato** e **Planejadas**, miniaturas de imagem reduzidas, tipo no título do cartão |
| Planejar em lote | `Criar publicação → Planejar em lote`: seleção múltipla com ordem, perfis, início, 7/15/30/60/90 dias, dias da semana, 1–6 horários/dia, fuso, ordem (seleção/recentes/antigos), distribuição (espalhar/um após o outro), **prévia** por dia com conflitos e itens que ficaram de fora |
| Algoritmo determinístico | `buildBatchPlan` (domínio) sobre `generateSlots`: fuso e horário de verão (horário inexistente é ajustado e sinalizado), mesmo resultado para a mesma entrada, nada no passado (folga de 10 min) |
| Salvar como planejado, sem duplicar | `create_planned_batch` (migration 32) cria a campanha **planejada** em uma transação, idempotente pela chave do pedido; horários gravados por `save_campaign_plan` |
| Prévia do feed | `Calendário → Prévia do feed`: grade 3 colunas por perfil; publicados (dados reais, com link) embaixo, futuros como **simulação** rotulada; selos Reel/Imagem; reordenar por arrastar ou setas (teclado/celular) |
| Reordenar sem mudar estado | `swap_job_times` (migration 32): troca atômica de horários entre dois itens futuros do mesmo perfil; status não muda; recusa publicados, em andamento, encerrados e itens a menos de 2 min |
| Composer integrado | "Editar no Composer" no painel da publicação → `create/quick?from=…` preenche mídia, perfil, data, hora, fuso e legenda; grava a nova versão e **só depois** cancela a original; aceita imagens |
| Aprovação | Mantida (migration 30). Itens de lote mostram "Aprovar lote (N)" / "Agendar lote (N)"; "Remover do lote" cancela só aquele item |
| Agendar sem deslocar horários | "Agendar" de planejado aprovado ativa direto (`set_campaign_status`), sem replanejar: os horários aprovados ficam exatamente como na prévia |
| Editor sem aprovação | Editor só planeja: Composer sem botão "Agendar", calendário sem "Aprovar"; servidor recusa agendamento direto de quem não aprova |

Worker, fila, Zernio, Stripe e conectores: **sem alteração**.

## Migration e rollback

- `supabase/migrations/20261210000032_visual_planner.sql`: coluna `campaigns.client_request_id` + índice único parcial; funções `create_planned_batch` e `swap_job_times` (security definer, `search_path` vazio, papel conferido no banco, `anon` sem EXECUTE, auditoria `campaign.batch_planned` / `job.swapped`). Só acrescenta.
- Rollback: `docs/rollback/20261210000032_down.sql`.
- Demo: backup `backup_pre_v41` antes da aplicação; 35/35 publicações idênticas após aplicar; histórico com 27 migrations.

## Testes automatizados

| Conjunto | Resultado |
|---|---|
| Domínio | 153 aprovados (8 novos do lote + 1 de JPEG) |
| Conectores | 79 aprovados |
| Banco (`test-db.sh`) | 231 aprovados (8 novos: idempotência, 3 pedidos simultâneos → 1 lote, permissões/isolamento, validações, troca mantendo rascunho, trocas simultâneas encadeadas sem perder horários, recusas) |
| Worker (integração) | 149 aprovados, 5 ignorados (inclui os 7 do B1) |
| Typecheck / lint | limpos |
| CI `verify` | verde em `b86fad7` |

## E2E na homologação (navegador real + worker real, perfis simulados)

| # | Cenário | Resultado |
|---|---|---|
| 1 | Upload de 30 imagens | 30/30 `ready` em ~14 s; 30 `thumb.jpg` (média 13 KB vs 51 KB do original). Reenviar os mesmos arquivos: reconhecidos como duplicados, 0 mídias novas |
| 2 | Planejamento de 30 dias | 30 pôsteres → 30 publicações, 08/12 a 06/01, 09:00 (12:00 UTC), `draft`/`planned` |
| 3 | Sem duplicatas | 30 mídias distintas em 30 dias distintos; clique duplo em "Salvar" → 1 campanha |
| 4 | Drag-and-drop | Prévia do feed: poster-30 ↔ poster-29 trocaram de horário; ambos seguem "Planejado"; 2 registros `job.swapped` |
| 5 | Fuso | Mesmo lote em Nova York: 09:00 local; gravação em UTC conforme o fuso escolhido |
| 6 | Prévia do feed | 33 futuros (simulação) + 3 publicados reais com link |
| 7 | Edição pelo Composer | poster-15 aberto pela prévia do feed com dados preenchidos; legenda e hora alteradas; nova versão planejada criada e original cancelada ("não há duplicata") |
| 8 | Aprovação por admin | Lote multiperfil: Planejado → Aprovar → Agendar → 2× "Agendado" |
| 9 | Editor sem aprovação | Usuário editor fictício: 0 botões "Agendar" no Composer (aviso exibido), 0 botões "Aprovar" |
| 10 | Multiperfil | poster-28 em 2 perfis, 05:54 UTC |
| 11 | Cancelamento | Conteúdo planejado cancelado ("Conteúdo cancelado."); em lote, "Remover do lote" cancelou 1 item e o lote seguiu planejado (28 ativos) |
| 12 | Falha parcial | Perfil OK `published` 05:54:00, 1 post; perfil "falha" `failed_permanent`, 0 posts; campanha `completed` |
| 13 | Retentativa B1 | Perfil corrigido + "Tentar novamente" com clique duplo → 1 só reagendamento (`campaign_reopened: true`); `published` 10:39:01; campanha `completed` de novo 10:40 (`published: 2`); 1 post por perfil, o primeiro não reenviado |
| 14 | Isolamento | Editor abrindo outro workspace: 404 |
| 15 | Centenas de itens | Lote de carga (30 × 3 perfis, 90 dias) salvo em 4,9 s; mês com 207 itens carregou em 5,5 s (até `networkidle`, com miniaturas), semana 3,9 s, lista 4,8 s |
| 16 | Mobile (390 px) | Calendário, prévia do feed e lote sem rolagem horizontal |
| 17 | Requisições simultâneas | Clique duplo e repetição do pedido → "Este lote já estava salvo — nada foi duplicado"; no banco, 3 chamadas simultâneas com a mesma chave → 1 lote |
| 18 | Planejado não sai pelo worker | 2 planejados vencidos às 05:54/05:55 continuam `draft`, 0 tentativas, 0 posts, mais de 4 h depois. No banco todo: 0 planejados fora de rascunho/cancelado, 0 tentativas |

Depois dos testes: 0 tabelas públicas sem RLS; 54/54 publicações Zernio sem mudança (contas fictícias seguem pausadas); `anon` sem EXECUTE nas funções novas.

Mocks não provam publicação externa real: "publicado" aqui é o conector simulado.

## Bug encontrado e corrigido durante a homologação

- **Cancelar um item de lote cancelaria o lote inteiro** (o botão "Cancelar" atua na campanha, e um lote é uma campanha). Corrigido: em lotes, "Remover do lote" cancela só a publicação, e "Aprovar/Agendar" exibem "lote (N)". Validado na demo.

## Capturas

`docs/v4_1/`: `batch-preview`, `calendar-month`, `calendar-week-filtered`, `calendar-load`, `feed`, `feed-after-drag`, `composer-edit`, `approved`, `scheduled`, `editor-list`, `remove-item`, `b1-retry`, `mobile-cal`, `mobile-feed`, `mobile-batch`.

## Pendências e riscos

- **Carrossel não suportado** (domínio, conectores e worker não têm o formato). A prévia avisa; cada imagem sai como post separado.
- **"Quantidade por dia ou semana"**: hoje é derivada de dias da semana × horários por dia; não há um campo numérico "N por semana".
- ~~Política "editor só planeja" só na aplicação~~ → **resolvido pela migration 33** (seção abaixo).
- Editar pelo Composer um item de lote cria um conteúdo avulso (sai do lote) — documentado na tela.
- Aprovar/agendar é por lote inteiro; aprovação item a item não existe.
- Desempenho: mês com ~200 itens em 5,5 s na demo (plano gratuito); aceitável, sem virtualização.
- Resíduo do B1 (pré-existente): janela de milissegundos no `completeCampaigns` do worker.

## Dados de teste na demo

30 pôsteres; lote "V4.1 · 30 pôsteres" (planejado, 28 ativos); "V4.1 · carga 90 dias" (planejado, 90); "V4.1 · nunca aprovado" (2 vencidos em rascunho); "V4.1 · multiperfil" (concluído); usuário `editor@exemplo.test` (editor, fictício). "Perfil de teste (falha)" voltou a sucesso. Backup `backup_pre_v41`.

## Migration 33 — "editor só planeja" (regra no banco)

Arquivo `supabase/migrations/20261211000033_editor_plans_only.sql`; rollback `docs/rollback/20261211000033_down.sql`. Só acrescenta 2 funções-gatilho e 3 gatilhos; não reescreve funções nem altera linhas existentes.

**Regra (vale para o app e para chamadas diretas à API com o token do usuário):**
- campanha criada por quem não é admin nasce `planned`, mesmo que o pedido diga `approved`;
- aprovar já exigia admin (migration 30);
- agendar exige admin: ativar ou retomar campanha (`draft`/`paused` → `active`) e colocar publicação em `scheduled`/`queued`. Isso inclui `save_campaign_plan` em campanha ativa ou pausada.

**Continua permitido ao editor:** planejar, planejar em lote, reagendar horário, trocar horários, pausar, arquivar, cancelar e fazer retentativa (B1) de algo que já tinha sido agendado, inclusive reabrir campanha concluída.

**Processos internos** (worker, service_role, sem usuário) não passam pela regra.

**Mudança de comportamento para editores:** não ativam, não retomam e não recalculam campanha ativa ou pausada. A interface esconde esses botões e mostra "Seu papel planeja; um administrador aprova e agenda."

**Testes:**
- `editor-plans-only.test.ts` tem 9 casos: owner, admin, editor, leitor, outro workspace e worker;
- `scheduling` e `editorial-planning` foram ajustados;
- banco: 241/241; worker: 149 (5 pulados); domínio: 153; conectores: 79; lint e typecheck sem erros; CI `verify` verde no commit `2cc1202`;
- controle negativo: sem a migration, 5 dos 9 casos novos falham. Os outros 4 protegem fluxos legítimos.

**Homologação (`criaflow-demo`):**
- backup `backup_pre_v41_m33` (campanhas e publicações);
- migration aplicada (28 no histórico); hash das linhas idêntico antes e depois;
- rollback ensaiado dentro de transação e desfeito;
- funções sem EXECUTE para `anon`/`authenticated`; 0 tabelas públicas sem RLS.

**Validação com os usuários fictícios na demo:**
- interface do editor: sem "Ativar automação"/"Retomar"/"Recalcular" em campanha ativa; sem "Agendar"/"Aprovar" no calendário;
- interface do owner: botões presentes;
- API direta com token do editor: aprovar → 42501; publicação → `scheduled` → 42501; reagendar horário → 204, desfeito em seguida;
- em transação desfeita com o lote real "V4.1 · 30 pôsteres":
  - editor aprova → 42501;
  - owner aprova → ok;
  - editor ativa o lote aprovado → 42501 `scheduling requires admin`;
  - editor cria campanha pedindo `approved` → gravada `planned`;
  - owner ativa → `active`, com 27 publicações agendadas.
