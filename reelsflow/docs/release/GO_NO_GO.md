# Zellon AI — Decisão GO/NO-GO (lançamento comercial de 14/12/2026)

- **Atualização 14/12 (RC1, `09e90c2`)**: homologação **GO**; beta fechado de 5 usuários **GO condicional**; produção comercial **NO-GO**. Fundamentos em `ZELLON_V4_1_RC1.md` §7.
- Avaliação: 12/12/2026, commit `dd738d9` + documentação.
- Reavaliar em 13/12, depois das ações B, e de novo antes da janela de 14/12.

## Decisão: **NO-GO**

O código de cobrança, isolamento e publicação passou nos testes que este ambiente permite. Faltam 4 tipos de coisa:
- **validação na homologação pública**: B1/B2;
- **configuração comercial**: conta Stripe não ativada, catálogo incoerente, textos jurídicos com marcadores;
- **infraestrutura da produção**: backup não comprovado, plano Free, SMTP;
- **sua autorização explícita**.

Vários desses itens dependem de terceiros (ativação Stripe, assessoria jurídica, domínio de e-mail). Fechá-los até 14/12 é **incerto**.

## Critérios

| # | Critério | Situação | Evidência | Falta |
|---|---|---|---|---|
| 1 | Zero P0/P1 abertos | **NÃO** | `ZELLON_FINAL_RELEASE.md` §2 | A1–A7, S1, S4 |
| 2 | CI verde | **SIM** | `verify` sucesso em `dd738d9` | reconfirmar no commit final |
| 3 | Stripe Sandbox real validada | **PARCIAL** | `STRIPE_VALIDATION.md`: 20/20 cenários na pilha local (portal parcial) com API e webhooks reais | cartão digitado no Checkout hospedado e portal, na homologação pública (B1, B2); planos anuais (A2) |
| 4 | Auth, cadastro, login e recuperação | **PARCIAL** | cadastro → confirmação → onboarding (pilha local); login 6/6 (H) | recuperação de senha com e-mail real (A7) |
| 5 | SMTP | **NÃO** | o Supabase usa o envio padrão (limitado) | A7 |
| 6 | Isolamento entre clientes | **SIM** | 6/6 + 18/18 bloqueios (H) | — |
| 7 | Backup restaurável da produção | **NÃO** | procedimento comprovado localmente | A5 (`.evidencia.txt` "COMPROVADA") |
| 8 | Integração social principal | **PARCIAL** | conexão Zernio real (leitura) validada; publicação simulada validada | publicação real (B4); `zernio-connect` não implantada (C2) |
| 9 | Migrations e rollback | **SIM (pronto, não aplicado)** | 1→40→19→40 idêntico; `apply-pending.sh` 22/22, reexecução 0 (14/12) | autorização (C2) |
| 10 | Monitoramento | **PARCIAL** | alertas operacionais, vigia do worker, conciliação | agendador do `/api/billing/reconcile` em produção (C1) |
| 11 | Configuração comercial (preços, marca, termos, suporte, idioma) | **NÃO** | catálogo incoerente; marca ReelsFlow na Stripe; termos com "[a definir]"; sem e-mail de suporte; só PT-BR | A2, A3, A4 |
| 12 | Capacidade | **INCONCLUSIVO** | 10 usuários sem erro; 25 com 7,8% de erro; teto de cerca de 94 req/s (Free) | A6. Não declarar capacidade para 100 clientes |
| 13 | Autorização explícita | **NÃO** | — | C2, C3 |

## Caminho mínimo para mudar para GO

1. **A1, A2, A3**: Stripe ativada, catálogo decidido e cadastrado, marca Zellon AI.
2. **A4**: textos jurídicos sem marcadores e com e-mail de contato.
3. **A5, A6, A7**: backup comprovado, plano do Supabase e SMTP com recuperação testada.
4. **B1, B2, B3**: eu repito na homologação pública as compras e o portal, com cartão digitado no Checkout. O S1 fica fechado.
5. **B4**: uma publicação real autorizada, ou aceite formal de lançar sem publicação real validada.
6. **C1–C3**: variáveis de produção, autorização escrita para migrations, funções e deploy, e GO final.

## Alternativa de menor risco (recomendada se 1–3 não fecharem até 13/12)

**Lançamento controlado sem cobrança automática:**
- implantar a versão nova com billing desligado em produção, sem `STRIPE_SECRET_KEY` e sem `BILLING_ALLOW_LIVE`;
- abrir só o Starter gratuito para poucos clientes convidados;
- começar a cobrança quando 1–3 estiverem fechados.

Isso também exige backup (A5), SMTP (A7), termos sem promessa de cobrança e a sua autorização.

O trade-off:
- **ganho:** uso real e aprendizado;
- **custo:** zero receita no período;
- **risco:** clientes em plano Free do Supabase.
