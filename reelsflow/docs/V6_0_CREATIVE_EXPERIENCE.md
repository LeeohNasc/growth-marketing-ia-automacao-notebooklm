# V6.0 — Creative Experience (homologação)

Escopo: personalização opcional por objetivo de uso, sobre as telas existentes; correções prioritárias herdadas da V5.1.
Sem migration, sem mudança de planos/preços/cotas/permissões, sem APIs pagas, sem publicação real.

## 1. Correções prioritárias

| Item | Entrega |
|---|---|
| IA do Auto Clips | Caixa **desmarcada por padrão** (antes vinha marcada). Mostra antes da execução: "1 uso da cota por análise (1 por parte em vídeos longos)", saldo do dia do usuário e uso mensal do workspace (`/api/ai/usage`, só leitura). Bloqueada quando a IA está desligada, o papel não permite ou a cota do dia acabou. Saldo recarregado após a análise. `useAiUsage("")` não faz requisição. |
| Testes E2E ignorados 6 → 17 | Auditoria: os 6 antigos são `studio-long.spec.ts` (só com `STUDIO_LONG=1`); os 11 novos são `export-queue-perf.spec.ts` (só com `EXPORT_PERF=1`), executados à parte na V5.1 (11/11). Nenhum teste desligado por falha. |
| Fila de exportação | Chave local `zellon:export-queue:v2:<userId>:<workspaceId>` (`exportQueueStorageKey`). A chave antiga por workspace é **apagada sem ser carregada** (não dá para saber de qual usuário era). |
| Exportação mobile | Continua experimental (confirmação obrigatória `export-mobile-ok`); sem validação em aparelho físico. |

## 2–5. Objetivos, Início personalizado e jornada

- Domínio: `packages/domain/src/experience/goals.ts` — 8 objetivos, catálogo de 18 atalhos que apontam para **rotas existentes** com a mesma permissão da tela (`can(role, needs)`), ordem por objetivo, junção alternada sem repetição (máx. 6), atalhos padrão idênticos aos anteriores para quem não escolheu.
  - Equipe só aparece com plano de mais de 1 assento **e** papel admin; "Trocar de workspace" só com 2+ workspaces; leitor só vê telas de leitura.
- Armazenamento: `user_metadata.zellon_goals` (lista) e `zellon_goals_answered` (bool) via `supabase.auth.updateUser` numa server action (`lib/experience/goals-actions.ts`), com validação (`normalizeGoals`). Por usuário, vale em todos os workspaces. **Não é usado em nenhuma regra de acesso** (conferido: só lido no Início, em Minha conta e na própria action).
- Início (`overview`):
  - cartão opcional "Como você vai usar a Zellon?" até a pessoa salvar ou clicar em "Agora não";
  - "Atalhos para você" com dica de uso por atalho e botão "Personalizar" (diálogo);
  - faixa **Importar → Criar → Editar → Revisar → Exportar → Agendar → Analisar** ligada às telas existentes, com ✓ só onde há sinal real no banco (mídia, projeto, render, agendamento).
- Minha conta: seção "Objetivos de uso" (`/account#objetivos`) para alterar depois.

| Perfil | Atalhos (homologação, plano Starter, dono, 2 workspaces) |
|---|---|
| Clipador | Cortes automáticos · Editar no Studio · Exportação em lote · Biblioteca |
| Canal dark | Produção em massa · Identidade visual · Exportação em lote · Planejar em lote · Calendário |
| Social media | Calendário · Campanhas · Publicação rápida · Publicações · Resultados |
| Agência | Trocar de workspace · Novo workspace · Identidade visual · Planejar em lote · Calendário (Equipe oculta: Starter = 1 assento) |
| Podcaster | Importar vídeos · Biblioteca · Cortes de episódios · Legendas |
| Influenciador | Criação rápida · Editar no Studio · Agendamentos |
| YouTuber | Shorts a partir de vídeos · Importar vídeos · Editar no Studio · Exportação em lote |
| Infoprodutor | Reaproveitar aulas · Identidade visual · Campanhas · Exportação em lote |

## Validação

- Domínio 534/534 (+9 objetivos, +1 chave da fila). Web: tsc, eslint, build (deploy Vercel) OK.
- E2E completo 129 passed / 17 skipped / 0 failed (+3 `v6.spec.ts`: IA desmarcada e sem chamada sem escolha; cota esgotada bloqueia; fila de outro usuário invisível e chave antiga descartada).
- Banco: RLS 459/459; rotas 64 + 7 skipped; worker 177 + 10 skipped.
- Homologação (deploy `dpl_DYYHTU6mYV2KY46dLuKUBUa2ovme`): 8 perfis salvos pela UI, atalhos abertos com HTTP 200, "Agora não", 3 objetivos combinados, Minha conta, Auto Clips com a caixa desmarcada e saldo visível, 390 px sem rolagem horizontal, todos os alvos ≥ 44 px, 0 erros de página, 0 chamadas pagas. `ai_requests` 85 → 85.
- Correção encontrada na homologação: texto `sr-only` absoluto da jornada escapava do contêiner com rolagem (+100 px no celular) → link `relative`.
- Usuário sintético restaurado (metadados só `display_name`). Workspace sintético da V5.1 preservado.

## Limitações

- Objetivos são por usuário (não por workspace). Agência com clientes distintos vê os mesmos atalhos em todos.
- "Editar", "Revisar" e "Analisar" na jornada não têm marca de concluído: não há sinal confiável sem inventar.
- Sem teste em aparelho físico; sem leitor de tela real (verificados rótulos, `aria-pressed`, foco visível e alvos).
- Saldo de IA mostrado é o do dia do usuário e do mês do workspace; o custo exato por parte depende da duração do vídeo.

## Rollback

Promover `dpl_4WpPB5yX57BULKkiE3uqWsbTs8J4` (V5.1). Sem migration. Metadados `zellon_goals*` são ignorados pela versão anterior; para limpar: `raw_user_meta_data - 'zellon_goals' - 'zellon_goals_answered'`. Fila: a V5.1 lê a chave antiga (já apagada) — filas interrompidas da V6 não reaparecem após rollback.
