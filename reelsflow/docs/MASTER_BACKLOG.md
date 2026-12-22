# Zellon AI — backlog mestre

Atualizado em 22/12/2026. Prioridade: P0 crítico · P1 importante · P2 competitivo · P3 futuro. Dificuldade 1 (trivial) a 5 (grande).
"Decisão" = depende do proprietário, não de código. Itens concluídos saem daqui e vão para `PROJECT_STATE.md`.

## P0 — críticos
| # | Item | Dif. | Tipo | Estado |
|---|---|---|---|---|
| P0-2 | Validação funcional da estabilização na homologação (já publicada em 22/12) + verificação dos editores v2 lá | 1 | Acesso | **Bloqueado**: senha da conta demo (fornecer em arquivo local do scratchpad) |
| P0-3 | Decisões comerciais: preços, cotas por plano (`ai_credits_month`, `video_processing_minutes_month`), tetos de armazenamento prometidos × infraestrutura, limite de transcrição (600 s) | 1 técnica | Decisão | Aberto (NO-GO comercial até lá) |
| P0-4 | Plano de atualização da produção (13 → 51), com backup/restauração comprovados e rollback por migration | 4 | Técnica + autorização | Não iniciado |

## P1 — importantes
| # | Item | Dif. | Estado |
|---|---|---|---|
| P1-1 | Microfone real: executar o procedimento manual (`TEST_STATUS.md`) e cobrir permissão negada com teste automático | 2 | Procedimento pronto |
| P1-2 | Publicação real via Zernio (Meta/TikTok/YouTube) e métricas reais no Analytics | 3 | Depende de terceiros |
| P1-4 | Projeto split de exemplo com 2 fontes no ambiente local (o check de miniaturas fica bloqueado sem ele) | 1 | Aberto |
| P1-5 | Testes de upload: usar `{ name, mimeType, buffer }` (Playwright por caminho descarta nomes não-ASCII) e criar E2E de nomes especiais | 1 | Aberto |

Especificações técnicas de P2-1…P2-4 e do processamento em segundo plano: `ESPECIFICACOES_PROXIMAS.md` (não iniciadas).

## P2 — competitivos
| # | Item | Dif. | Estado |
|---|---|---|---|
| P2-1 | Edição em massa (aplicar legenda/preset/formato a vários vídeos). Hoje só há seleção em massa na Biblioteca (coleções) | 4 | Não implementado |
| P2-2 | Legendas automáticas na Tela Dividida (o editor da Tela Dividida não tem legendas) | 3 | Não implementado |
| P2-3 | Auto Clips: desabilitar "Usar transcrição salva" quando não houver transcrição (hoje responde só no clique, com mensagem clara) | 1 | Melhoria de UX |
| P2-4 | Render no navegador: reduzir pico de memória (1,3–1,5 GB desktop) e medir em celular real | 4 | Medido no desktop |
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
P0-2 (validação funcional na homologação; só depende da senha da conta demo) → P2-3 (botão de transcrição salva, baixo risco)
→ P0-3/P0-4 (decisões comerciais e plano de produção).
