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
