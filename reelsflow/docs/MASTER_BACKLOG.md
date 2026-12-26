# Zellon AI — backlog mestre

Atualizado em 23/12/2026. Prioridade: P0 crítico · P1 importante · P2 competitivo · P3 futuro. Dificuldade 1 (trivial) a 5 (grande).
"Decisão" = depende do proprietário, não de código. Itens concluídos saem daqui e vão para `PROJECT_STATE.md`.

## P0 — críticos
| # | Item | Dif. | Tipo | Estado |
|---|---|---|---|---|
| P0-2 | Entregas de 22/12 publicadas na homologação (`dpl_E8Xge…`) e validadas: v4 66/66, fluxos 11/11, edição em massa | 1 | — | **Concluído 22/12** |
| P0-5 | Mig 52 na homologação + deploy | 1 | — | **Concluído 22/12** (backup `backup_m52`, rollback em `docs/rollback/`) |
| P0-7 | Stripe teste na homologação: preços, webhook e segredo **feitos 23/12**; falta `STRIPE_SECRET_KEY` (você, pelo cofre do Vercel) + 1 checkout hospedado manual com 4242 + ativar pro v3 (aposenta pro1 na homologação) | 1 | Você | **Aguardando você** (`STRIPE_HOMOLOGACAO.md`) |
| P0-8 | Mig 53 na homologação | 1 | — | **Concluído 23/12** (backup `backup_m53`, `m53_homologacao.sql` testado) |
| P0-9 | Mig 54 na homologação (contorno do egress fechado, estimado × medido, 150 GB) — app já publicado (`dpl_Fbc7…`), ordem correta | 1 | Autorização | **Aguardando você** |
| P0-10 | Contratação de capacidade (R2 ou plano pago) para 50 GB/assinante; beta exige | 1 | Decisão | Aguardando você (`COST_MODEL.md`) |
| P0-6 | Egress: mecanismo pronto (mig 53 + adaptador S3/R2, `ARMAZENAMENTO_EGRESS.md`); falta **valor do limite** e **contratação do R2** | 3 | Decisão | Aguardando você |
| P0-3 | **Decisões comerciais** (ver `SPRINT_MONETIZACAO.md`; preços BR/USD já decididos): infraestrutura de armazenamento (planos prometem 10 GB–1 TB × 1 GB real), preços, cotas por plano (`ai_credits_month`, `video_processing_minutes_month`), tetos de armazenamento prometidos × infraestrutura, limite de transcrição (600 s) | 1 técnica | Decisão | Aberto (NO-GO comercial até lá) |
| P0-4 | Atualização da produção (13 → 54) em lotes | 4 | Técnica + autorização | **Plano pronto** (`release/RC_DEZ_2026.md`); execução aguarda autorização; NO-GO hoje |

- **P0-11 Asaas na homologação**: ✅ migs 54/55 + preços Sandbox aplicados e app publicado (26/12). Falta: `ASAAS_API_KEY` (Sandbox) e
  `ASAAS_WEBHOOK_TOKEN` no Vercel; criar webhook; repetir E2E com entrega real e 1 cartão digitado na página do Asaas.

## P1 — importantes
| # | Item | Dif. | Estado |
|---|---|---|---|
| P1-6 | Meta direta: criar App Meta, App Review e verificação da empresa (`META_DIRETA.md`) | 2 | Você/terceiros |
| P1-7 | Migração de provedor por conta (Zernio → direto) sem perder publicações pendentes | 3 | Aberto |
| P1-8 | Uploader multipart no navegador + assinatura de leitura no servidor para o driver R2 | 3 | Servidor pronto; navegador aberto |
| P1-9 | Revisar diff das branches fora do RC antes do merge (`RC_DEZ_2026.md` §1) | 2 | Aberto |
| P1-10 | Medição real de egress (logs do provedor → `egress_measurements`) | 2 | Tabela pronta (mig 54); coleta aberta |
| P1-1 | Microfone real: executar o procedimento manual (`TEST_STATUS.md`) e cobrir permissão negada com teste automático | 2 | Procedimento pronto |
| P1-2 | Publicação real via Zernio (Meta/TikTok/YouTube) e métricas reais no Analytics | 3 | Depende de terceiros |
| P1-5 | Testes de upload: usar `{ name, mimeType, buffer }` (Playwright por caminho descarta nomes não-ASCII) e criar E2E de nomes especiais | 1 | Aberto |

Especificações técnicas de P2-1…P2-4 e do processamento em segundo plano: `ESPECIFICACOES_PROXIMAS.md` (não iniciadas).

- **P1-11 NFS-e automática**: exige conta Asaas PJ (CNPJ), inscrição municipal e item de serviço definido pelo contador.
- **P1-12 Pix Automático**: pedir liberação ao Asaas; até lá, cartão para renovação automática.
- **P1-13 Taxa regular do cartão Asaas**: confirmar no contrato (só o valor promocional é publicado).

## P2 — competitivos
| # | Item | Dif. | Estado |
|---|---|---|---|
| P2-4 | Memória da exportação, fase 2: gravar em OPFS e limitar a fila do decodificador (fase 1 feita: −3,6% RSS, −11% heap); medir em celular real | 4 | Fase 1 feita |
| P2-6 | Edição em massa, fase 2: fila de exportação sequencial e transcrição em lote com custo exibido antes | 3 | Fase 1 feita |
| P2-7 | Botão do assistente encobre a borda direita de "Velocidade e transição" no painel do Studio (1440×900) | 1 | Achado 22/12 |
| P2-8 | Tela Dividida: com 5 abas, "Fontes" sai da vista no painel estreito (a barra rola) — avaliar rótulos/ícones | 1 | Achado 22/12 |
| P2-5 | E2E da qualidade automática no Auto Clips (o do Studio já existe) | 2 | Aberto |

## P3 — futuro
| # | Item | Dif. |
|---|---|---|
| P3-1 | Extração de áudio segmentada acima de 30 min | 3 |
| P3-2 | Importação longa sem depender da página aberta | 4 |
| P3-3 | Dropbox com arquivo autorizado real | 1 |
| P3-4 | Funcionalidades 6.0–10.0 (`ROADMAP.md`) — **só depois** de P0 resolvidos | — |

Proibido sem autorização explícita: produção, Stripe ao vivo, novas contas/serviços pagos, download por link do YouTube,
Apify, migrations remotas, exclusão de dados.

## Próxima tarefa recomendada
P0-7 (sua `STRIPE_SECRET_KEY` de teste) e P0-9 (autorizar mig 54) → P0-10 (capacidade) → P0-4.
