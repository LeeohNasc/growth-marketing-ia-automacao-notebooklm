# RC1 V4.1 — Migration 44 em homologação (correção de segurança)

Data: 15/12/2026 · Projeto **somente** `oejdfucnvrsusdbjkfmm` (criaflow-demo). Produção não tocada. PR #35 draft, sem merge.
Nenhuma chamada geradora à Groq; transcrição desligada; nenhuma cobrança; nenhuma publicação.

## Resultado por item

| # | Verificação | Resultado | Evidência |
|---|---|---|---|
| 1 | SQL final revisado; chave fora do navegador, logs e respostas | **PASS** (1 risco residual baixo) | ver §Chave |
| 2 | Chave não permite agir em nome de outro | **PASS** | local 5 testes novos; homolog: beta2 (editor do mesmo workspace) com chave + id + token de beta1 → `not_found` |
| 3 | Chave gerada com segurança, armazenada protegida, só hash no banco | **PASS** | 48 bytes de CSPRNG (64 caracteres); arquivo 0600 no scratchpad; Vercel tipo *sensitive* (ilegível pela API); banco só SHA-256 |
| 4 | Ordem para mínima indisponibilidade | **PASS** | env → build de produção em espera (`--skip-domain`) → migration → hash → promoção; IA recusou por ~10 s após o hash (≤ ~1 min desde a migration); 0 uso de IA no período |
| 5 | Aplicada só em homolog; permissões validadas na hora | **PASS** | migration `20261215222118 server_key_quota_rpcs`; `app.*` sem EXECUTE para anon/authenticated/service_role; invólucros só authenticated; `app.server_keys` com RLS e sem acesso |
| 6 | Testes de abuso reexecutados | **PASS 10/10** | ver §Abuso |
| 7 | Usuários legítimos usam a IA dentro das cotas | **PASS** (banco + servidor implantado, sem geração) | ver §Legítimo |
| 8 | Regressão auth, RLS, IA, Studio, exportação | **PASS** | ver §Regressão |
| 9 | Whisper desligado, sem chamadas pagas | **PASS** | `enabled=false`, 0/600, 0 jobs; nenhuma geração na Groq |
| 10 | 5 contas descartáveis de beta | **PASS 21/21** | ver §Beta |

**Nenhuma verificação de segurança falhou**; a execução não precisou ser interrompida.

## Chave (item 1)
- Lida só em `lib/ai/server-key.ts` (`import "server-only"`, sem prefixo `NEXT_PUBLIC_`); usada só como argumento das 4 RPCs; nunca logada (rotas registram só `code`/`name`); erro do banco é `server key required`, sem valor.
- Varredura do que o navegador recebe: 4 páginas públicas + 21 JS → 0 ocorrências; sessão logada com Studio e exportação → **103 respostas, 0 ocorrências** (valor e nome).
- Logs do Postgres (homolog): `log_statement=ddl`, sem log por duração, parâmetros **não** gravados em erro; o PostgREST envia argumentos como parâmetro.
- **Risco residual (baixo):** `auto_explain` registra consultas > 10 s **com parâmetros**. Uma RPC de cota travada > 10 s poderia levar a chave ao log do Postgres, legível só por administradores do projeto (que já têm acesso total). Mitigação: rotação por `UPDATE app.server_keys` + troca da env (sem migration).
- Correção feita antes de aplicar: `service_role` também perdeu acesso ao hash e à checagem (commit `8e4d47c`).

## Abuso em homolog (item 6) — conta descartável B, API REST direta
| Tentativa | Resposta |
|---|---|
| `ai_begin` direto reservando 20 pedidos / 200 mil tokens | 403 `42501` |
| `ai_finish` direto declarando US$ 100 e 2 M tokens | 403 `42501` |
| `ai_finish` com chave inventada | 403 `42501` |
| `transcribe_begin` direto (gastar o teto de 600 s) | 403 `42501` |
| `transcribe_finish` direto (gravar texto no cache) | 403 `42501` |
| assinatura antiga com `p_user` | 404 `PGRST202` (não existe) |
| schema interno `app` pela API | 406 `PGRST106` |
| chave **correta** sem sessão | 401 `42501` |
Orçamento global e teto de transcrição inalterados.

## Legítimo (item 7)
- Banco, com sessão + chave (como o servidor): dono e editor reservam e fecham dentro da cota (custo 0, sem provedor).
- Servidor implantado (`/api/ai`): leitor recebe **403 `forbidden` vindo do banco** — prova de que o servidor envia a chave válida (chave errada/ausente daria 500). Quem é de fora: 403 pela RLS.
- **Não feito:** geração real de texto pela IA (chamaria a Groq). Recomendado 1 chamada real autorizada antes de convidar pessoas reais.

## Regressão (item 8)
| Suíte | Resultado |
|---|---|
| Banco/RLS local (com a 44) | 310/310 |
| Rotas × banco (transcrição simulada) | 16/16 |
| Worker | 163 + 5 ignorados (preexistentes) |
| Homolog — login, Studio, texto, persistência, **exportação MP4 real** para a Biblioteca, sem erros de página | 15/15 |
| Homolog — login das 5 contas, papéis, RLS entre workspaces, IA por papel | 21/21 + 2/2 |
| E2E web, render, tsc, eslint, domínio | sem mudança de código do app desde a rodada anterior (96, 54, 0, 0, 227) |

## Beta (item 10)
`beta1…beta5-15122226@exemplo.test` (domínio reservado; criadas direto no Auth, **nenhum e-mail enviado**; senha dos testes anteriores, fora do repositório).
- beta1: dono; workspace com **plano Pro manual** (sem Stripe, sem cobrança) — necessário porque o Starter limita a 1 assento (o limite foi confirmado: `plan limit: seats`).
- beta2: editor do workspace de beta1 · beta3: leitor · beta4 e beta5: workspaces próprios (fora).
- 0 publicações, 0 assinaturas Stripe, nenhuma conta social real.

## Rollback
`docs/rollback/20261221000044_down.sql` (testado localmente) + repromover o deploy anterior `criaflow-demo-4xhj8o59j`. Não executado.
