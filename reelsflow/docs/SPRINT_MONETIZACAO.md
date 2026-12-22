# Próxima sprint — monetização, cotas e armazenamento (preparação, 22/12/2026)

> **Status: planejamento. Nada foi ativado.** Cotas comerciais seguem desligadas (`ai_settings.enforce_plan_quotas=false`),
> nenhum preço semeado, Stripe só em modo de teste, produção intocada. Prazo do projeto: **31/12/2026**.

## Fatos levantados (homologação, leitura)
| Item | Situação |
|---|---|
| Planos ativos | `starter` v1, `pro` v1 (legado), `agency` v1 (legado) — limites da migration 5 |
| Planos em rascunho (provisórios, não aprovados) | `business` v1, `pro` v2, `premium` v1 |
| Armazenamento prometido nos planos | Starter **10 GB** · Pro legado 100 GB · Business 250 GB · Pro v2 512 GB · Premium/Agency **1 TB** |
| Armazenamento real da infraestrutura | Supabase **Free: 1 GB** no projeto; tetos configurados: **200 MB/workspace, 900 MB global** |
| Cotas de IA/transcrição por plano | Mecanismo pronto (migration 46, gatilhos em `ai_requests`/`transcribe_jobs`), **nenhum plano define** `ai_credits_month` ou `video_processing_minutes_month` → ausente = sem limite |
| Limite técnico de transcrição | 600 s por arquivo (homologação) |
| Uso atual de exemplo | workspace demo: ~188 MB de 200 MB |

**Conclusão (inferência):** os planos hoje prometem 50× a 5.000× o armazenamento que a infraestrutura suporta. Vender
qualquer plano com esses números seria promessa não cumprível → **NO-GO comercial** até decidir.

## Decisões que dependem de você (bloqueiam a sprint)
1. **Infraestrutura de armazenamento:** manter Free (1 GB total — só demonstração) **ou** contratar plano pago/armazenamento
   externo (custo recorrente; exige sua autorização). Sem isso, nenhum plano pode prometer GB.
2. **Preços** de Starter/Business/Pro/Premium (mensal/anual) e moeda.
3. **Cotas mensais por plano:** créditos de IA (`ai_credits_month`) e minutos de processamento/transcrição
   (`video_processing_minutes_month`). Sugestão de ponto de partida a validar com custo real da Groq: medir custo por
   minuto transcrito em homologação antes de fixar.
4. **Política de excedente:** bloquear ao atingir (padrão implementado) ou vender pacote extra.
5. **Teste grátis:** sim/não, duração e limites.

## Escopo técnico da sprint (após as decisões)
| # | Entrega | Dif. | Depende de |
|---|---|---|---|
| M1 | Nova versão de cada plano com `storage_bytes` coerente com a infraestrutura escolhida + cotas de IA/minutos | B | 1, 3 |
| M2 | Semear `billing_prices` em **modo teste** e validar checkout/portal Stripe de ponta a ponta | M | 2 |
| M3 | Tela de uso (armazenamento, IA, minutos) por workspace, com aviso em 80% e bloqueio claro em 100% | M | M1 |
| M4 | Ligar `enforce_plan_quotas` **só na homologação**, com testes de reserva/commit/release e de concorrência | M | M1 |
| M5 | Bloqueio por recurso (`split_screen`, `auto_captions`, `ai_clips`, edição em massa) com mensagem de upgrade | M | definição de planos |
| M6 | Plano de produção: migrations 14→51, backup/restauração comprovados, rollback por migration, janela | A | autorização separada |

## Riscos
- Prometer armazenamento acima da infraestrutura (jurídico/reputacional) — maior risco atual.
- Ligar cotas sem tela de uso → usuário bloqueado sem entender (suporte/reputação).
- Custo de IA sem teto comercial enquanto as cotas estiverem desligadas (hoje contido pelos limites de homologação).
- Prazo 31/12: M1–M4 cabem se as decisões 1–3 vierem até ~26/12; M6 (produção) **não** cabe com segurança no mesmo prazo.

## Critérios de aceite
- Nenhum plano ativo promete recurso que a infraestrutura não entrega (verificação automática: soma de `storage_bytes`
  contratados × capacidade real documentada).
- Checkout de teste → assinatura → limites aplicados → downgrade, todos com teste automatizado.
- Cotas ligadas na homologação: estourar cota bloqueia com mensagem clara e não consome IA; release devolve a reserva.
