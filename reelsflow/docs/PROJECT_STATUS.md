# CriaFlow V2.0 · ponto de retomada

Atualizado em 05/12/2026. Prazo 14/12/2026. Base validada: PR #31, commit `bc8ed30e5067d381a18354ffffa7c2e3ab1fed12`. CI nº 232, execução [47427932778](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47427932778).

| Prioridade | Etapa | Estado | Evidência |
|---|---|---|---|
| P0 | Backup e restauração | BLOQUEADO | Inventários SQL conferidos. Sem dumps, cópias binárias ou restauro observado. |
| P0 | Migrations | BLOQUEADO | 13 versões de produção coincidem com o snapshot de 02/12 pelos hashes. Homologação requer reconciliação antes de avançar. |
| P1 | CI e build | VALIDADO | Typecheck, lint, unitários, banco/RLS, worker, build e E2E passaram no #31. |
| P1 | Preview e homologação funcional | BLOQUEADO | Preview existente compartilha configuração Supabase com produção e tem configuração Stripe. Ainda não há preview isolado do #31. |
| P2 | MP3/M4A | ADIADO | PR #30 e migration 28 separados. |

A Tela Dividida foi implementada no #31 e testada pelo CI disponível. A retomada de exportação e miniatura na Biblioteca com Edge ainda exigem homologação funcional. O #31 está em rascunho sobre o #29. Ordem: #22/#23/#24 antes do #25, depois #26 → #27 → #28 → #29 e a correção #31. Revalidar bases e gatilhos de deploy antes de integrar. Nenhum merge ou deploy nesta etapa.

## Recuperação e isolamento

- O inventário do bucket media retornou 57 objetos e 180.194.561 bytes em produção, 68 objetos e 184.068.986 bytes em homologação. São contagens e tamanhos de metadados.
- O script versionado `scripts/backup/backup-restore-verify.sh` foi conferido pelo blob `f092007aa1f48d6f3b09c018bc7d2b330a4485c1`. A cópia local disponível deve ser conferida com o blob do GitHub antes da execução.
- O ambiente Windows isolado executa Node.js, mas não oferece Docker e ferramentas PostgreSQL. Git Bash falha com 0xC0000022 e o registro npm falhou com ENOTFOUND. O conector Supabase foi útil para inventário e histórico, sem operação de exportação completa. GitHub Actions executou o CI com dados sintéticos. Usar credenciais e dumps reais em runner remoto requer um executor e destino privado autorizados.
- Em homologação, a migration antiga 12 já criou `billing_checkout_sessions` e `billing_events`. A migration 22 declara ambas com CREATE TABLE sem guarda de existência. Isso confirma a colisão. Comparar constraints, índices, RLS, funções e dados em cópia descartável, preservar as estruturas antigas e aplicar somente um caminho de reconciliação testado. Consultar também `docs/HISTORICO_MIGRATIONS.md`.
- Próxima ação executável: em terminal autorizado com Docker ativo, cliente PostgreSQL 17 e acesso ao Supabase CLI, executar o script para cada origem com diretórios privados separados e credenciais injetadas localmente. Exportar o bucket media à parte, gerar manifesto SHA-256 por objeto e validar a restauração em destino descartável sem egress para publicação ou cobrança. Não restaurar sobre nenhum dos dois projetos originais.
- Após comprovar recuperação, ensaiar pré-requisitos e migrations 19–27 em cópia descartável. Configurar preview do #31 com Supabase de homologação e sem Stripe ou conectores sociais reais. Validar upload, timeline, exportação, retomada, miniatura, abertura no Composer e agendamento isolado antes de integrar.

## Execução independente em CI

- Run [47475343117](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47475343117), commit `eb24376`. Workflow inicia Supabase local descartável, valida presença da 27 e ausência da 28 e tenta salvar evidência fictícia. Conferir etapas e artifacts do run antes de reportar aprovação.
- O teste de Tela Dividida avança o timestamp em banco descartável para reproduzir uma interrupção antiga, tenta recuperar e verifica a miniatura no Storage. O fluxo integral do Studio reutiliza o roteiro existente, que inclui Biblioteca e Composer.
- `supabase/recovery/import-legacy-billing-data.sql` é uma etapa de importação para destino atualizado, executada pelo operador em transação explícita. Não é uma substituição da migration 22 nem reconciliação in-place. A fixture testa duas tabelas do legado e rollback. Faltam compatibilidade das assinaturas, funções, história e catálogo real antes de qualquer intervenção em homologação existente.
- O preview navegável permanece sem publicação. O Supabase do runner usa loopback e é destruído ao final. Consultar os artifacts de captura produzidos pelo CI, quando disponíveis.
- Execução privada dos backups reais: [RECUPERACAO_EXECUCAO_LOCAL.md](RECUPERACAO_EXECUCAO_LOCAL.md). Nenhuma restauração com dados reais foi comprovada.

### Evidência observada

- [Run 47475179884](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47475179884): 12 testes de renderização passaram; Supabase descartável iniciou com migrations até 27. O worker confirmou o MP4 H.264/AAC e a miniatura; o Composer abriu com a mídia exportada. A etapa completa falhou por falta do vídeo fictício longo. [Capturas e log parcial](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47475179884/artifacts/15914081287).
- O arquivo longo passou a ser gerado por FFmpeg em CI. O ensaio de importação também foi corrigido após PostgreSQL rejeitar FKs de tabelas temporárias para tabelas permanentes; as FKs do destino continuam ativas.
- [Run 47475670722](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47475670722), commit `a26e8e2`, contém ambas as correções. Consultar os resultados desse run para a validação final da Tela Dividida e do rollback.
