# Zellon AI — Release Candidate Brasil (26/12/2026): checklist definitivo

Substitui, onde divergir, `ACOES_DO_RESPONSAVEL.md` e `PRODUCTION_CHECKLIST.md` (escritos para a janela de 14/12, com Stripe).
Fase 1 vende só no Brasil pelo **Asaas**; Stripe fica preservada (preços BRL/USD em teste) para a expansão internacional.

## 1. Estado do RC (homologação `criaflow-demo`)
| Item | Estado |
|---|---|
| Banco | 54 migrations (até a 58); backups `backup_m57`, `backup_m58`, `backup_limpeza_testes` |
| App | `dpl_CXAcjCLspsWyrkeQtk2kDKsWhg1w` (rollback `dpl_HLdr8q9n3MEP3gUBz1CR8tqeQ3oD`, antes `dpl_Fev45Haa7qvszkVsxDDLttPGA6Pn`) |
| Worker | v9 (rollback em `docs/rollback/worker-tick-homolog-v8/`) |
| Planos | Pro V3 R$ 99,90/mês e R$ 899,10/ano (Asaas e Stripe BRL), US$ 20/180 (Stripe), **rascunho**; 30 GB de tráfego só no workspace de teste |
| Armazenamento | Supabase (R2 preparado, desligado) |
| Regressões | workspace exclusivo `zellon-regressao-b95fd1` (conta demo); `estudio-aurora` fica para demonstração |

## 2. Ações do proprietário (lista única; chaves só nos painéis, nunca no chat)
| # | Ação exata | Onde | Destrava | Custo |
|---|---|---|---|---|
| P1 | Criar na Vercel `criaflow-demo` (Production) `ASAAS_API_KEY` = chave do **Sandbox** e `SUPABASE_SERVICE_ROLE_KEY` = chave *service_role* do projeto **criaflow-demo** (Supabase → Project Settings → API Keys). Depois me avise "chaves criadas". | Vercel → Settings → Environment Variables | webhook real do Asaas, Pix, boleto, cartão, renovação, inadimplência, estorno, cancelamento na homologação | nenhum |
| P2 | No Asaas Sandbox, webhook apontando para `https://criaflow-demo.vercel.app/api/billing/asaas/webhook` com o mesmo token já salvo em `ASAAS_WEBHOOK_TOKEN` | Asaas Sandbox → Integrações → Webhooks | entrega real dos eventos | nenhum |
| P3 | **SMTP próprio** (domínio com SPF/DKIM) no Supabase da homologação e da produção + Site URL/Redirect URLs. Hoje o envio falha: cadastro e recuperação de senha não entregam e-mail fora da equipe | Supabase → Authentication → Emails → SMTP | cadastro, confirmação, recuperação de senha | provedor de e-mail (há planos gratuitos; decisão sua) |
| P4 | Decidir `invite_only` da beta (hoje **desligado** na homologação: qualquer pessoa pode se cadastrar quando o SMTP funcionar) | me autorize "ligar convite na homologação/produção" | beta fechada controlada | nenhum |
| P5 | Orçamento de IA para clientes pagantes: hoje a transcrição tem teto **acumulado de 10 min para o ambiente inteiro** (164 s usados) e as cotas por plano estão desligadas (`enforce_plan_quotas=false`). Para vender: ligar as cotas por plano (300 créditos e 300 min por cliente Pro V3) e trocar o teto acumulado por teto mensal compatível com o nº de clientes | autorização sua (muda orçamento de IA) | vender transcrição/IA sem parar no 1º cliente | ~US$ 0,20/cliente/mês de transcrição no limite (modelo) |
| P6 | Autorizar **ativação definitiva do Pro V3** (irreversível para versões anteriores do mesmo plano) | autorização separada | aparecer preço novo para todos | nenhum |
| P7 | Produção: plano Supabase Pro (custo fixo do modelo já assume US$ 25), backup local da produção, textos jurídicos sem marcadores, CNPJ/NFS-e no Asaas, conta Asaas de produção aprovada | painéis + assessoria | lançamento pago | Supabase Pro US$ 25/mês |
| P8 | R2: conta Cloudflare + bucket conforme `docs/R2_VALIDACAO_REAL.md` (só depois liberar 150 GB) | Cloudflare | 150 GB de tráfego com margem | armazenamento pequeno; exige meio de pagamento |

## 3. Produção (quando P1–P7 estiverem prontos; nada aqui foi executado)
1. Backup verificado da produção (`scripts/backup/run-production-backup.sh`) e restauração isolada comprovada.
2. Migrations 54→58 em ordem, cada uma com o backup/rollback do respectivo `docs/rollback/m5x_homologacao.sql` ensaiado antes em transação.
3. Variáveis da Vercel de produção: `ASAAS_API_KEY` (**produção**), `ASAAS_WEBHOOK_TOKEN` novo, `SUPABASE_SERVICE_ROLE_KEY` da produção, `ZELLON_LANDING_V5=1` no build. Nunca reaproveitar chaves da homologação.
4. Preços Asaas de produção (`livemode=true`) R$ 99,90 e R$ 899,10; Stripe Live **desligada**.
5. `invite_only` conforme P4; `enforce_plan_quotas=true` e tetos de IA conforme P5.
6. Smoke: cadastro→confirmação→onboarding, login, recuperação de senha, upload, Studio→exportação, Auto Clips, assinatura Pix de R$ 99,90 com estorno imediato (autorização de cobrança real separada).
7. Rollback: promover o deploy anterior na Vercel; migrations têm reversão individual; nenhuma apaga dados.

## 4. Viabilidade (modelo `scripts/finance/cost_model.py`, Asaas, Supabase com 30 GB de tráfego, cliente no limite)
| Clientes | Mensal (câmbio 5,5) | Anual (5,5) | Mensal (7,0 + imposto estresse) | Anual (7,0) |
|---|---|---|---|---|
| 10 | 7% | −22% | −33% | −73% |
| 100 | 41% | 23% | 16% | −10% |
| 1000 | 54% | 40% | 35% | 15% |
Leitura (**opinião** sobre hipóteses do modelo): viável a partir de ~100 clientes no mensal; abaixo disso o custo fixo domina;
o anual com desconto de 25% fica frágil enquanto o armazenamento for Supabase. Cliente médio (30 GB, 25 GB armazenados)
tem margem maior. Imposto, câmbio e mix de pagamento são hipóteses a confirmar com contador.
