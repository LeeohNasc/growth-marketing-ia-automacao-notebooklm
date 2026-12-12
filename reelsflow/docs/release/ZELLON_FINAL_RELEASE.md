# Zellon AI — Release final (sprint de lançamento, 12 a 14/12/2026)

Documento central. O histórico das fases anteriores (redesign, Fases 9 e 9.1, sprint final) está em `docs/ZELLON_RELEASE_14_DEZ.md`.

| | |
|---|---|
| Branch | `claude/zellon-redesign` (PR #35, rascunho) |
| Homologação | https://criaflow-demo.vercel.app (Supabase `oejdfucnvrsusdbjkfmm`, 35 migrations, `worker-tick` v8) |
| Produção | `reelsflow` / `mxeazufhstmdvpvhfjhw`, **não alterada**: 13 migrations, deploy de 01/12 |
| Decisão em 12/12 | **NO-GO** (`GO_NO_GO.md`) |

## 1. Documentos

| Arquivo | Conteúdo |
|---|---|
| `GO_NO_GO.md` | critérios, decisão e caminho mínimo |
| `TEST_RESULTS.md` | todos os testes, com ambiente, commit, data, comando e limitação |
| `STRIPE_VALIDATION.md` | Stripe Sandbox real e auditoria de Live Mode |
| `SECURITY_AUDIT.md` | isolamento, advisors e achados S1–S6 |
| `BACKUP_RESTORE.md` | backup e restauração comprovados localmente; produção pendente |
| `PRODUCTION_CHECKLIST.md` | estado da produção, variáveis, segredos e sequência da janela |
| `ROLLBACK_PLAN.md` | gatilhos e passos de reversão (banco, funções, app, Stripe) |
| `ACOES_DO_RESPONSAVEL.md` | **lista única** do que depende do responsável |

## 2. Pendências classificadas (12/12)

| Prioridade | Item | Tipo | Dono |
|---|---|---|---|
| **P0** | Conta Stripe não ativada (`charges_enabled=false`) | comercial | responsável (A1) |
| **P0** | Catálogo incoerente: Pro mais barato que Business, mas acima dele no app. Sem anual, sem USD/EUR | comercial | responsável (A2) |
| **P0** | Termos e privacidade com marcadores "[a definir]"; sem e-mail de contato | jurídico | responsável (A4) |
| **P0** | Backup da produção não comprovado | operação | responsável (A5) |
| **P0** | SMTP próprio ausente; recuperação de senha não testada com e-mail real | operação | responsável (A7) |
| **P1** | Pagamento digitado no Checkout hospedado e portal ainda não validados na homologação pública (o código já passou na Sandbox real) | validação | responsável (B1/B2), depois eu |
| **P1** | S1: segredo de bypass da Vercel na URL do webhook antigo da Stripe | segurança | responsável (B2/B3) |
| **P1** | S4: produção no plano Free; teto de cerca de 94 req/s; 7,8% de erro com 25 usuários | infra | responsável (A6) |
| **P1** | Marca "ReelsFlow" no Checkout e nos produtos da Stripe | comercial | responsável (A3) |
| **P1** | `zernio-connect` não implantada; publicação real não validada | integração | autorização (B4, C2) |
| P2 | S6: assinatura duplicada é cobrada e não reembolsada automaticamente | cobrança | operação manual; correção depois do lançamento |
| P2 | S2: limite de exportação sem HMAC; S3: proteção contra senha vazada desligada | segurança | depois do lançamento / painel |
| P2 | Sem versão em inglês; Checkout sempre em BRL | produto | decisão (fora do escopo "sem novas funcionalidades") |
| P3 | S5: funções `delete-account` e `meta-data-deletion` diferem só no comentário | — | opcional na janela |

**Código: nenhum P0/P1 aberto.** Todos os P0/P1 restantes são de configuração, decisão comercial, infraestrutura ou autorização.

## 3. Prontidão (critério declarado)

Prontidão = critérios do `GO_NO_GO.md` atendidos. **SIM** vale 1, **PARCIAL** vale 0,5, **NÃO** e **INCONCLUSIVO** valem 0. São 13 critérios.

| Critério | Peso |
|---|---|
| SIM: 2, 6, 9 | 3 × 1 = 3,0 |
| PARCIAL: 3, 4, 8, 10 | 4 × 0,5 = 2,0 |
| NÃO / INCONCLUSIVO: 1, 5, 7, 11, 12, 13 | 0 |
| **Total** | **5,0 / 13 ≈ 38%** |

Leitura por frente:

| Frente | Prontidão | Motivo |
|---|---|---|
| Código e testes | alta | CI verde, 243/243, E2E 25/25, Sandbox 20/20 cenários, isolamento 18/18 |
| Configuração e decisão comercial | baixa | |

O número **não** mede qualidade de código. Mede o que falta para vender com segurança.

## 4. Próximos passos

| Data | Ação |
|---|---|
| **12/12** | Ações A1–A7 e B1–B3 do responsável (as que dependem de terceiros, iniciar já) |
| **13/12** | Eu: repetir as compras e o portal na homologação pública; nova rodada de regressão; *release candidate*; *freeze*. GO/NO-GO às 18h. |
| **14/12** | Só com autorização escrita: backup → migrations 19–35 → funções → deploy → smoke → monitoramento (`PRODUCTION_CHECKLIST.md`) |
