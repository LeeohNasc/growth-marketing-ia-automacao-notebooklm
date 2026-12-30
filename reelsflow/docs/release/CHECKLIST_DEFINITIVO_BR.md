# Zellon AI V1.0 Brasil — versão candidata definitiva (27/12/2026) e procedimento de lançamento

**Congelamento:** a partir deste RC, nenhuma funcionalidade nova entra na branch `claude/zellon-estabilizacao`; só correções
de defeito, textos jurídicos aprovados e configuração. Exceção autorizada em 27/12/2026: tradução automática de legendas (mig 60). Pedidos novos (ex.: tradução automática de legendas) vão para depois do lançamento.

Fase 1 vende só no Brasil pelo **Asaas**; Stripe preservada (preços BRL/USD em teste) para a expansão internacional.
Guia de painéis: `GUIA_CONFIGURACAO.md`. Textos jurídicos: `REVISAO_JURIDICA.md`. Anual: `../COST_MODEL.md` (seção "Plano anual").

## 1. Versão final (homologação `criaflow-demo`)
| Item | Estado |
|---|---|
| Banco | 57 migrations (até a 61); backups `backup_m57`, `backup_m58`, `backup_m59`, `backup_m60`, `backup_convite`, `backup_limpeza_testes`, `backup_anual` (a 61 só cria função e agendamento: sem dado a salvar) |
| App | ver `TEST_STATUS.md` (rodada 12) para o deploy atual; rollback = promover o deploy anterior (atual `dpl_8A7Aftm2h4EXcPwY9ppnoP3qW9du` → `dpl_GoVACJdjx2xsBjeK9HL6pBGPJVKe` → `dpl_6jrZHCyRkttYV5QW32Mi8yC3pQEV`) · branch `claude/zellon-estabilizacao` |
| Worker | v9 (rollback `docs/rollback/worker-tick-homolog-v8/`) |
| Acesso | **cadastro só por convite** (`app.beta_settings.invite_only = true`); reversão: `update app.beta_settings set invite_only = false` |
| Cotas | por plano ligadas; teto mensal global IA US$ 5 e transcrição 600 s; diários e acumulado inalterados (`scripts/billing/quotas_homolog.sql`). Fase paga: `scripts/billing/quotas_comerciais.sql` (portão `ai_budget_approved`) |
| Planos | Pro V3 rascunho: **mensal R$ 99,90 à venda**; **oferta anual BR suspensa** (preço R$ 899,10 preservado, `active=false`; Asaas e Stripe BRL) por `scripts/billing/anual_suspender.sql`, reverter com `anual_reativar.sql`; log em `app.annual_offer_log`, backup `backup_anual`. Stripe internacional (US$ 20 / 180) intacta. 30 GB de tráfego só no workspace de teste; Pro V1 ativo |
| Textos jurídicos | `/terms` e `/privacy` coerentes com o produto (Groq/transcrição, Asaas, operadores, cobrança mensal, cookies); marcados "versão preliminar, sujeita à revisão jurídica"; dados empresariais como marcadores |
| Upload | 120/min e 1.500/h por usuário; URL de envio 5 min (partes 15 min); 50 MB por arquivo; 200 MB por workspace na beta |
| Armazenamento | Supabase (R2 preparado, desligado) |
| Operação automática | **Monitoramento** (mig 61): `app.ops_health_check()` a cada 15 min (pg_cron) abre/resolve alertas em `ops_alerts` sem duplicar: IA e transcrição ≥ 80%/100% do teto mensal, eventos de cobrança com falha ou presos, assinaturas em atraso, conciliação Asaas parada há 48 h, jobs de vídeo presos e onda de falhas. Painel: `scripts/ops/painel.sql`. **Conciliação diária** de assinaturas: agendador da Vercel (`apps/web/vercel.json`, 09:23 UTC) chama `/api/billing/reconcile` com `CRON_SECRET`; manual com `BILLING_RECONCILE_TOKEN` (ambos criados na homologação, tipo *sensitive*). Sem a chave Asaas a rota responde 503 e não executa nada |
| Ajuda | `/w/<workspace>/help`: 13 respostas sobre o produto atual e botão para o formulário de suporte |

## 2. Ações do proprietário (lista única, passo a passo em `GUIA_CONFIGURACAO.md`)
| # | Ação | Destrava |
|---|---|---|
| P1 | Resend: verificar o domínio de envio. Supabase Auth (homologação) → URL Configuration: Site URL `https://criaflow-demo.vercel.app` e Redirect URL `https://criaflow-demo.vercel.app/**` (hoje está `localhost:3000`, por isso os links de e-mail apontam para localhost) | cadastro por convite com e-mail, recuperação de senha |
| P2 | Asaas Sandbox: chave + webhook (guia §3) e Vercel: `ASAAS_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (guia §4). `BILLING_RECONCILE_TOKEN` e `CRON_SECRET` já criados na homologação | testes reais de pagamento no Sandbox |
| P3 | Lista de e-mails convidados da beta | convites |
| P4 | Dados empresariais A1–A6 e revisão jurídica (B1–B8) | venda legal |
| P5 | Anual: suspenso no RC. Reativar depois (≥ 35 assinantes ou R2) e decidir o preço (R$ 899,10 atual ou R$ 999,00) | catálogo futuro |
| P6 | Orçamento de IA da fase paga (registrar `ai_budget_approved` e nº de clientes previsto) | IA/transcrição para pagantes |
| P7 | Autorizar ativação definitiva do Pro V3 (irreversível para versões anteriores do plano) | preço novo para todos |
| P8 | Produção: Supabase Pro, conta Asaas de produção aprovada (CNPJ, NFS-e), domínio, backup da produção | lançamento pago |
| P9 | Cloudflare R2 (guia §6) | 150 GB de tráfego |

## 3. Procedimento de lançamento (produção; nada aqui foi executado)
**D-7 a D-1 (homologação):** P1–P3 concluídos → eu valido convite/cadastro/recuperação e Asaas Sandbox completo
(Pix, boleto, cartão, webhook, ativação, renovação, inadimplência, estorno, cancelamento, conciliação). P4–P7 decididos.
**D-1 (produção, autorização expressa):**
1. Backup verificado da produção e restauração isolada comprovada (`scripts/backup/run-production-backup.sh`).
2. Migrations 54→61 em ordem; antes de cada uma, ensaio do rollback (`docs/rollback/m5x_homologacao.sql`) em transação abortada.
3. `invite_only = true`; `quotas_comerciais.sql` com o nº de clientes aprovado; preços Asaas `livemode = true` só mensal, ou cadastrar o anual e rodar `anual_suspender.sql -v livemode=true`.
4. Vercel produção: `ASAAS_API_KEY` (produção), `ASAAS_ALLOW_LIVE=1`, `ASAAS_WEBHOOK_TOKEN` novo, `SUPABASE_SERVICE_ROLE_KEY` da produção, `BILLING_RECONCILE_TOKEN` e `CRON_SECRET` novos (gerados lá, nunca copiados da homologação); build com `ZELLON_LANDING_V5=1`. Stripe Live desligada.
5. Ativação do Pro V3 (se P7 autorizado).
**D-0:** deploy → smoke (convite→cadastro→confirmação→onboarding, login, recuperação, upload, Studio→MP4, Auto Clips,
assinatura Pix R$ 99,90 com estorno imediato — cobrança real só com autorização) → abrir convites em ondas de 10.
**Critérios de rollback:** erro de pagamento/webhook, falha de cadastro, erro JS em fluxo crítico ou custo de IA acima
do teto → promover o deploy anterior na Vercel; `invite_only` já limita o impacto; migrations revertem uma a uma sem apagar dados.
**D+1 a D+30:** acompanhar `egress_measurements`, uso de IA vs teto mensal, inadimplência e feedback; registrar
`margin_validated` só com 30 dias de dados reais.

## 4. Viabilidade (modelo `scripts/finance/cost_model.py`, Asaas, Supabase com 30 GB de tráfego, cliente no limite)
| Clientes | Mensal (câmbio 5,5) | Anual (5,5) | Mensal (7,0 + imposto estresse) | Anual (7,0) |
|---|---|---|---|---|
| 10 | 7% | −22% | −33% | −73% |
| 100 | 41% | 23% | 16% | −10% |
| 1000 | 54% | 40% | 35% | 15% |
Leitura (**opinião** sobre hipóteses do modelo): viável a partir de ~100 clientes no mensal; abaixo disso o custo fixo domina;
o anual com desconto de 25% fica frágil enquanto o armazenamento for Supabase. Cliente médio (30 GB, 25 GB armazenados)
tem margem maior. Imposto, câmbio e mix de pagamento são hipóteses a confirmar com contador.
