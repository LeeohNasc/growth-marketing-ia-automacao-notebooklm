> **Desatualizado (26/12/2026):** a lista vigente está em `CHECKLIST_DEFINITIVO_BR.md`.

# Lista única do que depende de você (Zellon AI, até 14/12/2026)

Atualizada em 12/12. Chaves e senhas vão **só nos painéis**, nunca no chat. Passo a passo de painel da homologação: `CHECKLIST_CONFIG_HOMOLOGACAO.md`.

Ordem recomendada: **A** (sem isso não há lançamento) → **B** (homologação final em 13/12) → **C** (janela de 14/12).

## A. Bloqueadores de lançamento (P0)

| # | Ação | Onde | Como validar | Destrava |
|---|---|---|---|---|
| A1 | **Ativar a conta Stripe** para pagamentos reais. Hoje `charges_enabled=false` e `payouts_enabled=false`. Completar o que o painel pedir (dados da empresa, conta bancária, documentos). | Stripe → faixa de pendências no topo / *Settings → Business* | eu leio `charges_enabled=true` pela API | qualquer venda |
| A2 | **Decidir o catálogo comercial**: os preços de teste (Pro R$ 99,90 < Business R$ 299,90 < Premium R$ 799,90) contrariam a ordem dos planos no app (Business tier 20 < Pro tier 30). Não há preço anual nem em USD/EUR. O app cobra sempre em BRL; cartão estrangeiro paga em BRL. | decisão sua; depois Stripe → *Product catalog* | me envie a tabela; eu confiro e cadastro com `scripts/release/stripe-sandbox-prices.mjs` | planos à venda |
| A3 | **Marca na Stripe**: o nome público da conta ("Área restrita de ReelsFlow") e os produtos ("ReelsFlow …") devem virar **Zellon AI** | Stripe → *Settings → Public details* e *Product catalog* | o Checkout mostra "Zellon AI" | checkout coerente |
| A4 | **Textos jurídicos**: os termos têm "[Preços, limites, cobrança e cancelamento a definir. Nenhuma cobrança é realizada nesta versão.]" e "[A definir com assessoria jurídica.]". A privacidade não tem a lista de subprocessadores, os prazos validados nem o **e-mail de contato**. | assessoria jurídica; eu aplico o texto aprovado sem mudar o conteúdo | nenhum marcador "[…]" em `/terms` e `/privacy` | venda legal (CDC, LGPD) |
| A5 | **Backup da produção** na sua máquina: `bash scripts/backup/run-production-backup.sh`, e me enviar só o `.evidencia.txt` | sua máquina | "restauração isolada COMPROVADA (banco + arquivos)" | janela de produção |
| A6 | **Plano do Supabase da produção** (hoje Free: pausa por inatividade e teto de cerca de 94 req/s medido). Recomendo o Pro. | Supabase → *Organization → Billing* (gera custo) | plano exibido | operação estável |
| A7 | **SMTP próprio** no Supabase da produção e da homologação (domínio com SPF e DKIM), mais Site URL e Redirect URLs | Supabase → *Authentication → Emails → SMTP* e *URL Configuration* | você pede "Esqueci a senha" com o seu e-mail e o link funciona | cadastro, confirmação e recuperação |

## B. Homologação final (13/12)

| # | Ação | Onde | Destrava |
|---|---|---|---|
| B1 | Na Vercel `criaflow-demo` (Production), criar `STRIPE_SECRET_KEY` (teste), `STRIPE_WEBHOOK_SECRET`, `STRIPE_PORTAL_CONFIGURATION`, `SUPABASE_SERVICE_ROLE_KEY` **da homologação** e `BILLING_RECONCILE_TOKEN` | Vercel → *Settings → Environment Variables* | repetir na homologação pública as compras já validadas na pilha local |
| B2 | Na Stripe (teste): criar o endpoint `https://criaflow-demo.vercel.app/api/billing/webhook` com os 14 eventos e **apagar o endpoint antigo** `reelsflow-homolog…`, que leva um segredo de bypass na URL (`SECURITY_AUDIT.md` S1) | Stripe → *Developers → Webhooks* | webhooks reais na homologação; fecha o S1 |
| B3 | Revogar ou regenerar o segredo de *Protection Bypass* do projeto Vercel `reelsflow` | Vercel → *Settings → Deployment Protection* | fecha o S1 |
| B4 | Zernio: autorizar **uma** publicação de teste numa conta sua de teste (não pública), ou declarar que o lançamento sai sem publicação real validada | chat (autorização explícita) | "publicação real validada" |
| B5 | Decidir os Previews antigos do `reelsflow` (11/21, 11/25, 12/04), ligados ao banco de produção | Vercel → *Deployments* | reduz a superfície de acesso |

## C. Janela de 14/12

| # | Ação | Destrava |
|---|---|---|
| C1 | Cadastrar as variáveis e secrets de produção (`PRODUCTION_CHECKLIST.md` §2 e §3), incluindo **`ZERNIO_API_KEY` de produção** nas Edge Functions | deploy |
| C2 | **Autorizar por escrito**: migrations 19–42, Edge Functions (incluindo `zernio-connect` e `delete-account`), deploy do app e merge do PR #35 | lançamento |
| C3 | Decisão GO/NO-GO depois da fumaça (`GO_NO_GO.md`) | abertura comercial |

## O que eu faço sem você

- Repetir a regressão e a validação Stripe a cada mudança.
- Cadastrar os preços de teste.
- Aplicar os textos jurídicos aprovados.
- Conferir pela API os **nomes** das variáveis.
- Executar a janela quando ela for autorizada.
