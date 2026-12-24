# Beta fechada Brasil — operação, primeiros 10 usuários e checklist de lançamento

Data: 22/12/2026. Base: migration 52, aplicada na homologação, e migration 53, que está só no ambiente local.
Todas as consultas abaixo rodam **como service_role** (SQL Editor do Supabase do ambiente certo). Nenhuma delas fica
exposta ao navegador.

## 1. Cadastro por convite
Com o modo desligado (o padrão), o cadastro fica aberto. Ligar ou desligar exige decisão explícita.
```sql
-- convidar (e-mail em minúsculas; validade opcional)
insert into public.beta_invites (email, note, expires_at) values ('pessoa@dominio.com.br', 'beta #1 — origem', now() + interval '30 days');
-- revogar
update public.beta_invites set revoked_at = now() where email = 'pessoa@dominio.com.br';
-- ligar / desligar o modo convite
update app.beta_settings set invite_only = true;   -- false para reabrir
-- quem aceitou
select email, note, created_at, accepted_at from public.beta_invites order by created_at desc;
```
Quem recebe convite de um workspace (convite de equipe pendente) também passa pelo bloqueio.
Validado localmente em 22/12: sem convite, o cadastro é recusado com a mensagem de beta fechada. Com convite, a pessoa
se cadastra, confirma o e-mail, faz o onboarding em pt-BR (`html lang=pt-BR`) e chega ao workspace. O convite fica marcado
como aceito.

## 2. Acompanhamento dos primeiros 10 usuários
```sql
-- painel diário (todos os workspaces não-demo)
select * from public.beta_metrics(now() - interval '30 days') order by last_activity desc nulls last;
-- custo por workspace no mês (US$): IA + transcrição; armazenamento e tráfego em GB
select workspace_id, storage_bytes / 1e9 as gb_armazenado,
       (ai_cost_micros + transcribe_cost_micros) / 1e6 as usd_ia_transcricao,
       transcribed_seconds / 60 as min_transcritos, ai_requests, published, feedbacks, client_errors
  from public.beta_metrics(date_trunc('month', now()));
-- tráfego de vídeos estimado no mês (migration 53)
select workspace_id, sum(quantity) / 1e9 as gb_egress_estimado from public.usage_ledger
 where metric = 'egress_bytes_month' and period_start >= date_trunc('month', now())::date group by 1 order by 2 desc;
-- feedback e erros recentes
select created_at, kind, left(message, 120), page from public.feedback order by created_at desc limit 50;
select created_at, left(message, 120), url, release from public.client_errors order by created_at desc limit 50;
```
Planilha de acompanhamento (fora do repositório, sem dados pessoais em commits): uma linha por usuário, com origem, data do
convite, data de ativação, D1/D7/D30 ativo, principal dor relatada, custo do mês e próxima ação.

## 3. Ativação e retenção
- **Ativado**: o workspace tem pelo menos uma mídia e uma campanha (`beta_metrics.activated`).
- **Ativo na semana**: teve atividade nos últimos 7 dias (`active_7d`).
- **Retenção semanal por coorte** (semana do cadastro × semanas com atividade):
```sql
with w as (select id, date_trunc('week', created_at) as coorte from public.workspaces where not coalesce(is_demo, false)),
act as (select workspace_id, date_trunc('week', created_at) as semana from public.media_assets
        union select workspace_id, date_trunc('week', created_at) from public.campaigns)
select w.coorte, count(distinct w.id) as workspaces,
       count(distinct act.workspace_id) filter (where act.semana = w.coorte + interval '1 week') as sem1,
       count(distinct act.workspace_id) filter (where act.semana = w.coorte + interval '2 weeks') as sem2,
       count(distinct act.workspace_id) filter (where act.semana = w.coorte + interval '4 weeks') as sem4
  from w left join act on act.workspace_id = w.id group by 1 order by 1;
```
Metas sugeridas para a beta (hipóteses, a calibrar): 7 de 10 ativados em 7 dias; 5 de 10 ativos na semana 4.

## 4. Feedback e suporte
- O botão "Feedback e suporte" fica no menu da conta e grava em `public.feedback` (bug, ideia, suporte ou outro). Tem
  limite de 20 por hora por usuário. Foi validado na homologação.
- Os erros de navegador são capturados automaticamente em `public.client_errors` (até 10 por aba, só o caminho da página,
  sem dados de formulário). Também foi validado na homologação.
- E-mail de suporte: a variável `NEXT_PUBLIC_SUPPORT_EMAIL` ainda **não está definida** no ambiente, o que é uma decisão
  pendente. Proposta de SLA para a beta: resposta em até 1 dia útil.

## 4b. Fluxos validados em 23/12/2026
- **Homologação** (`docs/evidencias/homologacao/beta-fluxos.cjs`, conta demo, somente leitura): Biblioteca (prévia pelo
  controle de tráfego), Auto Clips (transcrição salva + prévia), Tela Dividida, Studio Pro, Plano (tráfego "estimado", preços
  novos não expostos), sem erros de JavaScript — **10/10**. Deploy `dpl_Fbc7Lwz8q4fGMvfYxFYmqLCqEP6Z`.
- **Local com a migration 54** (`fluxos-completos.cjs` adaptado + `edicao-em-massa.cjs`): upload com nome acentuado
  processado pelo worker, busca, Studio (dividir, 2×, quadro-chave, transição, 3ª trilha), edição em massa, exportação MP4
  salva na Biblioteca, calendário, sem erros de JavaScript; **limite atingido mostra a mensagem de limite**, não "Vídeo não
  encontrado".
- Já validados em 22/12 (não repetidos): convite, onboarding em pt-BR, feedback e captura de erros.

## 4c. Pagamento (24/12/2026)
Beta brasileira cobra pelo Asaas (Pix, boleto, cartão). Na homologação, só Sandbox: nenhuma cobrança real. Ver `ASAAS.md`.

## 5. Checklist de lançamento da beta
| # | Item | Situação |
|---|---|---|
| 1 | Migration 52 na homologação (mercados, convite, feedback, métricas) | ✅ 22/12 |
| 2 | Migration 53 (egress, catálogo por mercado, 1 conta por rede) na homologação | ✅ 23/12 (backup `backup_m53`, reversão testada) |
| 2b | Migration 54 (contorno do egress fechado, estimado × medido, 150 GB) | ⏳ pronta e testada localmente; aguarda autorização |
| 3 | Onboarding em português | ✅ validado localmente |
| 4 | Cadastro por convite pronto (desligado) | ✅ |
| 5 | Feedback, captura de erros e e-mail de suporte | ✅ / e-mail ⏳ |
| 6 | Métricas de ativação, retenção e custo por workspace | ✅ consultas acima |
| 7 | Stripe em modo de teste na homologação (chaves e segredo do webhook) | ⏳ webhook e segredo configurados; falta `STRIPE_SECRET_KEY` (titular) — ver `STRIPE_HOMOLOGACAO.md` |
| 8 | Cartão e boleto em teste | ⏳ validados via API + webhooks reais (local); checkout hospedado precisa de 1 teste manual; boleto desligado no checkout |
| 9 | Capacidade: 50 GB por assinante exige infraestrutura paga (homologação Free = 1 GB) | ⛔ decisão de contratação |
| 10 | Armazenamento de vídeo sem egress pago (R2/B2) | ⏳ adaptador pronto, sem contratação |
| 11 | Limite de tráfego (valor) e cotas ligadas (`enforce_plan_quotas`) | ⏳ decisão após medir na beta |
| 12 | Política de privacidade e termos revisados para cobrança | ⏳ revisão jurídica |
| 13 | Preços publicados só depois de 1–12 | 🚫 não publicar agora |
