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
