# Auditoria — Zellon AI SaaS multi-tenant autônomo (28/12/2026)

Requisito permanente: a Zellon AI opera sem o fundador nas tarefas de clientes. Auditoria do que já existe
(sem reconstruir), com evidência por item. Ambiente: homologação `oejdfucnvrsusdbjkfmm`; testes locais em PG16.

Legenda: ✅ implementado e testado · 🟡 implementado, validação real pendente · ❌ lacuna

## 1. Independência dos clientes
| Requisito | Estado | Evidência |
|---|---|---|
| Cadastro e autenticação próprios | ✅ | `rls.test.ts`: e-mail confirmado obrigatório, workspace + owner + assinatura criados pelo banco; limite de tentativas (`auth-rate.test.ts`) |
| Contratação autônoma | 🟡 | Asaas Sandbox: checkout, webhook, ativação/abandono validados; renovação real pendente (verificação agendada 29/12) |
| Conexão das próprias redes | ✅/🟡 | `zernio-connect` validado com Zernio real (rodada 25): perfil isolado por tentativa, conta alheia recusada; OAuth humano pendente |
| Nenhuma conta pessoal do fundador como dependência de cliente | ✅ no código | nenhuma conta de cliente depende de rede do fundador; @pipocoumemes é só alvo de teste, **não vinculado** |
| Credenciais da operação no backend | ✅/❌ | chaves só em segredos de servidor (Edge/Vercel), nunca no navegador. **Lacuna de titularidade**: Supabase, Vercel (Hobby = conta pessoal), Zernio, Asaas e Groq precisam estar em contas da empresa (CNPJ) antes do lançamento — ação do responsável |
| Cadastro sem convite | 🟡 | homologação em `invite_only=true` (beta fechado, proposital); produção nasce `false` (`markets-beta.test.ts`). Item obrigatório do checklist |

## 2. Isolamento por workspace
Prova ao vivo na homologação (usuário sintético autenticado contra dados de outro workspace, API pública):

| Tentativa | Resultado |
|---|---|
| Baixar / assinar URL de arquivo alheio | 404 (objeto invisível) |
| Listar pasta alheia | `[]` |
| Enviar arquivo na pasta alheia | 403 RLS |
| Bucket público / anônimo | inexistente |
| Ler media_assets, publication_jobs, social_accounts, subscriptions, campaigns, notifications, studio_projects, split_projects, publication_attempts, workspace_members | `[]` |
| usage_ledger, media_jobs | 403 (sem privilégio) |
| Alterar mídia alheia | 0 linhas |
| RPC de capacidade alheia | 403 |
| Controle positivo (próprio workspace) | dados retornados |

Cobertura automatizada: `rls.test.ts` (32, incl. "todas as tabelas de public têm RLS"), `storage-r2.test.ts` (9, R2 por
workspace), `egress.test.ts`, `zernio.test.ts` (conta não pode estar ativa em dois workspaces), worker
(`job_publicado_em_conta_ou_perfil_errado = 0` em 10.000 clientes), webhooks Asaas por token + conferência na API.
Escala: 100/1.000/10.000 clientes sintéticos, vazamento 0 (`ESCALA_10K.md`).

## 3. Planos e limites
| Limite | Estado | Evidência |
|---|---|---|
| Contas por rede | ✅ | `teams.test.ts` (1 por rede no plano; reconectar a mesma é permitido) |
| Armazenamento | ✅ | `teams`/`infra-storage` (bloqueio no registro do upload, teto por workspace) |
| Minutos de vídeo / créditos de IA | ✅ | `plan-quotas.test.ts` (reserva atômica; `enforce_plan_quotas=true` na homologação) |
| Concorrência | ✅ | `monthly-caps`: 30 pedidos simultâneos com teto para 10 → exatamente 10 |
| Egress mensal | ✅ | `egress.test.ts` |
| Assentos | ✅ | `teams.test.ts` (convites pendentes contam) |
| Quantidade de publicações | ➖ | o plano oficial **não** define teto de publicações; valem os limites das plataformas (ex.: Instagram 100/dia, 25/h por conta) e o espaçamento por conta. Não alterado para preservar a oferta |

## 4. Automação de redes sociais
✅ conexão/reconexão (reserva única, perfil isolado), ✅ renovação de token Meta (`tokens.ts`) e aviso de expiração,
✅ agendamento por data/hora/fuso, ✅ publicação no servidor (pg_cron + worker), ✅ fila durável com lease, ✅ retentativas
sem gastar tentativa em 429/processamento, ✅ deduplicação (checkpoint + Idempotency-Key + externalId; 0 duplicados),
✅ reconciliação de incertos, ✅ notificações (`publication.published/failed/late/needs_review`, `account.disconnected`,
`account.token_expiring`), ✅ limite do fornecedor (rodada 25), ✅ isolamento de falhas (1 em andamento por conta, pausa por
conta/workspace). 🟡 publicação real ainda não executada (aguarda aprovação).

## 5. Operação autônoma
✅ onboarding, assinatura (webhook), liberação/bloqueio por plano, cotas, crons (worker/min, watchdog/5 min, ops-health/15 min,
limpezas diárias), alertas operacionais (`app.raise_ops_alert`, fechados ao navegador).
❌ **Painel administrativo de supervisão não existe no app** — hoje a supervisão é pelo painel do Supabase + `ops_alerts`.
Proposta (requer aprovação de escopo, pois lê dados de todos os clientes): página somente leitura, restrita a papel de
plataforma verificado no banco, com alertas, fila, falhas por fornecedor, consumo agregado e MRR, sem acesso a conteúdo de cliente.
❌ E-mails transacionais (Resend) dependem do domínio próprio (adiado): hoje só notificações dentro do app.

## 6. Testes obrigatórios — onde estão
| Cenário | Evidência |
|---|---|
| Onboarding sem admin | `rls.test.ts`, `markets-beta.test.ts` |
| Acesso a arquivos alheios | §2 (ao vivo) + `storage-r2`, `media` |
| Publicações simultâneas em contas distintas | 10.000 de uma vez, 0 duplicados (`ESCALA_40K_PUBLICACOES.md`) |
| Limites e concorrência | `monthly-caps`, `plan-quotas`, `storage-rate` |
| Expiração/revogação de credenciais | `zernio-publishing` (needs_reauth → reativa), `tokens.ts` (Meta), rodada 25 (contas fictícias → needs_reauth com Zernio real) |
| Falhas Zernio / Supabase / R2 | 429/500/perdas injetadas; `reliability.test.ts`; `s3.test.ts`/`storage-migrate` |
| Recuperação do worker | kill -9 no meio: 2.000/2.000, 0 duplicados |
| Consumo por cliente | `egress`, `infra-storage`, `ESCALA_10K` (278 MB de banco para 10k clientes) |
| Capacidade e custo em escala | `ESCALA_40K_PUBLICACOES.md`, `CUSTOS_2027.md` |

Resultados sintéticos ≠ capacidade das APIs externas: a Zernio real foi exercida só em leitura e na criação/remoção de perfil.
