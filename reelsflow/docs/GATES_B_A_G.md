# CriaFlow — Gates B a G: estado, provas e comandos

Data: 03/12/2026 · `main` = `741d419`. Produção sem nenhuma alteração. Cada gate exige autorização própria.

| Gate | Estado | O que falta |
|---|---|---|
| B — migrations 19–24 | **Bloqueado** (backup) · procedimento **pronto e ensaiado** | você roda o backup e a restauração (§1) |
| C — worker v8 | **Preparado** · independe do B | autorização do deploy |
| D — web novo | **Preparado** · depende de B e E | B aplicado; variáveis do E; autorização do preview |
| E — configuração | **Preparado** (checklist) | valores cadastrados por você |
| F — homologação | **Preparado** (cenários) | D em preview |
| G — lançamento | **Preparado** (checklist) | B–F concluídos |

**Ciclo de 03/12/2026 (noite): funcionalidades em PRs abertos, nada em produção.**

| PR | Conteúdo | Migration | Testes | Homologação local |
|---|---|---|---|---|
| #22 `claude/criaflow-split-screen` | Tela Dividida (editor, render no navegador, Biblioteca) + aba "Editores" | 25 | CI verde; banco 200, worker 131, render real 39 | `split-local.sh` 26/26 |
| #23 `claude/criaflow-analytics` | Métricas de conteúdo via Zernio, Resultados com abas, página por vídeo | 26 | banco 199, worker 135, domínio 111 | `analytics-local.sh` 28/28 |
| #24 `claude/criaflow-marca` | ReelsFlow → CriaFlow nos textos visíveis | — | banco 195, worker 131 | build local, 1280/390 px |

Ordem de merge sugerida: #21 → #22 → #23 → #24 (conflitos triviais entre #22/#23/#24 em `export.ts`, `create/page.tsx` e
`analytics/page.tsx`). Em produção, a ordem é sempre: migrations 19–24 (Gate B) → 25 → 26 → bundle do worker → web.
Ainda **não existem**: legendas automáticas, estilos de legenda, marca-d'água e edição em massa. Pendente de porte: RLS
performance (será a 27, medir de novo antes).

## 1. Backup e restauração (Windows) — desbloqueia o B
Pré-requisitos: Windows PowerShell 5.1 ou 7+, Docker Desktop aberto (containers Linux), Node.js 18+ (`node` e `npm`), ~3 GB livres.
Comandos e pasta exatos: resposta do Gate B0 no PR #21. Resumo:
1. `1-backup-producao.ps1` (só leitura na produção) → `%USERPROFILE%\CriaFlowBackups\<data>`: `roles/schema/data/history_*.sql`,
   `acl.sql`, `origem.txt` (coleta da produção no momento do dump), `SHA256SUMS.txt`. Coleta ANTES e DEPOIS do dump: se
   alguém escreveu durante o dump, o script para e pede para repetir.
2. `2-restaurar-e-validar.ps1 -Pasta <...>` → restaura num Supabase local isolado e gera `validacao.txt` + `resultado.txt`
   (`APROVADO` só com manifesto SHA-256 completo, duas coletas válidas, schema 10/10, tabelas não voláteis idênticas e versões de Auth/Storage/Postgres iguais). Uma nova tentativa invalida o resultado anterior; se a comparação falhar, o script guarda o diagnóstico e termina com erro.

O que o backup **preserva**: papéis, schema (tabelas, funções, gatilhos, **políticas RLS**), dados (incl. `auth.users`,
`storage.objects` = metadados), histórico de migrations, **grants** de `anon/authenticated/service_role` e policies do
Storage (`acl.sql`, porque o dump oficial não os preserva). O que **não** preserva (e como recuperar): arquivos do Storage
(as migrations 19–24 não os tocam); agendamentos `cron.job` e o segredo do Vault `worker_tick_secret` (recriados pelas
migrations 7 e 15; `origem.txt` guarda nomes, horários e md5 dos comandos); segredos de Edge Functions e configuração do Auth
(painel, não estão no banco).

Fatos verificados na produção (só leitura): Auth `20261116120000` (85) e Storage `81` (82) = ambiente de restauração do CLI
3.5.0, colunas do Auth idênticas, nenhuma coluna do Storage ausente no local; papel `postgres` com leitura em tudo que a coleta
usa, `BYPASSRLS` e nenhuma tabela com `FORCE RLS` (a coleta vê todas as linhas); nenhum papel personalizado.

Teste ponta a ponta aqui (mesmos comandos dos `.ps1`, scripts em CRLF): schema 10/10 e 44 tabelas idênticas; o comparador
acusou corretamente 1 campo alterado em 1 linha e a diferença de versão do Auth do banco de teste. Os `.ps1` não foram
executados num Windows real (não há PowerShell aqui).

## 2. Gate B — aplicação (após backup validado e autorização)
Uma migration por vez, na ordem 19 → 24, conferindo entre elas (critérios em `GATE_B_PRE_IMPLANTACAO.md` §8):
```powershell
powershell -ExecutionPolicy Bypass -File scripts\backup\3-aplicar-migration.ps1 -Numero 19 -Backup "<pasta do backup APROVADO>"
```
- O script pede a frase `APLICAR 19` e a conexão oculta.
- Roda `scripts/rc/aplicar-migration.sh` num contêiner `postgres:17`:
  - transação única;
  - `lock_timeout` de 5 s;
  - preâmbulo de locks na 21 e na 22;
  - registro no histórico com o conteúdo do arquivo.
- **Ensaio geral (banco local = produção):**
  - Partida: banco local com o inventário **igual ao da produção** (10/10; `docs/migrations/inventario-producao-2026-12-03.txt`).
  - As migrations 19→24 foram aplicadas pelo contêiner e o inventário ficou igual a `inventario-esperado-pos-19-24.txt` (10/10).
  - A reaplicação foi recusada.
  - Com o arquivo em CRLF (clone no Windows), o resultado foi o mesmo.
  - Uma falha injetada não deixou nada gravado.
- **Concorrência:** 15 de 15 execuções da 21 sob carga terminaram sem erro graças ao preâmbulo. Isso **não é garantia** contra deadlock: se houver um, nada fica aplicado e basta repetir.
- **Rollback de schema não recupera dados:** dano de dados só se resolve com o backup.
- Não usar `supabase db push` (o histórico antigo tem versões diferentes dos arquivos).

### 2.1 Primeira atualização: migration 19 (dossiê — aplicar só com backup APROVADO e autorização específica)
| Item | Fato verificado |
|---|---|
| O que muda | só a função `public.meta_data_deletion(text)` (callback de exclusão da Meta): a contagem de contas afetadas deixa de duplicar sob concorrência. Nenhuma tabela, coluna, dado, grant ou policy muda. |
| Estado da produção (leitura, 03/12) | 13 migrations; função com md5 `34db366f…` e ACL `postgres=X, service_role=X`; 0 credenciais Meta e 0 pedidos de exclusão (ninguém usa a função hoje) |
| Evidência | suíte do worker: única falha sem a 19 é exatamente o teste dessa contagem; ensaio 19→24 via contêiner sobre banco = produção (10/10); trava de ordem e reaplicação testadas |
| Risco | baixo: troca atômica de uma função não usada; lock só de catálogo (milissegundos) |
| Rollback | `docs/rollback/20261201000019_down.sql` (transação própria) recria a função **byte a byte igual** à atual da produção (md5 `34db366f…`, ACL igual — testado); depois, remover a linha `20261201000019` de `supabase_migrations.schema_migrations` |
| Parar se | erro ou `lock_timeout` 3× seguidas; md5 da função após a aplicação ≠ `ed29f3fc…` (versão nova); ACL diferente de `postgres=X, service_role=X`; inventário fora do esperado para "17 + 19"; qualquer `tick failed` ou 5xx novo nos 10 min seguintes |
| Comando (você, Windows) | `scripts\backup\3-aplicar-migration.ps1 -Numero 19 -Backup "<pasta APROVADA>"` |

## 3. Gate C — worker v8 (Edge Function `worker-tick`)
- **Independe do B.** O código de `main` passou na suíte de integração contra o schema atual da produção (1–17, sem 19–24): 130 testes passaram e 5 foram pulados.
- A única falha foi o teste da contagem da exclusão Meta, que é o bug que a própria migration 19 corrige.
- As 50 funções e tabelas novas de 19–24 não são usadas pelo worker.
- **Mudança de comportamento:** contas simuladas passam a ficar **desligadas por padrão**. Na produção há 1 conta simulada, com 0 jobs (consultado em leitura), então o impacto é nulo.
- Deploy (você, com o CLI logado; envia o bundle local já versionado):
  ```bash
  npx supabase@3.5.0 functions deploy worker-tick --project-ref mxeazufhstmdvpvhfjhw --no-verify-jwt
  ```
- **Verificação nos primeiros 10 minutos** (interromper se falhar):
  - heartbeat novo a cada minuto;
  - `tick failed` = 0;
  - sem alerta novo em `ops_alerts`;
  - cron 100% `succeeded`.
- **Rollback:** fazer `deploy` da branch `claude/reelsflow-rollback-worker-tick-v7` (v7, que importa o bundle fixado em `6e9e364`). O schema não muda.

## 4. Gate D — web novo (Vercel)
- **Fato:** o preview e a produção usam o **mesmo Supabase**. Um preview do web novo grava dados reais e chama `workspace_entitlements`/`billing_catalog`, que só existem após o B.
- **Ordem:** B → E (variáveis) → preview → F → promoção.
- **Evidência local em `main`:**
  - typecheck OK;
  - testes de domínio: 100 de 100;
  - scripts: 3 de 3;
  - `next build` OK.
  - Os E2E do Gate A rodaram na main integrada (ver `GATE_A_INTEGRACAO.md`).
- **Preview** (Vercel CLI logado; o projeto tem `rootDirectory = apps/web` e não tem Git ligado):
  ```bash
  cd reelsflow && npx vercel@latest deploy            # gera URL de preview protegida por login da Vercel
  ```
- **Promoção:** `npx vercel@latest promote <url-do-preview>` só depois do F aprovado.
- **Rollback:** `npx vercel@latest promote dpl_C6dhxcUg9mVspynKb2FHDBDmftpS` (o deploy atual de 01/12). Ele continua funcionando após o B, porque a 22 mantém `plan`/`status`/`limits` legíveis.

## 5. Gate E — configuração (nomes, nunca valores)
**Vercel: produção e preview.** Hoje a produção tem só as 3 `NEXT_PUBLIC_*`.

| Variável | Para quê | Bloqueia lançamento? |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | exclusão de conta, cobrança e webhook | sim |
| `AUTH_RATE_SECRET` (≥ 32 caracteres) | limite de tentativas de login (HMAC) | sim |
| `STRIPE_SECRET_KEY` (**sk_test_** na homologação), `STRIPE_WEBHOOK_SECRET`, `STRIPE_PORTAL_CONFIGURATION` | checkout, webhooks e portal | sim, para vender |
| `BILLING_RECONCILE_TOKEN` (≥ 32 caracteres) + agendador chamando `/api/billing/reconcile` | reconciliação diária | sim, para vender |
| `BILLING_ALLOW_LIVE=true` | só na virada para cobrança real (chave live é **recusada** sem ela) | sim, no lançamento |
| `ZERNIO_SELF_CONNECT` | conexão de redes pelo cliente (padrão desligado) | não |
| `TOKEN_ENCRYPTION_KEY(S)`, `META_*`, `INSTAGRAM_*` | apenas se usar a conexão nativa Meta | não |

- **Remover** do preview: `STRIPE_PRICE_BUSINESS_MONTHLY`, `STRIPE_PRICE_PREMIUM_MONTHLY` e `STRIPE_PRICE_PRO_MONTHLY`. São obsoletas: os preços vêm do catálogo no banco.
- **Supabase Auth:**
  - ligar "IP Address Forwarding", senão o limite usa o IP da Vercel;
  - avaliar CAPTCHA em cadastro e login;
  - definir Site URL e Redirect URLs para o domínio final.
- **Stripe (modo teste):**
  - produtos e preços iguais aos do catálogo;
  - webhook para `/api/billing/webhook` com os eventos de assinatura e fatura;
  - portal configurado.
- **Edge secrets:** `ZERNIO_API_KEY` (já existe), `APP_URL`, opcionais `RESEND_API_KEY`/`EMAIL_FROM` e `ENABLE_SIMULATED_ACCOUNTS`, que só vale `true` em homologação.
- **Agendamentos:** os 3 cron atuais estão ativos. Falta só o da reconciliação Stripe (diário).

## 6. Gate F — homologação (preview + Stripe teste + 1 conta real de teste)
Cada cenário só passa se **todos** os critérios forem atendidos:

| # | Cenário | Aprovado se |
|---|---|---|
| 1 | Cadastro, confirmação e login | e-mail chega em < 2 min; com o mesmo IP+e-mail, a 9ª tentativa em 15 min é bloqueada (limite 8/900 s da migration 24); logout invalida a sessão |
| 2 | Upload de vídeo de 100 MB | aparece na Biblioteca; quota em Assinatura sobe |
| 3 | Agendar no Instagram (Zernio) para +5 min | publicado em ≤ 3 min do horário; histórico mostra o link |
| 4 | Falha forçada (conta pausada) | job não publica; alerta visível; nenhuma tentativa gasta indevidamente |
| 5 | Checkout Starter → Pro (cartão 4242) | assinatura `active` em ≤ 1 min; limites do Pro aplicados; webhook 200 |
| 6 | Cartão recusado (4000 0000 0000 0341) | assinatura `past_due`; acesso conforme a regra; aviso exibido |
| 7 | Cancelar pelo portal | `cancel_at_period_end`; reconciliação manual devolve o mesmo estado |
| 8 | Limite de plano (Starter) | ação além do limite recusada com mensagem; nada gravado |
| 9 | Exportar meus dados | arquivo baixa; contém só dados do titular |
| 10 | Excluir conta | usuário, mídias e jobs removidos; arquivos entram em `storage_gc` e a fila do usuário zera após os ticks seguintes (medir e registrar o tempo) |
| 11 | Isolamento | usuário B não vê nada do workspace A (lista, URL direta e API) |
| 12 | Celular (375 px) e desktop, tema claro e escuro | sem rolagem horizontal; fluxos 1–5 concluem |

Evidência por cenário: horário, captura e ID (job, assinatura ou evento). Nenhuma publicação além da conta de teste.

### 6.1 Homologação local isolada (feita, repetível)
`bash scripts/homolog/cobranca-local.sh` (Docker + Node + pnpm + psql): Supabase próprio com as 24 migrations, usuários
fictícios, Stripe **simulada** com webhook assinado, app real compilado para o ambiente local. Cobre login (senha errada e
certa), isolamento entre clientes, catálogo, desistência, compra só liberada pelo webhook, portal, cancelamento e
reativação, webhook sem assinatura/assinatura falsa (400), acessibilidade (axe) claro/escuro, 390/320 px, e o estado final
no banco. Não substitui a homologação com Stripe sandbox real (abaixo). Publicação Zernio simulada: suíte de integração do
worker (`zernio-publishing.test.ts`, Zernio falsa + Postgres real).

## 7. Gate G — lançamento comercial mínimo
**Bloqueantes:**
- B, C, D e F aprovados;
- backup novo feito antes da virada;
- Stripe live: chaves, webhook live, `BILLING_ALLOW_LIVE=true` e um checkout real de valor mínimo estornado;
- Termos, Privacidade e contato publicados;
- callback de exclusão da Meta respondendo;
- alertas operacionais com e-mail (`RESEND_API_KEY`);
- plano Supabase com backup diário (Pro) **ou** rotina semanal do `1-backup-producao.ps1`.

**Para depois (não bloqueiam):**
- reparo do histórico antigo de migrations;
- domínio e marca CriaFlow nos identificadores (os textos visíveis já mudam no PR #24);
- CAPTCHA, caso o limite de tentativas seja suficiente;
- conexão nativa Meta;
- legendas automáticas e edição em massa no Split;
- PITR;
- testes de carga acima de 50 usuários.
