# Custos 2027: arquitetura A (consolidado para aprovação)
Preços lidos nas páginas oficiais em **28/12/2026**. Câmbio, impostos e IOF são **hipóteses**: confirmar com o contador.
Recalcular com `python3 -I scripts/finance/infra_2027.py`.

## 1. Preços confirmados
| Fornecedor | Franquia incluída | Excedente | Fonte |
|---|---|---|---|
| **Supabase Pro** | US$ 25/mês por organização, com US$ 10 de compute (1 projeto Micro). Inclui 8 GB de banco/projeto, 100 GB de arquivos, 250 GB de egress, 100 mil MAU, 2 mi de invocações de função, backup diário com 7 dias | Disco US$ 0,125/GB; arquivos US$ 0,0213/GB; egress US$ 0,09/GB; MAU US$ 0,00325; função US$ 2/mi; 2º projeto Micro +US$ 10; PITR US$ 100/mês | supabase.com/pricing |
| Supabase **Spend Cap** | Ligado por padrão: bloqueia o excedente em vez de cobrar | Não cobre compute, PITR nem domínio próprio | docs/cost-control |
| Supabase Free | 2 projetos ativos, 500 MB de banco, 1 GB de arquivos; **pausa após 1 semana sem uso** | Não compra excedente | supabase.com/pricing |
| **Vercel Pro** | US$ 20/mês por membro, com US$ 20 de crédito de uso. CDN de taxa fixa: 1 mi de requisições e 1 TB de transferência | Invocação US$ 0,60/mi; CPU ativa a partir de US$ 0,128/h | vercel.com/pricing |
| Vercel **Spend Management** | Orçamento padrão de US$ 200 com avisos em 50/75/100%; **pausa automática opcional** (o site responde 503 quando pausado) | — | docs/spend-management |
| **Cloudflare R2** | 10 GB-mês grátis; 1 mi de operações classe A e 10 mi de classe B; **egress grátis** | **US$ 0,0185/GB-mês para assinaturas novas a partir de 01/01/2027** (hoje US$ 0,015; quem assinar antes paga 0,015 até 15/03/2027); classe A US$ 4,50/mi; classe B US$ 0,36/mi | developers.cloudflare.com/r2/pricing e changelog 08/12/2026 |
| **Resend** | Free: 3.000 e-mails/mês, **100 por dia**, 3 domínios | Pro: US$ 20 por 50 mil/mês; excedente US$ 0,90 por mil (só se ativado) | resend.com/pricing |
| **Asaas PJ** | Sem mensalidade nem adesão | Pix/boleto R$ 0,99 (promocional) a R$ 1,99; cartão a partir de 1,99% + R$ 0,49 nos 3 primeiros meses (taxa regular não publicada: modelo usa 3,49% + R$ 0,49); **cartão recebido em D+32**; antecipação a partir de 1,25%/mês; NFS-e R$ 0,49 | asaas.com/precos-e-taxas, /cobranca-cartao |
| **Groq** | — | whisper-large-v3-turbo US$ 0,04/h (mínimo 10 s); gpt-oss-20b US$ 0,17/0,36 e gpt-oss-120b US$ 0,33/0,71 por milhão de tokens (entrada/saída) | console.groq.com/docs/models |
| **Zernio** (TikTok/YouTube) | 2 contas grátis | 3–10: US$ 6/conta; 11–100: US$ 3; 101+: US$ 1. O plano limita 1 conta por rede, então no máximo 2 contas Zernio por cliente | zernio.com/pricing |
| Domínio .com.br | — | cerca de R$ 40/ano (**confirmar no registro.br**) | — |

**Divergência registrada:** a página da Supabase diz "projetos adicionais a partir de US$ 10" e, em outro trecho, que um projeto só de banco em Micro "custa US$ 25". Conferir na tela de cobrança antes de criar um 2º projeto pago.

## 2. Desenho econômico (homologação × produção)
- **Produção:** nova organização Supabase **Pro**, com 1 projeto Micro coberto pelo crédito. Custo: **US$ 25**.
- **Homologação:** continua na organização **Free** atual. Custo: **US$ 0**. Risco aceito: pausa após 1 semana sem uso (reativável no painel).
  - Alternativa: homologação na organização Pro, por +US$ 10/mês.
- **Vercel:** 1 time Pro (US$ 20, 1 membro). Produção e homologação ficam como projetos do mesmo time, sem custo por projeto.
- **R2:** um bucket de produção e um de homologação, privados, com URLs assinadas. A homologação cabe nos 10 GB grátis.
- **Resend:** Free, com o domínio próprio verificado. Passar para Pro (US$ 20) quando os envios chegarem a ~70/dia.
- **Asaas:** conta PJ. Sandbox para homologação, produção só com `ASAAS_ALLOW_LIVE=1`.

## 3. Custo consolidado mensal
| Item | Fase 1 (até ~300 clientes) | Fase 2 (~1.000) | Fase 3 (~10.000) |
|---|---|---|---|
| Supabase | US$ 25 | US$ 75 (compute Medium) | ~US$ 425 (compute XL, estimativa) |
| Vercel | US$ 20 | ~US$ 40 | ~US$ 150 (estimativa) |
| Resend | US$ 0 | US$ 20 | ~US$ 90 |
| R2 | US$ 0–2 | ~US$ 150 (perfil médio, 8 GB/cliente) | ~US$ 1.500 |
| Zernio | depende das contas conectadas: US$ 3–4 por cliente que conecta TikTok + YouTube | ~US$ 2.200 | ~US$ 20.000 |
| Groq (IA + transcrição) | ~US$ 0,26 por cliente médio | ~US$ 260 | ~US$ 2.600 |
| Domínio | ~R$ 40/ano | — | — |
| **Fixo para começar** | **US$ 45/mês (~R$ 250 a R$ 5,50/US$)** + domínio | | |

Variável por cobrança (Asaas): ~R$ 2,08 nos 3 primeiros meses e ~R$ 3,27 depois (hipótese), por R$ 99,90.

## 4. Proteção contra gastos inesperados
| Camada | Proteção | Estado |
|---|---|---|
| Supabase | Spend Cap ligado (excedente bloqueado, não cobrado); compute fixo | ligar ao contratar (padrão) |
| Vercel | Orçamento de uso **US$ 10** com aviso. Pausa automática em **US$ 50** (prefiro avisar antes de pausar, porque a pausa derruba o site) | configurar ao contratar |
| R2 | **Teto no próprio app** (`infra_settings.global_storage_bytes`, por workspace e 50 MB por arquivo), mais limite de links por minuto. Sem limite de gasto confirmado na Cloudflare: o teto do app é a proteção real. Começar com 100 GB globais, no máximo ~US$ 1,85/mês | código pronto (mig 56); ajustar o teto por fase |
| Groq | Créditos de IA por plano (300/mês) e minutos de processamento (300/mês) já aplicados pelo app | ativo |
| Zernio | 1 conta por rede por cliente (limite do plano) | ativo |
| Resend Free | Teto rígido de 100/dia, sem cobrança | ativo |
| Asaas | Proteção de cobrança dupla (D4) e limpeza de abandonados (D1) | homologado |

**Gatilhos para mudar de fase** (revisão mensal):
- banco acima de 6 GB ou CPU sustentada acima de 70%: subir o compute;
- e-mails acima de 70/dia: Resend Pro;
- crédito Vercel acima de 80%: revisar;
- armazenamento acima de 80% do teto: ampliar o teto do R2 (custo previsível).

## 5. Resultado do modelo
## Fixo mensal por fase (US$)

| Clientes | Supabase | Compute extra | Vercel | Resend | Total | Por cliente | Observação |
|---|---|---|---|---|---|---|---|
| 10 | 25 | 0 | 20 | 0 | 45 | 4.50 | Fase 1: Pro + Micro; Resend Free (100/dia) |
| 100 | 25 | 0 | 20 | 0 | 45 | 0.45 | Fase 1: mesma infraestrutura |
| 1000 | 25 | 50 | 40 | 20 | 135 | 0.14 | Fase 2: compute Medium (+50), Resend Pro, ~US$ 20 de uso Vercel |
| 10000 | 25 | 400 | 150 | 90 | 665 | 0.07 | Fase 3: compute XL (estimativa), réplica/IOPS a avaliar |

## Custo variável por cliente (US$/mês, 100 clientes)

| Perfil | R2 | Transcrição | IA | Zernio | Total |
|---|---|---|---|---|---|
| baixo | 0.04 | 0.04 | 0.06 | 3.18 | 3.31 |
| médio | 0.16 | 0.12 | 0.14 | 4.18 | 4.60 |
| máximo | 0.97 | 0.20 | 1.06 | 4.18 | 6.41 |

Taxa Asaas por cobrança de R$ 99.90 (40% cartão / 60% Pix-boleto + NFS-e): promo 3 meses R$ 2.08 · regular hipótese R$ 3.27

## Margem bruta (taxa Asaas regular-hipótese)

| Clientes | Perfil | Câmbio 5,5 + imposto 6% | Câmbio 7,0 + imposto 15,5% | Resultado mensal base (R$) |
|---|---|---|---|---|
| 10 | baixo | 37% | 13% | 370 |
| 10 | médio | 18% | -11% | 183 |
| 10 | máximo | 8% | -24% | 80 |
| 100 | baixo | 69% | 54% | 6,920 |
| 100 | médio | 62% | 45% | 6,188 |
| 100 | máximo | 52% | 31% | 5,160 |
| 1000 | baixo | 82% | 70% | 82,153 |
| 1000 | médio | 75% | 61% | 74,833 |
| 1000 | máximo | 65% | 48% | 64,549 |
| 10000 | baixo | 84% | 72% | 836,593 |
| 10000 | médio | 76% | 63% | 763,393 |
| 10000 | máximo | 66% | 50% | 660,553 |

Equilíbrio (fase 1, perfil médio, câmbio 7,0, imposto 15,5%): 14 clientes

Equilíbrio (fase 1, perfil máximo, câmbio 7,0, imposto 15,5%): 22 clientes

## 6. Leitura
- **Fato:** o fixo inicial é de US$ 45/mês. O R2 custa centavos por cliente.
- **Interpretação:** o maior custo variável é a **Zernio** (US$ 3–4 por cliente que conecta TikTok e YouTube), não o armazenamento.
- **Equilíbrio:** 14 clientes no perfil médio e 22 no máximo, no pior cenário (câmbio 7,0, imposto 15,5%).
- **Riscos de premissa:**
  - perfis de uso hipotéticos;
  - taxa regular de cartão do Asaas não publicada;
  - imposto depende do enquadramento (Fator R);
  - recebimento do cartão em D+32 afeta o caixa do 1º mês.
