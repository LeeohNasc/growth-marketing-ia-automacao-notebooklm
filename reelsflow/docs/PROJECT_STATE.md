# Zellon AI — estado do projeto (ponto de retomada)

Atualizado em 22/12/2026. Substitui `PROJECT_STATUS.md` (retrato da CriaFlow V2.0, mantido como histórico).
Leia junto: `MASTER_BACKLOG.md`, `TEST_STATUS.md`, `HISTORICO_MIGRATIONS.md`, `ROADMAP.md`.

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
| Homologação | projeto `criaflow-demo` → `criaflow-demo.vercel.app`, `dpl_6koxBLVcRUYxGSWhvBjKQ7c5qUJ3` (= estabilização, 22/12); rollback `dpl_9roD6pHrLo2KAm48oHQ83rBQxKhc` (= `9a0c936`) | `oejdfucnvrsusdbjkfmm`: 1–51 (46 aplicada em 22/12; cotas comerciais desligadas) |
| Local descartável | `scripts/ux/ambiente-ux.sh` (Supabase local + `next dev`) | migrations 1→51 |

A estabilização está na homologação desde 22/12. PRs de rascunho da cadeia: #35 → main, #38 → redesign, #39 Landing V5 → RC3,
#40 dashboard → Landing V5, #41 estabilização → dashboard (CI `verify` verde, sem conflitos, nenhum merge).

## Concluído e validado (com evidência)
Landing V5 (3 idiomas, VSL 60 s, noindex, sem preços) · Studio Pro (editor, 2ª/3ª trilha, textos, áudio, filtros, velocidade,
quadros-chave, transições, MP4) · Auto Clips (cortes reais da IA na homologação em 19/12) · Legendas automáticas (Groq/Whisper)
· reuso de transcrição salva · Card Editorial · Tela Dividida (sem legendas) · Biblioteca e upload (nomes com acentos/especiais)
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
- Lançamento comercial: NO-GO até decisões de preço, cotas por plano, tetos de armazenamento e transcrição (ver backlog).
- Render no navegador: 1,3–1,5 GB de pico no desktop; celulares modestos não medidos.
- Publicação real depende de Meta/TikTok/YouTube via Zernio (não validada).
- Conta demo da homologação: senha fora deste container — bloqueia a validação funcional (ETAPA 3) e a verificação dos editores lá.

## Próximo passo
Ver `MASTER_BACKLOG.md` §"Próxima tarefa". Nada de produção, cobrança ou migrations remotas sem autorização.
