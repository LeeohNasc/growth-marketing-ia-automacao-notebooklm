# Zellon AI V1.0 Brasil: checklist definitivo de lançamento

Estado em 27/12/2026, 23:10 UTC. Homologação: criaflow-demo.vercel.app (`dpl_5wd8vdg9…`). Editores congelados.
Legenda: ✅ validado com evidência · ⛔ bloqueado (depende do responsável) · ⏳ aguardando etapa anterior.

## 1. Jornada do novo cliente (homologação, conta de teste `cliente.v1.jornada@example.com`)
| Etapa | Situação | Evidência |
|---|---|---|
| Cadastro pelo site | ⛔ | O site mostra "O envio de e-mails está indisponível agora". Causa: o SMTP usa o remetente de teste `onboarding@resend.dev`, que só entrega ao dono da conta Resend. Falha limpa: nenhuma conta órfã. |
| Confirmação de e-mail | ⛔ | Os links apontam para `http://localhost:3000` porque a Site URL do Auth não está configurada (e-mail real de 26/12). |
| Recuperação de senha | ⛔ | Mesma causa do item anterior. O e-mail chega ao dono da conta, mas o link leva a localhost. |
| Login | ✅ | Conta criada direto no banco só para pular o e-mail; login pelo site OK. |
| Criação automática do workspace | ✅ | Onboarding com fuso America/Sao_Paulo pré-selecionado; dono = cliente; plano Starter ativo, 10 GB e 200 vídeos. |
| Isolamento | ✅ | Como o usuário: 1 workspace visível; 0 mídias, projetos e arquivos de outros; outros workspaces respondem 404; tentativa de autoupgrade de plano recusada (42501). |
| Armazenamento individual | ✅ | 2 vídeos enviados para `workspace_id/…`, prontos em menos de 1 min. |
| Edição + exportação | ✅ | Tela Dividida: escolha na Biblioteca, salvamento "Salvo", MP4 H.264 1080×1920 + AAC em 8 s, bloqueio de duplicidade ativo. |
| Limite por arquivo (50 MB) | ✅ | Site recusa 51 MB ("Arquivo maior que o limite de 50 MB"); servidor também recusa (22023) |
| Cota de armazenamento do workspace | ✅ | Como o usuário: 4×49 MB aceitos, o 5º recusado (`plan limit: infra_storage_workspace`; limite beta de 200 MB); transação abortada |
| Envio em workspace alheio | ✅ | `begin_media_upload` em outro workspace recusado (42501) |
| Controle de consumo | ✅ | Página de cobrança: "3 de 200" vídeos, "1,2 MB de 200 MB" (limite beta). |
| Assinatura: checkout | ✅ | Cliente `cus_000010588536` e assinatura `sub_jkhdqrmwodzlzkae` no Sandbox; fatura aberta. |
| Assinatura: webhook | ✅ | SUBSCRIPTION_CREATED, PAYMENT_CREATED e PAYMENT_CHECKOUT_VIEWED recebidos com token, processados e vinculados ao workspace. |
| Assinatura: plano só após pagamento | ✅ | `provider_status=incomplete`; plano segue Starter; a página mostra "Pagamento pendente". |
| Sem assinatura duplicada | ✅ | Novo clique em "Ir para o pagamento" reutiliza a mesma fatura (1 checkout, 1 assinatura). |
| Pagamento confirmado → plano liberado | ⛔ | A página de pagamento do Asaas tem reCAPTCHA; a automação não confirma, de propósito. |
| Cancelamento | ⏳ | Só aparece com assinatura paga. |
| Estorno | ⏳ | Feito no painel do Asaas (o app não estorna); conferir o webhook PAYMENT_REFUNDED. |
| Conciliação | ⏳ | Rotina diária `/api/billing/reconcile`; conferir após o pagamento. |
| Cloudflare R2 | ⛔ | Exige conta Cloudflare com meio de pagamento (o plano gratuito tem 10 GB). Código pronto; hoje o armazenamento é o Supabase (limite beta de 200 MB por workspace). |

## 1.1 Defeito D1: checkout abandonado (CORRIGIDO na homologação, rodada 21)
- **Problema:** quem desistia do pagamento continuava com a assinatura ativa no Asaas e recebia uma cobrança por mês.
- **Correção:**
  - A conciliação diária (09:23 UTC) relê assinatura e cobranças no Asaas.
  - Remove só as assinaturas sem nenhum pagamento confirmado, em análise ou estornado, e cujo prazo da 1ª cobrança passou: PIX/cartão no vencimento + 1 dia; boleto + 3 dias úteis de compensação + 1 dia.
  - Há uma reserva no banco contra duas execuções simultâneas. Se o pagamento for confirmado durante a remoção, o caso é registrado como conflito e o período pago é mantido.
  - Cada ação vai para a auditoria (`billing.checkout_abandoned`, `…_conflict_paid`, `…_error`). O cliente pode contratar de novo sem duplicidade.
- **Chave:** `ASAAS_ABANDON_CANCEL`. Ausente = simulação (só conta); `1` = remove; `0` = desliga. **Homologação: simulação**, para preservar a fatura de teste aberta.
- **Validação no Sandbox real (pendente):** fatura controlada `sub_g7o6i35r5d94ihzn` (workspace de regressão), deixada sem pagamento de propósito. Depois que a fatura de teste for paga, ativa-se `ASAAS_ABANDON_CANCEL=1` e a conciliação seguinte deve removê-la.
- **Reversão:** app anterior `dpl_5wd8vdg9fTJ64LF66D5EYtsyYPvC` + `supabase/rollback/20270109_rollback_migration_63.sql`.

## 2. Antes da produção (além do item 1)
- [ ] Domínio próprio verificado no Resend (SPF/DKIM) e remetente `nao-responda@<domínio>` no SMTP do Supabase de **produção**.
- [ ] Site URL e Redirect URLs da **produção** apontando para o domínio final.
- [ ] Modelos de e-mail do Auth em português (ver anexo).
- [ ] Conta Asaas de **produção** em nome da empresa (CNPJ): a fatura exibe nome, CPF e e-mail do titular da conta.
- [ ] Chave Asaas de produção e token do webhook salvos só na Vercel de produção.
- [ ] Plano `teste_homolog` e gatilhos de guarda **inexistentes** na produção (são só da homologação).
- [ ] Migrations 54–62 aplicadas na produção com backup, na ordem, com os mesmos testes.
- [ ] Decisão de armazenamento: R2 (custo) ou teto beta de 200 MB por workspace.
- [ ] Autorização final do responsável.

## Anexo: modelos de e-mail em português (Supabase → Authentication → Emails)
**Confirm signup.** Assunto: `Confirme seu cadastro no Zellon AI`
```html
<h2>Confirme seu e-mail</h2><p>Clique no botão para ativar sua conta no Zellon AI.</p>
<p><a href="{{ .ConfirmationURL }}">Confirmar e-mail</a></p><p>Se você não criou esta conta, ignore este e-mail.</p>
```
**Reset password.** Assunto: `Redefinir sua senha do Zellon AI`
```html
<h2>Redefinir senha</h2><p>Recebemos um pedido para trocar sua senha. O link vale por 1 hora.</p>
<p><a href="{{ .ConfirmationURL }}">Criar nova senha</a></p><p>Se não foi você, ignore este e-mail; sua senha não muda.</p>
```

## Itens de teste a limpar depois da validação (homologação)
- Usuário `68e13338-240f-4f6b-80ff-7da8b1cda828`, workspace `eb14b02a-f6eb-45d7-9a47-b27a7a5c969a` (2 mídias + 1 render + 1 Tela Dividida).
- Convites beta `cliente.v1.jornada@example.com` e o alias `+zellonv1` do e-mail do responsável.
- Assinatura Sandbox `sub_jkhdqrmwodzlzkae`: cancelar.
- Guarda `backup_plano_teste.guarda_teste_homolog()`: restaurar o original (md5 `b5408e70…`; hoje `9917754b…`, com o workspace da jornada autorizado).

## Decisão
**NO-GO** para lançamento comercial. **GO** para homologação. Bloqueios: e-mail (domínio + Site URL), pagamento confirmado → cancelamento/estorno, autorização de produção.
