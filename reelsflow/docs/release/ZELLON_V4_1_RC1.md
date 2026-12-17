# Zellon AI V4.1 RC1: relatório de release (14/12/2026)

Branch `claude/zellon-redesign`, PR #35 (rascunho, **sem merge**). Commit de código do RC1: `09e90c2`. CI (`verify`) verde nesse commit.
**Nada foi executado em produção** (`mxeazufhstmdvpvhfjhw`): nenhuma migration aplicada, nenhuma configuração alterada, nenhuma cobrança ativada e nenhuma publicação real.

Legenda das evidências: **L** = pilha local ou banco descartável; **H** = homologação (`oejdfucnvrsusdbjkfmm` + `criaflow-demo.vercel.app`).

## 1. Funcionalidades concluídas

| Área | Entrega | Onde |
|---|---|---|
| IA: pedidos por minuto (novo no RC1) | Trava global por modelo (`global_requests_per_minute`, padrão **8**, abaixo do RPM 10 da Groq). Conta a estimativa dos turnos em andamento (`est_requests`) e o número real dos encerrados (`requests`). Acima do limite: 503 `provider_busy` com `Retry-After` e **nenhuma chamada à Groq** | migration 40, `lib/ai/provider.ts`, `lib/ai/server.ts`, `app/api/assistant/route.ts` |
| IA: controles preservados | Tokens/min como balde (39), tokens/dia e orçamento (38), concorrência por usuário, cotas por usuário/workspace/global, confirmação de ações sensíveis (37), isolamento por workspace (RLS) | migrations 36–39, testes da §2 |
| Compatibilidade | `ai_begin`/`ai_finish` aceitam os parâmetros novos como opcionais: o app anterior continua funcionando contra o banco novo | teste de banco "chamada antiga" |
| Rollback | Downs 36–40 escritos e testados | `docs/rollback/` |
| Segurança de dependências | `cross-spawn` forçado para 7.1.2 (3 alertas: 1 crítico, 2 altos) | `pnpm-workspace.yaml` |
| Backup | Script de restauração isolada aceita Storage vazio | `scripts/backup/backup-restore-verify.sh` |
| Beta fechado | Plano para 5 usuários sem cobrança | `BETA_FECHADO.md` |

Funcionalidades anteriores (Studio, Calendário, Composer, Biblioteca, Publicações, Assistente V1–V3, cobrança Stripe em teste): `ZELLON_FINAL_RELEASE.md` e `ZELLON_ASSISTANT_V1_V2_V3.md`.

## 2. Testes executados (14/12, commit `09e90c2`)

| Teste | Amb. | Resultado |
|---|---|---|
| Typecheck (`pnpm -r tsc`) | L | OK (rc 0) |
| Lint | L | OK, 0 avisos |
| Unitários: domínio · conectores · raiz | L | **195 · 79 · 7**, todos passando |
| Banco (`pnpm test:db`: RLS, RPCs, cotas, cobrança, IA) | L | **281/281** (inclui 4 novos da migration 40 e 55 de cobrança) |
| Worker (`deno test`) | L | 153 passaram, 5 pulados (dependem de rede externa) |
| E2E (`pnpm test:e2e`, Playwright) | L | **82 passaram, 4 pulados** (cobrança no projeto móvel, por desenho) |
| Assistente com Groq simulada | L | **107/107**. Inclui: limite de pedidos/min → 503 com `Retry-After` 50 s e 0 chamadas ao provedor; turno grava `est_requests 2 / requests 2`; 6 turnos simultâneos → 2 atendidos, 4 recusados, nenhum 5xx |
| IA (legendas etc.) com Groq simulada | L | **64/64** |
| Cadeia de migrations 1→40→19→40 (`rollback-chain.sh`) | L | todas as descidas OK; catálogo **856 = 856**; única diferença esperada: a 19 não é revertida |
| `apply-pending.sh` com histórico igual ao da produção (1–17) | L | **22/22** aplicadas; reexecução 0; ref errado → saída 2 |
| Descida 36–39 com pg_cron (em transação desfeita) | L | agendamento `zellon-ai-purge` removido; nenhuma tabela de IA restante |
| Backup e restauração isolada (origem: banco local, **nunca a produção**) | L | **"restauração isolada COMPROVADA"**: 86 tabelas idênticas; políticas 79, RLS 77, grants 57, funções 147, gatilhos 59, papéis 16, extensões 8, cron 4. Storage: 0 arquivos no local (arquivos provados em 06/12 com 109) |
| `pnpm audit --prod` | L | 3 achados → **0** após correção |
| Varredura de segredos no repositório | L | só fixtures e `.env.example`; nenhuma chave real |
| Advisors de segurança do Supabase | H | nenhum nível ERROR; 4 funções `SECURITY DEFINER` para anônimos são intencionais (verificação de taxa, catálogo, status de exclusão, prévia de convite); tabelas só de servidor sem política, por desenho; S3 pendente |
| Testes de evidência Stripe (`stripe-sandbox-evidence.test.mjs`) | L | 3/3 |
| Deploy de homologação `criaflow-demo-15uk4h3jf` | H | READY; `/` 200, `/login` 200, `GET /api/assistant` 405; CSP e HSTS presentes |
| Fumaça sem custo da IA real | H | 429 `user_daily_limit` antes de chamar a Groq: a cota funciona e a nova `ai_begin` responde com o app novo |
| **Bateria real da Groq nas migrations 39 e 40** | H | **NÃO EXECUTADA: PENDENTE.** Cota do dia esgotada (uso de 24 h em 183.759 tokens às 14:54 UTC, acima do teto de 180.000). Agendada para 15/12 02:15 UTC. **Não declaro a 39 nem a 40 aprovadas com a Groq real** |
| Fluxo de compra com Stripe | — | **não reexecutado hoje**: o código de cobrança não muda desde `c1075e3` (08/12). Evidência anterior: Sandbox real 20/20 (12/12) |

## 3. Falhas corrigidas no RC1

| Falha | Gravidade | Correção |
|---|---|---|
| Sem trava global de pedidos por minuto: com 3 ou mais pessoas ao mesmo tempo, a Groq (RPM 10) respondia 429 | alta para o beta | migration 40 e app (`09e90c2`) |
| `cross-spawn` 7.0.6 (via `@ai-sdk/mcp`): 1 crítico, 2 altos | alta | override 7.1.2 |
| Restauração isolada abortava com Storage vazio | média | `mkdir -p` antes do hash |
| Migrations 36–39 sem rollback | alta para a janela | downs novos e testados (`bc3fdb5`) |
| Down da 37 citava `cron.job` sem pg_cron instalado | média | SQL dinâmico condicionado (`bc3fdb5`) |
| Erro de tipos no teste de banco que deixava o CI vermelho | baixa | `30dea18` |

## 4. Pendências que exigem o proprietário

| # | Ação | Bloqueia |
|---|---|---|
| Groq | Confirmar o plano e os limites reais em console.groq.com/settings/limits (eu não tenho acesso). Decidir se sobe de plano | capacidade de IA comercial |
| Beta | Criar os 5 usuários no painel do Supabase de homologação (o SMTP padrão não envia a quem não é da equipe) e dar um aviso de privacidade mínimo | beta fechado |
| S3 | Ligar a proteção contra senha vazada (Supabase → Auth), na homologação e na produção | recomendado para o beta; obrigatório na produção |
| A1–A4 | Ativar a Stripe, definir catálogo, trocar a marca na Stripe, fechar textos jurídicos | venda |
| A5 | Backup da produção com "COMPROVADA" (sua máquina) | janela de produção |
| A6 | Plano do Supabase da produção | operação estável |
| A7 | SMTP próprio, Site URL e Redirect URLs | cadastro e recuperação de senha |
| B1–B5 | Variáveis Stripe de teste na homologação, webhook antigo, bypass, publicação de teste Zernio, Previews antigos | homologação completa de cobrança e S1 |
| C1–C3 | Secrets de produção, autorização escrita (migrations 19–40, Edge Functions, deploy, merge), GO/NO-GO depois da fumaça | produção |

Detalhes: `ACOES_DO_RESPONSAVEL.md`.

## 5. Custo e capacidade da IA

| Item | Valor | Tipo |
|---|---|---|
| Custo por turno | US$ 0,0001 (só texto, modelo rápido) a US$ 0,0008 (modelo inteligente), a preço de tabela | medido em `ai_requests` (rodada 4) |
| Limites da conta Groq | RPM 10, RPD 100, TPM 8K, TPD 200K por modelo | documentação lida em 14/12 e cabeçalhos; **plano não confirmado** |
| Pedidos por turno | 1 a 3 (média medida ≈ 2,2) | medido |
| Capacidade diária | **~45 turnos por dia somando todos os usuários** | inferência a partir do RPD 100 |
| Capacidade por minuto | 8 pedidos/min por modelo: ~4 turnos com ferramentas ou 8 só de texto | trava da migration 40 |
| Travas na homologação | 7.000 tokens/min, 180.000 tokens/dia, 45 turnos/dia, 8 pedidos/min, 15 por usuário, 30 por workspace, 1 simultâneo por usuário | configuração lida em 14/12 |
| Custo diário máximo nessa capacidade | 45 × US$ 0,0008 ≈ **US$ 0,04/dia** a preço de tabela | cálculo |

O limitante é **o número de pedidos**, não o custo: com 5 usuários, a cota dá ~8 turnos por pessoa por dia. Para uso comercial, essa capacidade **não basta**. O plano da Groq precisa ser revisto antes da abertura.

## 6. Checklist de lançamento

| # | Item | Situação |
|---|---|---|
| 1 | CI verde no commit final | **OK** (`09e90c2`) |
| 2 | Regressão completa (§2) | **OK**, exceto a bateria real da IA |
| 3 | Bateria real da Groq (39 e 40) | **pendente** (cota) |
| 4 | Migrations 19–40: aplicação e rollback testados em banco descartável | **OK** |
| 5 | Backup e restauração isolada comprovados (procedimento) | **OK** no local; **produção pendente (A5)** |
| 6 | RLS, autenticação, cookies `Secure`, webhook com assinatura, segredos fora do repositório | **OK** (testes e advisors) |
| 7 | Stripe: código auditado, chaves Live recusadas sem `BILLING_ALLOW_LIVE` | **OK**; conta não ativada (A1) |
| 8 | Beta: ambiente pronto, sem cobrança, sem publicação real | **OK**; usuários a criar (você) |
| 9 | Pendências A, B, C e S3 | **abertas** |
| 10 | Autorização escrita para produção (C2) | **não dada** |

## 7. Decisão GO/NO-GO

| Etapa | Decisão | Fundamento |
|---|---|---|
| **Homologação** | **GO** | código e banco no estado RC1; regressão completa verde; CI verde; trava de pedidos/min comprovada com Groq simulada. Ressalva: a IA real só vale como aprovada depois da bateria |
| **Beta fechado (5 usuários)** | **GO CONDICIONAL** | condições: (1) bateria real da Groq aprovada; (2) cotas da §3 de `BETA_FECHADO.md` aplicadas; (3) você criar os 5 usuários e dar o aviso de privacidade. Sem (1), o beta pode seguir **com a IA rotulada como experimental**, e esse risco fica com você |
| **Produção comercial** | **NO-GO** | Stripe não ativada (A1), catálogo e textos jurídicos em aberto (A2–A4), sem backup comprovado da produção (A5), sem SMTP (A7), capacidade de IA de ~45 turnos/dia para todos os clientes, e sem autorização C2 |

### Bateria real (15/12, 02:15 UTC)
*(preenchido depois da execução; enquanto este texto estiver aqui, a bateria **não** foi executada)*
