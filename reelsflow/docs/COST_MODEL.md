# Modelo de custos — Brazil first (receita em BRL × fornecedores em USD)

Atualizado em 22/12/2026. Simulação reproduzível: `python3 scripts/finance/cost_model.py` (todos os parâmetros no topo
do arquivo, com a origem). **Nenhum valor externo foi confirmado com fornecedor ou contador**; o que é medido no projeto está
marcado como tal.

## Preços propostos
| Mercado | Mensal | Anual | Equivalente mensal | Desconto |
|---|---|---|---|---|
| Brasil (BRL) | R$ 99,90 | R$ 899,10 | R$ 74,93 | 25% (899,10 = 99,90 × 12 × 0,75 ✔) |
| Internacional futuro (USD) | US$ 20 | US$ 180 | US$ 15 | 25% ✔ |

Preço fixo por mercado (sem conversão cambial dinâmica), mesmos limites e recursos nas duas moedas — implementado na
migration 52 (`billing_markets`, preço por mercado, checkout resolve o mercado do workspace).

## Parâmetros
| Item | Valor usado | Situação |
|---|---|---|
| Transcrição (Groq whisper-large-v3-turbo) | US$ 0,04/hora de áudio | **medido** no projeto |
| IA de texto | US$ 0,0007/crédito médio · US$ 0,00353 pior (agente) | **medido** no projeto |
| Armazenamento | US$ 0,0213/GB acima de 100 GB (Supabase Pro) | página de preços; confirmar |
| Tráfego de saída (egress) | US$ 0,09/GB acima de 250 GB não-cacheado | página de preços; confirmar |
| Fixo de infraestrutura | US$ 45/mês (Supabase Pro US$ 25 + Vercel/worker ~US$ 20) | **estimativa**; plano Vercel e hospedagem do worker não confirmados |
| Taxa do cartão (Stripe BR) | 3,99% + R$ 0,39 | fonte de terceiros citando a Stripe; **confirmar** |
| Impostos sobre a receita | 6% (base) · 15,5% (estresse) | **ilustrativo**; depende do regime tributário — confirmar com contador |
| IOF sobre gasto em USD | 3,5% | **confirmar** alíquota vigente |
| Câmbio BRL/USD | 5,0 · 5,5 · 6,0 · 7,0 | cenários |

## Perfis de uso (por cliente/mês; hipóteses, sem dado real de clientes ainda)
| Perfil | Armazenado | Transcrição | Créditos IA | Egress |
|---|---|---|---|---|
| típico | 8 GB | 60 min | 80 | 6 GB |
| intenso | 25 GB | 180 min | 200 | 30 GB |
| máximo (teto do plano) | 50 GB | 300 min | 300 (pior custo) | 100 GB |

## Resultado (100 clientes no mesmo perfil, por cliente)
| Perfil | Custo variável US$ | Do qual egress | Armazenamento | Transcrição | IA |
|---|---|---|---|---|---|
| típico | 0,56 | 0,32 | 0,15 | 0,04 | 0,06 |
| intenso | 3,25 | 2,48 | 0,51 | 0,12 | 0,14 |
| máximo | 11,08 | **8,78** | 1,04 | 0,20 | 1,06 |

Margem (receita líquida de taxa e imposto − custo com IOF e rateio do fixo):
| Cenário | Mensal | Anual |
|---|---|---|
| típico, 100 clientes, câmbio 7,0, imposto estresse no anual | 92% | 88% |
| intenso, 50 clientes, câmbio 7,0 | 68% | 53% (estresse) |
| máximo, 100 clientes, câmbio 5,5, imposto base | 27% | −9% (estresse) |
| máximo, 100 clientes, câmbio 7,0, imposto base | 7% | −24% |
| máximo, 10 clientes, câmbio 7,0, imposto estresse | −21% | −61% (pior caso) |

Tabela completa: saída do script.

## Conclusões
1. **50 GB e 300 min são viáveis em custo direto** (≈ US$ 1,04 + US$ 0,20 por cliente no teto). O risco **não** está nesses
   dois números.
2. **O risco está no tráfego de saída**: um cliente que baixa/publica ~100 GB/mês custa ~US$ 8,78 só de egress e leva a
   margem a ~0 com câmbio alto. Sem um limite ou cache, o teto de 50 GB armazenados não limita o custo.
3. **O plano anual é o mais exposto**: receita ~25% menor, preço travado por 12 meses enquanto o câmbio varia.
4. **Escala mínima**: com 10 clientes o custo fixo pesa ~R$ 24–33 por cliente; abaixo de ~20 clientes pagantes o
   fixo domina.
5. **Sensibilidade cambial**: no perfil típico a margem quase não muda (custo é pequeno); nos perfis altos cada +R$ 1 no
   câmbio tira ~R$ 12 de margem por cliente.

## Recomendações antes do lançamento comercial
- Medir egress real por cliente na beta (`beta_metrics` + painel do Supabase) e definir **limite mensal de tráfego** ou
  servir downloads/publicações via URL assinada com cache; reavaliar o anual depois disso.
- Manter cotas de transcrição (300 min) e IA (300 créditos) ligadas desde o 1º pagante (mecanismo pronto, migration 46).
- Confirmar taxa Stripe BR, regime tributário e IOF — mudam a margem em até ~10 p.p.
- Revisar o modelo com 30 dias de dados reais da beta antes de abrir vendas.
- **Capacidade hoje**: o projeto da homologação é Supabase Free (1 GB total, 50 MB por arquivo). Oferecer 50 GB exige
  infraestrutura paga — decisão e contratação pendentes de autorização.

---

# Revisão 22/12/2026 (noite) — armazenamento alternativo, publicação e plano único

Mudanças em relação à tabela acima: (1) **publicação via Zernio** entrou no custo (antes ausente — maior item nos perfis
baixo/médio); (2) três fornecedores de armazenamento; (3) operações de leitura/escrita; (4) perfis renomeados para
baixo/médio/máximo; (5) escalas de 10, 100 e 1.000 clientes. Renderização = US$ 0 (exportação roda no navegador do cliente).
Comparação técnica completa: [`ARMAZENAMENTO_EGRESS.md`](ARMAZENAMENTO_EGRESS.md).

## Preços de fornecedores (páginas oficiais, consultadas em 22/12/2026)
| Item | Valor | Fonte |
|---|---|---|
| Supabase Storage | US$ 0,0213/GB-mês acima de 100 GB; egress não cacheado US$ 0,09/GB acima de 250 GB (cacheado US$ 0,03) | [supabase.com/pricing](https://supabase.com/pricing), [egress](https://supabase.com/docs/guides/platform/manage-your-usage/egress) |
| Cloudflare R2 | US$ 0,015/GB-mês (10 GB grátis); classe A US$ 4,50/milhão; classe B US$ 0,36/milhão; **egress grátis** | [R2 pricing](https://developers.cloudflare.com/r2/pricing) |
| Backblaze B2 | US$ 6,95/TB-mês; egress grátis até 3× o volume armazenado médio, depois US$ 0,01/GB | [B2 pricing](https://www.backblaze.com/cloud-storage/pricing) |
| bunny.net (CDN + storage) | storage US$ 0,01/GB (1 região); CDN América do Sul US$ 0,045/GB (página regional mostra valor diferente — **conflito não resolvido**) | [CDN](https://bunny.net/pricing/cdn/), [storage](https://bunny.net/pricing/storage/) |
| Zernio | 2 contas grátis; 3–10: US$ 6/conta; 11–100: US$ 3; 101+: US$ 1 (graduado, por conta conectada/mês) | [zernio.com/pricing](https://zernio.com/pricing) |

Premissas novas: Instagram e Facebook publicam pela **Graph API direta** (conectores já existentes no worker, custo US$ 0);
Zernio só para TikTok/YouTube (`zernio_accounts` = 1/2/2 por perfil). Cenário “tudo via Zernio”: `ZERNIO_ALL=1`.
Uma conta por rede social (plano único) ⇒ no máximo 4 contas por cliente.

## Resultado — Instagram/Facebook diretos, Zernio para TikTok/YouTube
### Custo por cliente (US$/mês, 100 clientes no mesmo perfil)

| Fornecedor | Perfil | Total | Armaz. | Egress | Operações | Transcrição | IA | Zernio | Fixo |
|---|---|---|---|---|---|---|---|---|---|
| Supabase Storage | baixo | 4.19 | 0.15 | 0.32 | 0.00 | 0.04 | 0.06 | 3.18 | 0.45 |
| Supabase Storage | médio | 7.88 | 0.51 | 2.48 | 0.00 | 0.12 | 0.14 | 4.18 | 0.45 |
| Supabase Storage | máximo | 15.71 | 1.04 | 8.78 | 0.00 | 0.20 | 1.06 | 4.18 | 0.45 |
| Cloudflare R2 | baixo | 3.85 | 0.12 | 0.00 | 0.00 | 0.04 | 0.06 | 3.18 | 0.45 |
| Cloudflare R2 | médio | 5.28 | 0.37 | 0.00 | 0.01 | 0.12 | 0.14 | 4.18 | 0.45 |
| Cloudflare R2 | máximo | 6.68 | 0.75 | 0.00 | 0.04 | 0.20 | 1.06 | 4.18 | 0.45 |
| Backblaze B2 | baixo | 3.78 | 0.05 | 0.00 | 0.00 | 0.04 | 0.06 | 3.18 | 0.45 |
| Backblaze B2 | médio | 5.06 | 0.17 | 0.00 | 0.00 | 0.12 | 0.14 | 4.18 | 0.45 |
| Backblaze B2 | máximo | 6.24 | 0.35 | 0.00 | 0.00 | 0.20 | 1.06 | 4.18 | 0.45 |

### Margem bruta — 1000 clientes (mensal / anual), câmbio 5,5 imposto base | câmbio 7,0 imposto estresse

| Fornecedor | Perfil | Mensal 5,5 base | Anual 5,5 base | Mensal 7,0 estresse | Anual 7,0 estresse |
|---|---|---|---|---|---|
| Supabase Storage | baixo | 87% | 83% | 81% | 75% |
| Supabase Storage | médio | 64% | 52% | 48% | 31% |
| Supabase Storage | máximo | 14% | -15% | -23% | -63% |
| Cloudflare R2 | baixo | 91% | 87% | 87% | 82% |
| Cloudflare R2 | médio | 81% | 75% | 74% | 65% |
| Cloudflare R2 | máximo | 73% | 64% | 61% | 48% |
| Backblaze B2 | baixo | 91% | 88% | 87% | 83% |
| Backblaze B2 | médio | 83% | 77% | 76% | 68% |
| Backblaze B2 | máximo | 75% | 67% | 65% | 54% |

### Margem bruta — 100 clientes (mensal / anual), câmbio 5,5 imposto base | câmbio 7,0 imposto estresse

| Fornecedor | Perfil | Mensal 5,5 base | Anual 5,5 base | Mensal 7,0 estresse | Anual 7,0 estresse |
|---|---|---|---|---|---|
| Supabase Storage | baixo | 73% | 65% | 62% | 50% |
| Supabase Storage | médio | 50% | 33% | 29% | 5% |
| Supabase Storage | máximo | 0% | -33% | -42% | -89% |
| Cloudflare R2 | baixo | 76% | 68% | 65% | 54% |
| Cloudflare R2 | médio | 66% | 55% | 52% | 37% |
| Cloudflare R2 | máximo | 58% | 44% | 40% | 20% |
| Backblaze B2 | baixo | 76% | 68% | 66% | 55% |
| Backblaze B2 | médio | 68% | 57% | 54% | 39% |
| Backblaze B2 | máximo | 60% | 47% | 44% | 25% |

### Margem bruta — 10 clientes (mensal / anual), câmbio 5,5 imposto base | câmbio 7,0 imposto estresse

| Fornecedor | Perfil | Mensal 5,5 base | Anual 5,5 base | Mensal 7,0 estresse | Anual 7,0 estresse |
|---|---|---|---|---|---|
| Supabase Storage | baixo | 40% | 21% | 15% | -13% |
| Supabase Storage | médio | 15% | -13% | -21% | -60% |
| Supabase Storage | máximo | -35% | -79% | -92% | -154% |
| Cloudflare R2 | baixo | 40% | 20% | 14% | -14% |
| Cloudflare R2 | médio | 18% | -9% | -17% | -55% |
| Cloudflare R2 | máximo | 9% | -21% | -30% | -72% |
| Backblaze B2 | baixo | 40% | 20% | 15% | -13% |
| Backblaze B2 | médio | 19% | -7% | -15% | -53% |
| Backblaze B2 | máximo | 12% | -17% | -26% | -67% |


### Cenário tudo via Zernio — 1.000 clientes
#### Margem bruta — 1000 clientes (mensal / anual), câmbio 5,5 imposto base | câmbio 7,0 imposto estresse

| Fornecedor | Perfil | Mensal 5,5 base | Anual 5,5 base | Mensal 7,0 estresse | Anual 7,0 estresse |
|---|---|---|---|---|---|
| Supabase Storage | baixo | 81% | 74% | 72% | 63% |
| Supabase Storage | médio | 57% | 43% | 39% | 19% |
| Supabase Storage | máximo | 1% | -31% | -41% | -87% |
| Cloudflare R2 | baixo | 84% | 79% | 78% | 70% |
| Cloudflare R2 | médio | 75% | 67% | 65% | 53% |
| Cloudflare R2 | máximo | 60% | 47% | 43% | 24% |
| Backblaze B2 | baixo | 85% | 80% | 78% | 71% |
| Backblaze B2 | médio | 76% | 69% | 67% | 56% |
| Backblaze B2 | máximo | 63% | 50% | 47% | 29% |

## Conclusões (substituem as anteriores onde divergem)
1. **Meta de 70% de margem bruta**: atingida nos perfis baixo e médio **somente** com armazenamento sem egress pago
   (R2 ou B2) + Instagram/Facebook diretos + escala (~1.000 clientes). Com 100 clientes, só o perfil baixo passa de 70%
   no mensal; com 10 clientes nenhum cenário passa (custo fixo + faixas caras do Zernio dominam).
2. **Supabase Storage é inviável para o perfil máximo** em qualquer escala (egress US$ 8,78/cliente). Com R2/B2 o perfil
   máximo fica em 58–75% no mensal (câmbio 5,5) — abaixo da meta no anual.
3. **Maior custo variável agora é a publicação (Zernio)**, não armazenamento: US$ 3–4/cliente com 100 clientes.
   Reduz com escala (faixa US$ 1) e com conectores diretos.
4. **Plano anual** fica 6–10 p.p. abaixo do mensal; no estresse (câmbio 7,0 + imposto 15,5%) o perfil médio anual
   só chega a 65–68% mesmo com R2/B2 a 1.000 clientes.
5. **As cotas de 50 GB / 300 min / 300 créditos não são o problema** (armazenamento+transcrição+IA ≈ US$ 1–2 no teto).
   O que torna o perfil máximo insustentável é tráfego e publicação.

## Recomendações (antes de mudar cotas)
1. **Não reduzir 50 GB/300 min/300 créditos agora.** Primeiro: (a) adotar R2 ou B2 para vídeos (adaptador S3 pronto,
   sem contratação feita); (b) publicar Instagram/Facebook pela Graph API direta; (c) ligar o **limite de tráfego**
   (`egress_bytes_month`, migration 53) com valor a definir após medição — sugestão provisória para discussão:
   3× o armazenamento contratado (150 GB/mês), coerente com a política de egress grátis do B2.
2. Se a beta mostrar perfil médio/máximo como maioria: considerar anual com desconto de 20% (em vez de 25%) ou
   preço anual travado por mercado com revisão cambial — **decisão comercial sua**.
3. Confirmar com fornecedores/contador: taxa Stripe BR, regime tributário, IOF, plano Vercel/worker, faixa do Zernio
   acima de 2.000 contas.

# Revisão 23/12/2026 — custos confirmados, cenários 10–1.000 e caminho para 70%

## O que mudou
| Item | Valor | Status |
|---|---|---|
| Cartão nacional (Stripe BR) | 3,99% + R$ 0,39 | **Confirmado** em [stripe.com/br/pricing](https://stripe.com/br/pricing) (23/12) |
| **Stripe Billing (assinaturas)** | **0,7% do volume** | **Confirmado** na mesma página. **Faltava no modelo**; agora incluído |
| Boleto / Pix (Stripe BR) | R$ 3,45 por boleto · 1,19% por Pix | Confirmado; não entram no cálculo (checkout só com cartão; boleto desligado) |
| Transcrição (Groq) e IA | US$ 0,04/h · US$ 0,0007–0,00353/crédito | Medidos no projeto |
| Zernio | tabela graduada (22/12) | Página oficial; contrato não negociado |
| Tráfego no perfil máximo | 150 GB/mês (cota provisória) | Antes era 100 GB |
| Fixo (Supabase Pro + Vercel/worker) | US$ 45/mês | **Estimativa**; não confirmado |
| Impostos 6% / 15,5% e IOF 3,5% | — | **Não confirmados** (contador) |

## Cenários (câmbio 5,5 · imposto base · Instagram/Facebook diretos, Zernio para TikTok/YouTube)
Gerado por `python3 -I scripts/finance/cost_model.py cenarios`. "Resultado" = receita líquida − custo direto, por mês, sem
salários, marketing, suporte ou jurídico.

| Clientes | Armazenamento | Perfil | Margem mensal | Margem anual | Resultado/mês (todos mensais) | Resultado/mês (todos anuais) |
|---|---|---|---|---|---|---|
| 10 | Supabase Storage | médio | 15% | -13% | 130 | -90 |
| 10 | Supabase Storage | máximo | -64% | -118% | -572 | -792 |
| 10 | Cloudflare R2 | médio | 17% | -10% | 152 | -67 |
| 10 | Cloudflare R2 | máximo | 8% | -22% | 72 | -147 |
| 30 | Supabase Storage | médio | 31% | 8% | 825 | 167 |
| 30 | Supabase Storage | máximo | -48% | -97% | -1.280 | -1.939 |
| 30 | Cloudflare R2 | médio | 44% | 26% | 1.172 | 513 |
| 30 | Cloudflare R2 | máximo | 35% | 14% | 932 | 273 |
| 100 | Supabase Storage | médio | 50% | 33% | 4.400 | 2.205 |
| 100 | Supabase Storage | máximo | -29% | -72% | -2.620 | -4.815 |
| 100 | Cloudflare R2 | médio | 66% | 55% | 5.879 | 3.684 |
| 100 | Cloudflare R2 | máximo | 57% | 43% | 5.079 | 2.884 |
| 500 | Supabase Storage | médio | 62% | 49% | 27.425 | 16.452 |
| 500 | Supabase Storage | máximo | -17% | -56% | -7.673 | -18.647 |
| 500 | Cloudflare R2 | médio | 80% | 73% | 35.378 | 24.404 |
| 500 | Cloudflare R2 | máximo | 71% | 61% | 31.380 | 20.407 |
| 1000 | Supabase Storage | médio | 63% | 51% | 56.208 | 34.260 |
| 1000 | Supabase Storage | máximo | -16% | -54% | -13.989 | -35.937 |
| 1000 | Cloudflare R2 | médio | 81% | 75% | 72.253 | 50.305 |
| 1000 | Cloudflare R2 | máximo | 72% | 63% | 64.257 | 42.309 |

## Sensibilidade cambial (R2, perfil médio, mensal, imposto base)

| Clientes | 5,0 | 5,5 | 6,5 | 7,5 |
|---|---|---|---|---|
| 10 | 25% | 17% | 2% | -13% |
| 100 | 69% | 66% | 60% | 54% |
| 1000 | 83% | 81% | 78% | 75% |

Com tudo via Zernio (Instagram/Facebook também): R2 médio cai para 60% (100 clientes) e 75% (1.000) no mensal.

## Leitura (fato × inferência)
- **Fato do modelo:** com o armazenamento atual (Supabase) e um cliente que use a cota de tráfego inteira (150 GB), a margem é
  **negativa em todas as escalas** (−16% a −64%). O egress de US$ 0,09/GB é o que define isso. **A cota de 150 GB só é
  sustentável com R2** (ou equivalente sem egress) ou com cotas ligadas e consumo real bem abaixo do teto.
- **Fato do modelo:** o plano anual (R$ 899,10 = R$ 74,93/mês) reduz a margem em ~6–28 p.p. Com R2 e perfil máximo, o anual
  **não chega a 70% em nenhuma escala** simulada (máx. 63% em 1.000).
- **Inferência:** 70% é atingível com R2 no **mensal** a partir de ~130 clientes (perfil médio) ou ~420 (máximo); no anual,
  ~310 clientes (médio). Depende do fixo, do câmbio e do consumo real.
- **Câmbio:** com R2/médio, de 5,5 → 7,5 a margem cai 66% → 54% (100 clientes) e 81% → 75% (1.000). Com 10 clientes vira
  negativa acima de ~6,6.

## Investimento operacional da beta (10 usuários)
- Beta **paga** (10 assinantes mensais, perfil médio): resultado bruto ≈ **+R$ 130 a +R$ 150/mês** — paga só a infraestrutura.
  Com 10 usuários no perfil máximo e Supabase: **−R$ 570/mês**.
- Beta **gratuita**: custo direto de **R$ 740 a R$ 1.460/mês** (R2 médio → Supabase máximo).
- **Faixa recomendada para orçamento:** reservar **R$ 1.500/mês por 3 meses (~R$ 4.500)** de custo direto, mais o Supabase Pro e a
  hospedagem já contados no fixo. Ficam fora: pessoas, jurídico (termos/privacidade), App Review Meta e contador.
- **Atenção à capacidade:** 10 × 50 GB = 500 GB não cabem no Supabase Free (1 GB). A beta com a cota de 50 GB **exige**
  contratação (Supabase Pro ou R2). Isso é decisão do titular; nada foi contratado.

## Custos desconhecidos e riscos financeiros
1. Fixo real (plano Vercel, hospedagem do worker, Supabase Pro + uso de computação) — estimado.
2. Regime tributário e IOF — não confirmados; o cenário de estresse (15,5%) tira ~10 p.p.
3. Consumo real de tráfego — hoje só há **estimativa** por emissão de URL; a medição do provedor ainda não existe.
4. Taxas de cartão internacional/conversão (mercado futuro em USD) — não publicadas na página consultada.
5. Zernio: preço por conta sem contrato; risco de mudança de tabela.
6. Chargeback e inadimplência — sem dado; não modelados.
7. Concentração: poucos clientes no perfil máximo derrubam a margem de toda a base enquanto o armazenamento for Supabase.

## Caminho para 70% em escala (em ordem de impacto)
1. Mover mídia para R2 (elimina o egress, o maior custo variável no perfil máximo).
2. Ligar as cotas (`enforce_plan_quotas`) depois da beta, com a medição real de tráfego.
3. Instagram/Facebook diretos (≈ +6 p.p. em 100 clientes vs tudo via Zernio).
4. Reavaliar o desconto anual (25%) ou a cota de tráfego do anual, já que o anual não chega a 70% no perfil máximo.
5. Diluir o fixo: ~130 clientes mensais (médio) é o ponto de 70%.


## Revisão 24/12/2026 — Brasil primeiro com Asaas (substitui a taxa de pagamento onde divergir)
Fase 1 vende só no Brasil pelo Asaas (detalhes e fontes em `ASAAS.md`). Taxas = padrão publicado em 24/12/2026; o contrato
pode diferir. A taxa regular do cartão **não é publicada**: a linha "estresse" usa a **hipótese** 3,49% + R$ 0,49.

| Por cobrança | Mensal R$ 99,90 | % | Anual R$ 899,10 | % |
|---|---|---|---|---|
| Stripe (cartão 3,99% + R$ 0,39 + Billing 0,7%) — referência anterior | R$ 5,08 | 5,1% | R$ 42,56 | 4,7% |
| Asaas Pix ou boleto (regular R$ 1,99) | R$ 1,99 | 2,0% | R$ 1,99 | 0,2% |
| Asaas Pix ou boleto (3 primeiros meses, R$ 0,99) | R$ 0,99 | 1,0% | R$ 0,99 | 0,1% |
| Asaas cartão (promocional 1,99% + R$ 0,49) | R$ 2,48 | 2,5% | R$ 18,38 | 2,0% |
| Asaas cartão (hipótese de estresse 3,49% + R$ 0,49) | R$ 3,98 | 4,0% | R$ 31,87 | 3,5% |
| + NFS-e, quando ligada (R$ 0,49 por nota) | +R$ 0,49 | +0,5% | +R$ 0,49 | +0,05% |

Leitura:
- **Fato**: Pix/boleto custam valor fixo; no plano anual a taxa vira quase zero. Sem mensalidade.
- **Inferência**: com mix 60% Pix/boleto + 40% cartão (hipótese, sem dado de clientes), a taxa média cai de ~5,1% para
  ~2,2–3,0% da receita mensal: **+2 a +3 p.p. de margem bruta**. Não muda a conclusão anterior: o caminho para 70%
  continua dependendo de egress/armazenamento e IA (seções acima), não da cobrança.
- **Custo oculto**: cartão recebe em D+32 (capital de giro); antecipação custa "a partir de 1,25% ao mês". Pix/boleto
  exigem pagamento manual a cada ciclo sem Pix Automático → risco de churn involuntário maior que no cartão
  (não medido; acompanhar na beta). A carência de 7 dias reduz, não elimina, esse risco.


## Revisão 26/12/2026 — margem com taxas REGULARES (substitui a "Inferência" de 24/12)
`python3 -I scripts/finance/cost_model.py asaas`. Asaas: Pix/boleto R$ 1,99 (regular), cartão 3,49% + R$ 0,49
(**hipótese**: a taxa regular não é publicada), mistura 40% cartão / 60% Pix+boleto (**hipótese**), + NFS-e R$ 0,49.
Taxa por cobrança: Stripe R$ 5,08 (mensal) / R$ 42,56 (anual) × Asaas R$ 3,27 / R$ 14,43. Câmbio 5,5, imposto base 6%
(confirmar com contador), IA/transcrição medidas no projeto, egress pelos perfis desta página.

| Clientes | Armazenamento | Perfil | Stripe mensal | Asaas mensal | Stripe anual | Asaas anual |
|---|---|---|---|---|---|---|
| 10 | Supabase | médio | 15% | 16% | −13% | −10% |
| 10 | R2 | médio | 17% | 19% | −10% | −6% |
| 100 | Supabase | médio | 50% | 51% | 33% | 35% |
| 100 | Supabase | máximo | −29% | −27% | −72% | −66% |
| 100 | R2 | médio | 66% | 67% | 55% | 57% |
| 100 | R2 | máximo | 57% | 58% | 43% | 45% |
| 1000 | Supabase | médio | 63% | 64% | 51% | 53% |
| 1000 | Supabase | máximo | −16% | −13% | −54% | −49% |
| 1000 | R2 | médio | 81% | 82% | 75% | 76% |
| 1000 | R2 | máximo | 72% | 73% | 63% | 65% |

Leitura:
- **Fato (modelo)**: o Asaas melhora a margem em 1–3 p.p. no mensal e 2–7 p.p. no anual. É ganho real, mas pequeno.
- **O que decide a margem é o tráfego de vídeo (egress) e o custo fixo**, não a cobrança nem a IA: no armazenamento atual
  (Supabase), o perfil "máximo" (150 GB/mês) dá prejuízo em qualquer escala; o médio só passa de 50% com ~100 clientes.
- **70%** só aparece com R2 (egress grátis) e ≥ ~100 clientes no perfil médio. Migrar para R2 é contratar serviço (não
  autorizado); o código S3 está pronto. Plano anual a R$ 899,10 tem margem menor que o mensal (−25% de preço, mesmo custo).
- **Beta com 10 usuários**: margem baixa ou negativa (custo fixo ~US$ 45 rateado por 10) — é investimento, como já previsto.
- **Riscos não modelados**: inadimplência no Pix/boleto sem Pix Automático; antecipação do cartão (D+32); câmbio > 6,5.


## Pro V3 — limites × sustentabilidade (26/12/2026)
Limites do Pro V3 (rascunho na homologação): 50 GB armazenamento, **150 GB/mês de tráfego de vídeo**, 300 créditos de IA,
300 min de processamento, 3 usuários, 1 conta por rede. São exatamente o perfil "máximo" do modelo. Custo por cliente
**no limite** (US$/mês, Asaas, câmbio 5,5, imposto 6%):

| Armazenamento | Clientes | Custo | dos quais egress | Margem mensal | Margem anual |
|---|---|---|---|---|---|
| Supabase | 100 | 20,21 | 13,28 | −27% | −66% |
| Supabase | 1000 | 18,06 | 13,48 | −13% | −49% |
| R2 | 100 | 6,68 | 0 | 58% | 45% |
| R2 | 1000 | 4,32 | 0 | 73% | 65% |

Tráfego máximo que mantém **margem ≥ 50%** no Supabase (50 GB armazenados): 100 clientes → 10 GB (mensal), 0 GB (anual);
1000 clientes → 35 GB (mensal), 15 GB (anual).

Conclusão (**opinião**, sobre hipóteses declaradas): IA e transcrição são baratas (US$ 1,26 no limite); o **limite de 150 GB
de tráfego só é sustentável com R2**. Enquanto o armazenamento for o Supabase, ativar o Pro V3 como está deixa o cliente
intenso dar prejuízo. A média real é desconhecida (sem dado de beta): a maioria fica abaixo do limite, mas o plano tem que
suportar o pior caso. Opções antes da ativação (decisão sua, autorização separada):
1. **Recomendada**: ativar com tráfego de **30 GB/mês** enquanto estiver no Supabase (prévia e exportação continuam;
   quem passa vê o aviso de limite já existente) e subir para 150 GB quando o R2 for contratado.
2. Ativar como está e aceitar o risco, monitorando `egress_measurements` semanalmente.
3. Contratar R2 antes da beta paga (custo de armazenamento pequeno; exige conta Cloudflare com meio de pagamento).


## Pro V3 — 30 GB na homologação e 150 GB condicionado (26/12/2026)
- **Homologação**: Pro V3 (rascunho) com `egress_bytes_month` = 30 GB, fixado só no workspace de teste
  `cliente-teste-01-c0f086` (`scripts/billing/pro_v3_homolog_30gb.sql`; backup em `app.pro_v3_test_backup`;
  reversão `..._rollback.sql`). Pro V1 continua ativo; nada foi aposentado; nenhum outro workspace mudou.
- **Atenção**: ativar uma versão é irreversível para a anterior (o catálogo não deixa voltar versão aposentada).
  Por isso o teste usa versão fixada, não ativação.
- **150 GB/mês**: `scripts/billing/pro_v3_egress_150gb.sql` só roda com os portões `r2_validated` e
  `margin_validated` registrados em `app.release_gates` e com o driver S3 ligado; se o V3 já estiver ativo, cria a
  próxima versão em rascunho (ativação = decisão separada). Critério sugerido para `margin_validated`: margem de
  contribuição ≥ 50% medida com `egress_measurements` reais de pelo menos 30 dias.

## Plano anual — sustentabilidade (26/12/2026; Asaas; Supabase; modelo com hipóteses declaradas)
| Anual | Desconto | Perfil | 10 cl. | 100 cl. | 1000 cl. | Equilíbrio (câmbio 5,5) | Equilíbrio (7,0 + imposto estresse) |
|---|---|---|---|---|---|---|---|
| R$ 899,10 | 25% | médio | −10% | 35% | 53% | 15 | 78 |
| R$ 899,10 | 25% | no limite (30 GB) | −22% | 23% | 40% | 34 | 154 |
| R$ 999,00 | 16,7% | médio | 1% | 42% | 58% | 10 | 60 |
| R$ 999,00 | 16,7% | no limite (30 GB) | −10% | 30% | 46% | 16 | 96 |
| R$ 1.078,80 | 10% | médio | 9% | 46% | 61% | 8 | 49 |
| R$ 1.078,80 | 10% | no limite (30 GB) | −2% | 36% | 50% | 11 | 73 |
Mensal R$ 99,90: equilíbrio com 7 (médio) e 9 (no limite) clientes.

- **Fato do modelo:** o prejuízo com 10 clientes vem do custo fixo (US$ 45/mês: Supabase Pro + Vercel/worker) dividido
  por poucos clientes; com 10 clientes até o mensal fica em 7%. O anual piora porque recebe 25% menos por mês.
- **Fato:** o anual é pago adiantado (caixa melhor) e reduz cancelamento, mas trava o preço por 12 meses com câmbio e
  custo de armazenamento variáveis; arrependimento de 7 dias (CDC) exige reembolso integral nesse prazo.
- **Recomendação (opinião):** lançar a beta paga **só com o mensal**; liberar o anual quando houver ≥ 35 assinantes
  ativos (equilíbrio do pior caso no câmbio base) **ou** com o R2 ligado. Se quiser o anual desde o início, usar
  **R$ 999,00 (“2 meses grátis”)**. Mudança de preço é decisão comercial sua; nada foi alterado.
- Como pausar o anual sem apagar nada (reversível, não executado): `update public.billing_prices set active = false
  where provider = 'asaas' and billing_interval = 'year' and livemode = false;` (reverter com `active = true`).
- **26/12/2026 — executado na homologação:** oferta anual BR suspensa (`scripts/billing/anual_suspender.sql`; reverter com
  `anual_reativar.sql`). Preços, assinaturas e histórico preservados; mensal R$ 99,90 inalterado.
