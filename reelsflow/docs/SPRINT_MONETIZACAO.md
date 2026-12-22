# Sprint de monetização — Brazil first, global ready (atualizado 22/12/2026)

> Cotas comerciais **desligadas**, Stripe só em **modo de teste**, nenhum preço semeado em ambiente remoto, produção intocada.
> RC até **31/12/2026**. Lançamento comercial só depois de capacidade, margem e segurança validadas (ver `COST_MODEL.md`).

## Decisões incorporadas
| Tema | Decisão | Onde está |
|---|---|---|
| Mercado inicial | Brasil, pt-BR, BRL | `billing_markets.br` = ativo (mig 52) |
| Preço BR | R$ 99,90/mês · R$ 899,10/ano (25%) | a semear como preço de teste da versão `pro` v3 |
| Mercado futuro | US$ 20/mês · US$ 180/ano | `billing_markets.intl` = planejado (não vende) |
| Arquitetura | preço por {versão × intervalo × modo × mercado}; mesmos limites/recursos em qualquer moeda; sem câmbio dinâmico | mig 52 + teste `markets-beta.test.ts` |
| Idiomas | pt-BR padrão; en/es prontos | i18n existente |
| Fuso | configurável por workspace | `workspaces.default_timezone` (já existia) |
| Plano da beta | `pro` v3 **rascunho**: 50 GB, 300 min de transcrição, 300 créditos de IA | mig 52 (assentos/contas provisórios) |

## Fatos que mudam o plano
- **Pagamentos BR:** a documentação da Stripe informa que o **Pix Automático não está disponível para empresas sediadas
  no Brasil**; o **Boleto** é documentado para assinaturas. Cartão funciona. → Na Stripe, assinatura recorrente = cartão +
  boleto. Pix recorrente exigiria outro provedor (contratação: decisão sua). Pix avulso (ex.: anual à vista) depende de
  convite da Stripe. Confirmar com a Stripe antes de decidir.
- **Custo:** 50 GB e 300 min custam pouco (≈ US$ 1,24/cliente no teto); o risco é **tráfego de saída** e o **anual com
  câmbio alto** (margem negativa no perfil máximo). Detalhes em `COST_MODEL.md`.
- **Capacidade:** homologação em Supabase Free (1 GB total). 50 GB por cliente exige infraestrutura paga.

## M1–M4 revisados
| # | Entrega | Situação |
|---|---|---|
| M1 | Mercados + preço por moeda + versão `pro` v3 (50 GB/300 min/300 créditos) | **Feito localmente** (mig 52, 11 testes); aplicar na homologação depende de autorização |
| M2 | Preços de teste na Stripe (BRL mensal/anual) + checkout/portal de ponta a ponta com cartão e boleto de teste | Pendente: precisa da chave de teste da Stripe na homologação e da mig 52 lá |
| M3 | Tela de uso (armazenamento, IA, minutos) com aviso em 80% e bloqueio claro em 100% | Pendente (mecanismo de cotas pronto) |
| M4 | Cotas ligadas **só na homologação** + limite/monitoramento de egress | Pendente; egress entrou por causa do modelo de custos |

## Beta fechada brasileira (mig 52 + app)
| Requisito | Implementação | Situação |
|---|---|---|
| Cadastro por convite | portão **no banco** (vale p/ senha, link e OAuth); convite de equipe também libera; desligado por padrão | feito + testado |
| Controle de usuários autorizados | `beta_invites` (só servidor), revogação e validade | feito |
| Coleta de feedback | "Feedback e suporte" no menu da conta → `feedback` (RLS: só o próprio) | feito + testado no app |
| Monitoramento de erros | `client_errors` (sem serviço externo), máx. 10/aba e 60/h/usuário, sem query string | feito + testado no app |
| Custos por usuário, armazenamento e IA | `beta_metrics()` por workspace (sem dados pessoais), só servidor | feito |
| Ativação / uso / retenção | `beta_metrics`: ativado (vídeo + publicação), ativo em 7 dias, última atividade | feito (retenção por coorte: próxima) |
| Canal de suporte | tipo "Preciso de ajuda" + e-mail opcional `NEXT_PUBLIC_SUPPORT_EMAIL` | feito; endereço a definir |
| Funcionalidades experimentais | `workspace_beta_features` (só servidor concede; soma ao plano) | feito + testado |
| Validar cadastro → edição → exportação → publicação | fluxos da homologação já cobrem edição/exportação/agendamento; publicação real não é feita (regra) | publicação só simulada |

## Decisões pendentes (suas)
1. Autorizar a **migration 52 na homologação** (não destrutiva; reversão documentada no próprio arquivo).
2. **Infraestrutura** para oferecer 50 GB (Supabase pago ou armazenamento externo) — sem isso a beta precisa de teto baixo.
3. Pagamentos: **cartão + boleto na Stripe** (recomendado para a RC) ou provedor com Pix Automático (nova contratação).
4. Regime tributário e taxa Stripe confirmados (afetam ~10 p.p. de margem).
5. Assentos/contas sociais do plano único e política de egress (limite mensal ou cobrança extra).
6. E-mail de suporte e lista inicial de convidados.

## Riscos
- Prometer 50 GB sem infraestrutura contratada (jurídico/reputacional).
- Anual com preço travado e câmbio alto (margem negativa em uso máximo).
- Portão de convite revela se um e-mail tem convite (aceito durante a beta; não revela se a conta existe).
- Prazo: M2–M4 cabem até 31/12 se 1–3 vierem até ~26/12; produção fica fora da RC.

## Situação M1–M4 em 22/12 (madrugada)
| Critério | Evidência | Situação |
|---|---|---|
| Checkout mensal/anual, BRL, mercado br | homologação (banco, transação revertida): 9990 / 89910 BRL; moeda divergente recusada (22023) | ✅ no banco · ⛔ Stripe real |
| Webhooks autenticados e idempotentes, ativação, renovação, cancelamento, inadimplência (carência), portal | `billing-stripe.test.ts` + 43 testes de rotas (provedor simulado): assinatura/segredo/tolerância 300 s, mesmo evento 5× concorrente, fora de ordem, renovação, falha, carência, cancelamento, portal só owner/admin | ✅ simulado · ⛔ Stripe real |
| Renovação mensal das cotas | `quota_period` + testes de reserva/commit/expiração por período (`billing-catalog`) | ✅ |
| Tela de consumo | `billing/page.tsx` (`workspace_entitlements`), agora com tráfego de vídeos | ✅ local |
| Isolamento entre clientes | testes de quota, egress e entitlements (fora do workspace = recusado) | ✅ |
| Planos legados preservados | homologação: versões ativas starter1/pro1/agency1 intactas; pro v3 em rascunho | ✅ |
| Cartão e boleto (teste) | depende de chaves Stripe de teste na homologação; boleto exige conta Stripe BR; Pix Automático indisponível para conta BR | ⛔ bloqueado |
