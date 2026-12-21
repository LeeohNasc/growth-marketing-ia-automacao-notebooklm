# Zellon AI — backlog mestre

Atualizado em 21/12/2026. Prioridade: P0 crítico · P1 importante · P2 competitivo · P3 futuro. Dificuldade 1 (trivial) a 5 (grande).
"Decisão" = depende do proprietário, não de código. Itens concluídos saem daqui e vão para `PROJECT_STATE.md`.

## P0 — críticos
| # | Item | Dif. | Tipo | Estado |
|---|---|---|---|---|
| P0-1 | Aplicar a migration 46 na homologação (sem efeito de comportamento; `enforce_plan_quotas=false`) | 1 | Autorização | Validada localmente nas duas ordens; aguarda autorização |
| P0-2 | Levar `claude/zellon-estabilizacao` à homologação e repetir a verificação dos editores lá | 1 | Autorização + acesso | Bloqueado: senha da conta demo fora do container |
| P0-3 | Decisões comerciais: preços, cotas por plano (`ai_credits_month`, `video_processing_minutes_month`), tetos de armazenamento prometidos × infraestrutura, limite de transcrição (600 s) | 1 técnica | Decisão | Aberto (NO-GO comercial até lá) |
| P0-4 | Plano de atualização da produção (13 → 51), com backup/restauração comprovados e rollback por migration | 4 | Técnica + autorização | Não iniciado |

## P1 — importantes
| # | Item | Dif. | Estado |
|---|---|---|---|
| P1-1 | Microfone real: executar o procedimento manual (`TEST_STATUS.md`) e cobrir permissão negada com teste automático | 2 | Procedimento pronto |
| P1-2 | Publicação real via Zernio (Meta/TikTok/YouTube) e métricas reais no Analytics | 3 | Depende de terceiros |
| P1-3 | Consolidar a cadeia em PRs de rascunho atualizados (#35 → base; #38; landing; dashboard; estabilização) e CI verde | 2 | Branch pronta, PRs não abertos |
| P1-4 | Atualizar `verificacao-editores.cjs` para a versão de 63 itens (a cópia versionada tem 61 e um check que contradiz a 5.4 P3) | 2 | Aberto |
| P1-5 | Testes de upload: usar `{ name, mimeType, buffer }` (Playwright por caminho descarta nomes não-ASCII) e criar E2E de nomes especiais | 1 | Aberto |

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
P0-1 + P0-2 (ambas só pedem sua autorização/acesso; risco baixo e reversível) → depois P1-3 (PRs de consolidação com CI).
