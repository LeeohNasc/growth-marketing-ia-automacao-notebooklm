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

## 1.1 Defeito encontrado na validação (correção depende de autorização, porque o código está congelado)
**D1: checkout abandonado não é cancelado no Asaas.**
- **Fato:** a assinatura `sub_jkhdqrmwodzlzkae` nunca foi paga. Mesmo assim, em 27/12 23:56 o Asaas gerou a fatura de 27/01 (`pay_0_ptqv3o6xix1ad2`, webhook PAYMENT_CREATED).
- **Causa:** o app só remove a assinatura pendente quando o cliente tenta outro checkout (`replace`). `billing_asaas_reconcile_candidates` apenas sincroniza; ninguém expira o checkout vencido (`expires_at` de 24 h).
- **Efeito:** quem desiste continua recebendo cobranças mensais e lembretes do Asaas (`notificationDisabled: false`). Só há cobrança se pagar, mas isso gera reclamação, desgaste de reputação e faturas órfãs.
- **Correção proposta:** na conciliação diária, remover no Asaas (`deleteSubscription`) as assinaturas com checkout `open` vencido e sem nenhum pagamento confirmado, marcar o checkout como `expired` e registrar em auditoria. Inclui teste unitário e um teste no Sandbox com esta mesma assinatura. Não muda planos, preços nem fluxo de pagamento.
- **Contorno até lá:** cancelar manualmente no painel do Asaas as assinaturas pendentes com mais de 24 h.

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
