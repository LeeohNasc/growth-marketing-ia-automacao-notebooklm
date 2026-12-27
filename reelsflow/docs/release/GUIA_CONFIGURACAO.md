# Guia único de configuração — Asaas, Supabase, Vercel, Resend e Cloudflare R2 (26/12/2026)

Regras: chaves e senhas **só nos painéis**, nunca no chat, em commits ou prints. Comece pela **homologação**
(`criaflow-demo`, Supabase `oejdfucnvrsusdbjkfmm`, Vercel `criaflow-demo`). Produção só depois do GO, com chaves **novas**.
Ao terminar cada bloco, me envie só a frase indicada em "Avise"; eu valido sem ver os segredos.

## Ordem
1. Resend (e-mail) → 2. Supabase (SMTP, URLs, chave) → 3. Asaas Sandbox → 4. Vercel → 5. minha validação →
6. Cloudflare R2 (quando contratar) → 7. Produção.

## 1. Resend (SMTP do Auth) — exige um domínio seu
| Passo | Onde | O quê |
|---|---|---|
| 1.1 | resend.com → criar conta | escolha o plano (há plano gratuito; confira os limites no site — contratar é decisão sua) |
| 1.2 | Resend → Domains → Add Domain | use um subdomínio de envio, ex.: `mail.<seu-domínio>` |
| 1.3 | painel DNS do seu domínio | crie exatamente os registros que o Resend mostrar (SPF/MX e DKIM); aguarde "Verified" |
| 1.4 | Resend → API Keys → Create | permissão **Sending access**, restrita ao domínio acima; nome `supabase-homologacao` |
Avise: "Resend verificado".

## 2. Supabase (projeto criaflow-demo)
| Passo | Onde | O quê |
|---|---|---|
| 2.1 | Authentication → Emails → SMTP Settings → Enable custom SMTP | Host `smtp.resend.com` · Port `465` · Username `resend` · Password = chave do passo 1.4 · Sender `nao-responda@mail.<seu-domínio>` · Sender name `Zellon AI` |
| 2.2 | Authentication → URL Configuration | Site URL `https://criaflow-demo.vercel.app` · Redirect URLs: `https://criaflow-demo.vercel.app/auth/confirm**` |
| 2.3 | Authentication → Emails → Templates (Confirm signup e Reset password) | trocar o link por `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=signup` (cadastro) e `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password` (recuperação) |
| 2.4 | Authentication → Rate Limits | e-mails por hora: mantenha baixo na beta (ex.: 30) |
| 2.5 | Project Settings → API Keys | copie a **service_role** (ou secret key) — usada só no passo 4.1 |
Não faça: ligar "Leaked password protection" (exige plano Pro) nem mudar outras políticas.
Avise: "SMTP configurado".

## 3. Asaas Sandbox
| Passo | Onde | O quê |
|---|---|---|
| 3.1 | sandbox.asaas.com → Integrações → Chaves de API | gere a chave do Sandbox (começa com `$aact_hmlg_`) |
| 3.2 | Integrações → Webhooks → Adicionar | URL `https://criaflow-demo.vercel.app/api/billing/asaas/webhook` · Versão API v3 · Envio **sequencial** · Token de autenticação = **o mesmo valor** já salvo na Vercel em `ASAAS_WEBHOOK_TOKEN` (se não tiver o valor, gere um novo de 32+ caracteres e troque nos dois lugares) · Eventos: todos de **Cobranças** (`PAYMENT_*`) e **Assinaturas** (`SUBSCRIPTION_*`) |
| 3.3 | Minha conta | não cadastre cartão real nem conta bancária no Sandbox |
Avise: "Asaas Sandbox pronto".

## 4. Vercel (projeto criaflow-demo → Settings → Environment Variables → Production)
| Variável | Valor |
|---|---|
| `ASAAS_API_KEY` | chave do passo 3.1 (Sandbox) |
| `SUPABASE_SERVICE_ROLE_KEY` | chave do passo 2.5 (**do criaflow-demo**, nunca da produção). Formato recomendado: **`sb_secret_…`** (Project Settings → API Keys → Secret keys); o JWT legado `eyJ…` também funciona. Comprovado em 27/12 com `@supabase/supabase-js` 2.119.0 (versão do app): Auth admin, funções `billing_*` (service_role) e tabelas internas OK nos dois formatos |
| `ASAAS_WEBHOOK_TOKEN` | já existe como *Sensitive* (ilegível, inclusive para o dono). Para cadastrar o webhook (passo 3.2), **substituir** por um valor novo de 40+ letras/números, guardado pelo proprietário e colado no Asaas; o app recusa token com menos de 32 caracteres |
| `BILLING_RECONCILE_TOKEN` e `CRON_SECRET` | **homologação: já criados** (aleatórios, tipo sensitive). Produção: gerar novos (32+ caracteres); `CRON_SECRET` autentica a conciliação diária do agendador da Vercel |
Não crie `ASAAS_ALLOW_LIVE`, `BILLING_ALLOW_LIVE`, `STORAGE_DRIVER`, `NEXT_PUBLIC_STORAGE_DRIVER` nem `S3_*` agora.
Depois: Deployments → último → Redeploy (ou me peça; eu publico com `ZELLON_LANDING_V5=1`).
Avise: "chaves criadas".

## 5. O que eu valido em seguida (sem cobrança real)
Convite → cadastro → e-mail de confirmação → onboarding; recuperação de senha; checkout Asaas Sandbox (Pix, boleto,
cartão de teste), webhook real, ativação, renovação, inadimplência, estorno, cancelamento, conciliação; planos
R$ 99,90 mensal (anual suspenso). Convites da beta: eu cadastro os e-mails que você me passar (lista sem dados além do e-mail).

## 6. Cloudflare R2 (só quando decidir contratar; detalhes em `docs/R2_VALIDACAO_REAL.md`)
| Passo | O quê |
|---|---|
| 6.1 | Cloudflare → R2 → ativar (pede meio de pagamento) → bucket `zellon-homolog` (localização automática, privado) |
| 6.2 | CORS do bucket: JSON da seção "CORS" de `R2_VALIDACAO_REAL.md` (origem `https://criaflow-demo.vercel.app`, `ExposeHeaders: ["ETag"]`) |
| 6.3 | Lifecycle: abortar multipart incompleto após 2 dias; **nenhuma** regra de expiração |
| 6.4 | R2 → Manage API Tokens → Object Read & Write, **só esse bucket**, validade 90 dias |
| 6.5 | Vercel: `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION=auto`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`; Supabase → Edge Functions → Secrets (worker-tick): as mesmas 5. **Sem** ligar o driver |
Avise: "R2 criado". Eu rodo os 6 testes de aceite e só então peço autorização para ligar o driver e migrar.

## 7. Produção (depois do GO, projeto `reelsflow` / Supabase da produção)
Repetir 1–4 com valores **novos**: chave Asaas de **produção** (conta aprovada, CNPJ, NFS-e), `ASAAS_ALLOW_LIVE=1`,
novo `ASAAS_WEBHOOK_TOKEN`, webhook apontando para o domínio de produção, SMTP com o domínio de produção, Site URL de
produção, `SUPABASE_SERVICE_ROLE_KEY` da produção. Nunca copiar segredos da homologação. Stripe Live continua desligada.
