# Relatório consolidado — RC1 V4.1, M3 e M5

Data: 15/12/2026 · Branch `claude/zellon-redesign` (PR #35 draft, não mergeado). Produção não alterada. Nenhuma migration remota aplicada. Nenhuma chamada à Groq. Nenhuma cobrança. Nenhuma publicação.

## Resumo

| Frente | Status | Detalhe |
|---|---|---|
| Inventário | PASS | `RC1_V4_1_AUDITORIA.md` §1 |
| Migration 40 — concorrência | PASS | 30 simultâneas/limite 8 → 8; 20 sessões/limite 6 → 6 |
| Migration 40 — chamada direta das RPCs | **FAIL Alta → corrigido localmente (mig 44)** | DoS de IA da plataforma; sem vazamento nem gasto |
| Regressão | PASS | tsc, eslint, domínio 227, banco 305, rotas 16, worker 163, E2E 96, render real 54 |
| Segurança | PASS com 1 Alta aberta em homolog (acima) + 2 Baixas | `RC1_V4_1_SEGURANCA.md` |
| Stripe | PARCIAL — mocks PASS; Test Mode BLOCKED (sem chaves) | `RC1_V4_1_STRIPE.md` |
| Beta 5 | BLOCKED (aguarda aprovação) | `RC1_V4_1_BETA5.md` |
| GO/NO-GO | **NO-GO agora; GO condicionado** | `RC1_V4_1_GO_NO_GO.md` |
| M3 Textos sobrepostos | **PASS** | abaixo |
| Mig 43 | PASS estrutural; vetor de abuso latente → mig 44; rollback endurecido | `M5_MIGRATION43_AUDITORIA.md` |
| Groq Whisper (docs) | PASS; limites efetivos da conta não verificados | `M5_GROQ_WHISPER_VALIDACAO.md` |
| Testes M5 simulados | PASS 16/16 | idem |
| Arquitetura legendas > 60 KB | Proposta (sem migration) | idem, B5 |

## M3 — Textos sobrepostos (homologação concluída)

| Teste | Resultado | Evidência |
|---|---|---|
| Texto sobre vídeo com filtro de cor, prévia × MP4 | PASS — fundo filtrado (27,38,59 → 2,4,29), texto **não** filtrado; posição/espalhamento Δ ≤ 1 px; fundo Δ ≤ 2 | `e2e-render/studio-text.spec.ts` |
| Exportação real Bebas Neue e Inter | PASS — `document.fonts.check` verdadeiro nas 3; largura prévia × MP4: Bebas 227,75/227,70, Inter 900 218,47/218,21, Inter 400 220,97/220,96 px | idem |
| Painel Texto no celular (Pixel 7, iPhone 13 — emulação Chromium) | PASS 10/10 cada, **após 3 correções comprovadas**: arraste por toque cancelado pela rolagem (movia 0,05 em vez de 0,2), aba Texto com 36 px, rótulo de acessibilidade "Áudio" no painel Texto | homolog `criaflow-demo-4xhj8o59j`; capturas |
| Prévia com vídeo real + 10 textos | PASS — 60 fps (p95 16,7–16,8 ms) igual a 0 textos; 0 quadros longos; heap JS pico 44–49 MB, aumento < 50 MB; projeto restaurado | `perf.json` |
| Funcional desktop em homolog (rodada anterior) | PASS 14/14 | — |

Limitações declaradas: navegador headless limitado a 60 Hz; celular emulado (não aparelho físico); memória medida só no heap JS (sem GPU); para Inter, a diferença de largura contra a fonte reserva é pequena (4,7–5,7 %) — a garantia real é o carregamento confirmado + a exportação que falha se a fonte faltar.

## Respostas objetivas
1. **RC1 V4.1 está pronto para beta controlado?** Não ainda. Falta levar a correção da vulnerabilidade Alta (mig 44) para homolog e executar a beta de 5 contas. Com isso feito sem falhas Crítica/Alta, sim — beta sem cobrança, ou com Stripe Test Mode se configurado.
2. **A Migration 43 está segura para receber autorização de aplicação na homologação?** Ela já está aplicada (autorização anterior). Como está — desligada — é segura. **Não** está segura para ser **ligada** sem a migration 44.
3. **A infraestrutura M5 está preparada para iniciar testes reais futuramente?** Quase: rota, cotas, teto, cache e testes simulados prontos. Pré-requisitos: mig 44 + `AI_SERVER_KEY` em homolog, confirmar os limites efetivos da conta Groq no console, e sua autorização explícita para o gasto (teto de 600 s ≈ US$ 0,007).

Não avancei para produção nem liguei a transcrição.
