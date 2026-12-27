# Zellon AI — estado do projeto (ponto de retomada)

Atualizado em 23/12/2026. Substitui `PROJECT_STATUS.md` (retrato da CriaFlow V2.0, mantido como histórico).
Leia junto: `MASTER_BACKLOG.md`, `TEST_STATUS.md`, `HISTORICO_MIGRATIONS.md`, `ROADMAP.md`.

## 27/12/2026 (rodada 12) — V1.0 Brasil: operação automática
Monitoramento automático (mig 61, alertas a cada 15 min), conciliação diária agendada (Vercel cron + `CRON_SECRET`),
central de ajuda no app. Versão candidata definitiva; pendências só externas (ver `release/CHECKLIST_DEFINITIVO_BR.md` §2).

## 27/12/2026 (rodada 11) — tradução automática de legendas (exceção autorizada ao congelamento)
- Idioma falado (com detecção) separado do idioma das legendas; tradução por IA preservando os tempos, nas cotas e tetos existentes.

## 26/12/2026 (rodada 9) — RC final congelado
- Oferta anual suspensa (reversível); mensal R$ 99,90; textos jurídicos corrigidos (preliminares); funcionalidades congeladas.

## 26/12/2026 (rodada 8) — preparação comercial
- Cadastro só por convite na homologação; mig 59 (teto mensal de IA/transcrição) aplicada; cotas por plano ligadas.
- Guia de configuração, revisão jurídica, análise do anual e procedimento de lançamento em `docs/release/`.

## 26/12/2026 (rodada 7) — Release Candidate Brasil
- 54 migrations (58: limite de envio 120/min e 1.500/h); app `dpl_CXAcjCLspsWyrkeQtk2kDKsWhg1w`.
- Regressões passam a usar `zellon-regressao-b95fd1`; `estudio-aurora` liberado (180,9/200 MB).
- Pendências do proprietário e checklist de produção: `docs/release/CHECKLIST_DEFINITIVO_BR.md`.

## 26/12/2026 (rodada 6) — mig 57 aplicada na homologação
- 53 migrations; limite global da rota de envio ativo; funções novas fechadas por padrão.
- App `dpl_BZX6Lg82FXVhX2ucWCUpmoor4Q44` (rollback `dpl_Fev45Haa7qvszkVsxDDLttPGA6Pn`).
- `estudio-aurora` (workspace de demonstração) está no teto beta de 200 MB: novos envios e exportações ali são
  recusados até liberar espaço (decisão do usuário: apagar exportações de regressão ou outro workspace de teste).

## 26/12/2026 (rodada 4) — mig 56 aplicada na homologação; worker v9
- Banco da homologação com 52 migrations (até a 56); backup `backup_m56`; rollback ensaiado.
- `worker-tick` v9 (commit fixado, armazenamento roteado; S3 sem segredos = só Supabase). Rollback: v8 em docs/rollback.
- R2 continua desligado e sem conta. Plano de validação: `docs/R2_VALIDACAO_REAL.md`.

## 26/12/2026 (rodada 3) — R2 completo no código; Pro V3 30 GB em teste controlado
- R2: envio multipart retomável, leituras/transcrição/exportação/worker por estado do workspace, migração com
  sha256 e reversão (mig 56 só local — aplicar na homologação exige autorização). Nada ligado, nada migrado.
- Pro V3 com 30 GB fixado no workspace de teste da homologação; 150 GB preparado e travado por portões.
- App `dpl_Fev45Haa7qvszkVsxDDLttPGA6Pn` (rollback `dpl_DficjuLCBnrkTCoEyrjzN2CauXTk`).
- Asaas: chaves ainda ausentes no Vercel.

## 26/12/2026 (rodada 2) — R2 preparado no app; Pro V3 analisado
- `@reelsflow/s3` compartilhado (worker + app); driver de armazenamento do app (padrão Supabase, inalterado).
- Pro V3: 150 GB/mês de tráfego só é sustentável com R2 (ver COST_MODEL). Ativação depende de autorização separada.
- Asaas na homologação: ainda bloqueado pelas 2 chaves ausentes no Vercel.

## 26/12/2026 — migs 54/55 na homologação; app publicado
- Homologação: **51 registros** (54 `egress_grants`, 55 `billing_asaas`) + preços Asaas Sandbox. Backup `backup_m5455`.
  App `dpl_2Ek9YgzdjNz1T4vbN1bSsNiioLHY` (rollback `dpl_Fbc7…`). Regressão publicada: beta-fluxos 10/10, fluxos completos
  (upload, Studio Pro, exportação, Auto Clips, calendário, Tela Dividida) aprovados, Landing V5 servida, sem erro JS.
- Asaas na homologação bloqueado por 2 segredos ausentes no Vercel (`ASAAS_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`).

## 24/12/2026 — Brasil primeiro: Asaas como provedor principal (Sandbox)
- Estratégia: fase 1 só Brasil, BRL, Asaas (Pix/boleto/cartão; mensal R$ 99,90 e anual R$ 899,10). Stripe preservada e
  desligada para novas contratações brasileiras; assinaturas Stripe existentes intactas. Ver `ASAAS.md`.
- Mig 55 (`billing_asaas`, **só local**, depende da 54) + app (checkout, webhook autenticado/idempotente, cancelamento,
  reativação, reconciliação, histórico no painel). Testes: banco 373/373, rotas 43/43, worker 167 + 9; **E2E local ×
  Asaas Sandbox 23/23**. Reversão da 55 testada (esquema idêntico).
- Bloqueios: autorização das migs 54/55 na homologação; `ASAAS_API_KEY`/`ASAAS_WEBHOOK_TOKEN` no Vercel; Pix Automático
  não liberado na conta; NFS-e exige CNPJ (conta Sandbox é pessoa física). Produção: nada alterado.

## 23/12/2026 — ponto de retomada atual
- Homologação: **mig 53 aplicada** (49 registros); app `dpl_Fbc7Lwz8q4fGMvfYxFYmqLCqEP6Z` publicado e promovido (rollback:
  `dpl_H8VedGTyGzyzfc45ramqL6pK8wg5`). Cotas comerciais desligadas. Pro v3 em rascunho com os 4 preços de teste.
- Stripe teste: produto, 4 preços (R$ 99,90/R$ 899,10/US$ 20/US$ 180), webhook com segredo no Vercel; ativação, duplicados,
  cancelamento, reativação, portal, renovação (test clock), inadimplência e boleto validados com eventos reais em ambiente
  local. Falta `STRIPE_SECRET_KEY` na homologação e 1 checkout hospedado manual.
- Mig 54 (só local): fecha a assinatura direta de vídeo pelo navegador; estimado × medido; 150 GB. Mensagem de limite
  correta em todo o app. Adaptador S3/R2 com upload retomável validado contra servidor S3 real; worker com driver s3 ok.
- Meta direta auditada (`META_DIRETA.md`); custos revisados (`COST_MODEL.md`, revisão 23/12); RC em `release/RC_DEZ_2026.md`.

## Onde estamos
- **Branch de trabalho / consolidação:** `claude/zellon-estabilizacao` (contém tudo abaixo, sem conflitos).
- **Cadeia linear** (cada uma contém a anterior): `main` ⊂ `claude/zellon-redesign` (PR #35, rascunho) ⊂
  `codex/zellon-studio-advanced-rc1` (RC3, PR #38, rascunho) ⊂ `claude/zellon-landing-v5` ⊂ `claude/zellon-dashboard-ordem`
  (`9a0c936`) ⊂ `claude/zellon-estabilizacao`.
- **Fora da cadeia (não integrar, não apagar):** `claude/brave-franklin-l61kxr` (`85e808f`) e `claude/funny-cori-6k5dld`
  (`923aae4`): correções do harness de teste do Card Editorial já superadas pela RC1 (não aplicam; suíte editorial passa).
- **Versão:** sem número único. Linha atual = Zellon 5.4 RC + Studio Advanced RC3 + Landing V5 + Início reordenado + estabilização.

## Ambientes
| Ambiente | App (Vercel) | Banco (Supabase) |
|---|---|---|
| Produção | projeto `reelsflow`, `dpl_C6dhxcUg9mVspynKb2FHDBDmftpS` (antigo, intocado) | `mxeazufhstmdvpvhfjhw`: 13 migrations (1–11, 15, 17) |
| Homologação | projeto `criaflow-demo` → `criaflow-demo.vercel.app`, `dpl_5iKMwyiNSy93WuPPohpTJzwt7HVK` (22/12 madrugada); rollback `dpl_E8XgeWoN53piwyrsAMxuc8w9NdLw` | `oejdfucnvrsusdbjkfmm`: 1–51 (46 aplicada em 22/12; cotas comerciais desligadas) |
| Local descartável | `scripts/ux/ambiente-ux.sh` (Supabase local + `next dev`) | migrations 1→51 |

A estabilização está na homologação desde 22/12. PRs de rascunho da cadeia: #35 → main, #38 → redesign, #39 Landing V5 → RC3,
#40 dashboard → Landing V5, #41 estabilização → dashboard (CI `verify` verde, sem conflitos, nenhum merge).

## Feito em 22/12 (madrugada): homologação com mig 52, egress, S3, beta
- Mig 52 aplicada na homologação (48 registros), versão atual publicada (`dpl_5iKMwyiNSy93WuPPohpTJzwt7HVK`; rollback
  `dpl_E8XgeWoN53piwyrsAMxuc8w9NdLw`). Cadastro por convite **desligado**. Stripe sem chaves na homologação.
- Mig 53 (só local): egress com reserva atômica, limite por assinatura (desligado), teto global (desligado), anti-abuso
  120 URLs/min; `billing_catalog` por mercado; `pro` v3 com 1 conta por rede.
- Adaptador S3 (`apps/worker/src/s3.ts`) pronto para R2/B2, não ligado. Comparação: `ARMAZENAMENTO_EGRESS.md`.
- `COST_MODEL.md` revisado: Zernio é o maior custo variável; ≥70% só com R2/B2 + Graph API direta + escala.
- `BETA_BRASIL.md`: convites, acompanhamento dos 10 primeiros, coortes, checklist.

## Feito em 22/12 (noite): Brazil first, global ready
- Migration 52 (`markets_beta`), **não aplicada em ambiente remoto**: mercados (`br` ativo BRL, `intl` planejado USD), preço
  por mercado sem câmbio dinâmico e com os mesmos limites/recursos, checkout no mercado do workspace, `pro` v3 em rascunho
  (50 GB, 300 min, 300 créditos), beta fechada (convite no banco, feedback, erros, recursos experimentais, métricas).
- App: "Feedback e suporte" no menu da conta, captura de erros do navegador e mensagem de beta no cadastro.
- `COST_MODEL.md` + simulação: 50 GB/300 min baratos; o risco é egress e anual com câmbio alto.
- Pix Automático indisponível para empresa brasileira na Stripe (segundo a doc da Stripe); boleto e cartão servem para assinatura.

## Feito em 22/12 (sprint turbo, homologação)
- Migration 46 aplicada na homologação; estabilização publicada (`dpl_6koxBLV…`); PRs de rascunho #39–#41.
- Senha da conta demo **redefinida só na homologação** (conta de teste `.test`, dona do workspace de exemplo); credencial
  apenas em arquivo local do scratchpad (fora do repositório, nunca exibida).
- Validação funcional na homologação: verificação dos editores **63/63**; fluxos completos (upload com nome especial →
  worker; Studio com velocidade 2×, quadro-chave, transição, 3ª trilha; exportação MP4 aprovada pelo worker; Auto Clips
  com transcrição salva; calendário) — ver `TEST_STATUS.md`.
- Publicado na homologação em 22/12 (`dpl_E8Xge…`, rollback `dpl_6koxBLV…`) e validado (v4 66/66, fluxos 11/11): botão "Usar transcrição salva" com disponibilidade antes do clique;
  **legendas automáticas na Tela Dividida**; **edição em massa** (até 10 vídeos → rascunhos do Studio); exportação com
  saída em pedaços e leitura de quadro sem alocação (3 min 1080p: RSS 1434→1365 MB, heap 319→285 MB; sincronia ≤ 16 ms e SSIM ≥ 0,9895 mantidos). Ganho modesto: o grosso do pico é do decodificador/codificador do navegador (fase 2 no backlog).
- Dados sintéticos no seed local: Tela Dividida com 2 fontes e uma transcrição salva.
- Sprint de monetização preparada: `SPRINT_MONETIZACAO.md` (bloqueada por decisões comerciais).

## Concluído e validado (com evidência)
Landing V5 (3 idiomas, VSL 60 s, noindex, sem preços) · Studio Pro (editor, 2ª/3ª trilha, textos, áudio, filtros, velocidade,
quadros-chave, transições, MP4) · Auto Clips (cortes reais da IA na homologação em 19/12) · Legendas automáticas (Groq/Whisper)
· reuso de transcrição salva · Card Editorial · Tela Dividida (com legendas automáticas desde 22/12) · Biblioteca e upload (nomes com acentos/especiais)
· tetos de armazenamento (200 MB/workspace, 900 MB global) · calendário e publicação **simulada** · Início com métricas primeiro
· RLS/isolamento (342 testes de banco) · exclusão de conta segura · Stripe **modo teste**. Detalhes em `TEST_STATUS.md`.

## Feito em 21/12
1. Migrations: homologação × repositório conferidas (sem divergência efetiva; correção da 48 já no arquivo); 46 segura fora de ordem.
2. Studio: prévia 9:16 com ≥ 50% da janela (1440×900: 439→491 px); assistente não pousa sobre a alça da linha do tempo.
3. Testes: microfone simulado explícito na suíte editorial; novo E2E do botão "cabe em 50 MB"; exportação longa e memória medidas.

## Commits de 21/12 (branch `claude/zellon-estabilizacao`)
`54ee0e5` migrations (docs) · `8059734` Studio/assistente/config de teste · commit desta documentação e do teste de 50 MB.

## Riscos
- Produção 32 migrations atrás da homologação; atualização exige janela, backup e autorização.
- Lançamento comercial: NO-GO. Planos prometem 10 GB–1 TB; a infraestrutura (Supabase Free) tem 1 GB. Ver `SPRINT_MONETIZACAO.md`.
- Render no navegador: 1,3–1,5 GB de pico no desktop; celulares modestos não medidos.
- Publicação real depende de Meta/TikTok/YouTube via Zernio (não validada).
- Conta demo: senha nova só no scratchpad deste container; num container novo será preciso redefinir de novo (mesmo procedimento).

## Próximo passo
Ver `MASTER_BACKLOG.md` §"Próxima tarefa". Nada de produção, cobrança ou migrations remotas sem autorização.
