# CriaFlow V2.0 · RC1

Produção: **NO-GO**. A branch candidata não promove deploy nem autoriza alteração dos bancos existentes. A migration 28 e o PR #30 ficam separados.

## Antes de integrar

- [ ] Vincular aprovação do CI geral e homologação descartável ao commit de código candidato. Usar os logs e as capturas como evidência. Verificar Studio, Tela Dividida em 360 px, recuperação, Biblioteca e Composer.
- [ ] Confirmar escopo dos PRs e revalidar as bases. #22/#23/#24 precedem #25; a pilha segue por #26–#29 e incorpora #31. A ordem não autoriza a promoção da integração do Git.
- [ ] Validar a atualização da cobrança com legado representativo e catálogo correspondente. O ensaio de importação de checkout/eventos não substitui a reconciliação do histórico e das assinaturas.
- [ ] Obter aceite em preview com backend isolado, credenciais de teste, dados fictícios e sem publicação nem cobrança real.
- [ ] Provar backup recente e restauração do banco e arquivos dos dois projetos conforme [procedimento privado](RECUPERACAO_EXECUCAO_LOCAL.md).

## Antes de implantar

- [ ] Registrar os hashes e a localização privada da prova de recuperação, o ID do deploy frontend atual e o artefato/versão do worker conhecido como bom.
- [ ] Reconciliar o histórico real com os arquivos da release em leitura. Evitar reaplicar migrations só porque a versão registrada tem outro timestamp.
- [ ] Ensaiar pré-requisitos e 19–27 em cópia descartável. Validar pares de versões de frontend e worker compatíveis antes de promover; migration 26 precede worker com sincronização de métricas.
- [ ] Confirmar escopo e a janela autorizada de mudanças. Verificar o agendador, watchdog, filas, erros do worker e Storage após cada etapa. Fazer teste de edição/exportação sem publicar.

## Rollback

Se o app ou worker apresentar regressão, interromper a promoção. Usar o deploy frontend anterior e o worker conhecido como bom somente se ambos forem compatíveis com o schema já aplicado. Conferir jobs pendentes e idempotência antes de retomar. Não usar rollback destrutivo de schema como rotina, especialmente após escritas no Studio. Se houver corrupção ou incompatibilidade de dados, preservar o banco corrente, restaurar a cópia verificada em ambiente separado, comparar dados e objetos e planejar a recuperação com autorização específica.

## Avaliação visual

Enquanto não houver host isolado aprovado, baixar as [capturas fictícias do run validado](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47476185439/artifacts/15913779558). Para navegação local, usar checkout da RC1, Docker e `bash scripts/ux/ambiente-ux.sh` a partir de `reelsflow/` após instalar as dependências. O script sobe Supabase em loopback, cria credenciais fictícias e imprime o endereço local. Finalizar com `bash scripts/ux/ambiente-ux.sh parar`.

## Validação da candidata

Commit de código validado: `59bcce680912eb64470aee46c18d8bed86a73584`. O commit posterior de documentação não altera o código.

- [CI geral aprovado](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47477287449): build, typecheck, lint, banco/RLS, worker, unitários e E2E.
- [Homologação descartável aprovada](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47477287520): 12 testes de renderização e 41 verificações funcionais. [Capturas e relatórios](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47477287520/artifacts/15915405384).
- A reexportação da Tela Dividida a 360 px foi comprovada após persistir as duas origens e simular a expiração. O worker confirmou miniatura e MP4, e o Composer selecionou a mídia. A trava entre abas foi testada no mesmo navegador e origem. Ela não é um lock distribuído e não resolve edição simultânea em dispositivos diferentes.
- A importação fictícia de checkout/evento confirmou idempotência do evento processado, FK, proteção RLS, gatilho de catálogo e rollback. Ainda falta reconciliar assinaturas e histórico legado em cópia representativa. A restauração de backups reais e o preview navegável continuam pendentes.

## 05/12 · operação de desbloqueio

- [Ensaio direcionado de assinaturas aprovado](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47503970393) em PostgreSQL descartável até 27. Validou vínculo de preço legado ao catálogo, reprocessamento, leituras antigas, duplicação e rollback. A fixture parte da assinatura legada já representada no schema atual; a atualização integral do histórico divergente e das estruturas do ambiente existente permanece pendente.
- Conferi no [Usage da Vercel](https://vercel.com/leeohnasc/~/usage) uso zero de Sandbox no período exibido. Um projeto independente recebeu um sandbox temporário sem Git vinculado ou variáveis de produção. O Supabase local iniciou, o worker local iniciou, /login retornou 200 pelo proxy externo, cadastro e login fictícios pela API funcionaram e a chave de servidor local foi recusada no proxy público. O endereço é temporário e expira com a sessão. Aceite navegável pelo usuário ainda pendente.
- [Procedimento privado para as duas origens](RECUPERACAO_EXECUCAO_LOCAL.md#configuração-no-windows-e-execução) detalha WSL, ferramentas, credenciais locais, cópia em duas leituras, SHA-256, verificação pós-restauro e pacote age. Não houve acesso de transferência às origens reais nesta sessão. Backups e restauração reais seguem sem comprovação.
- **Produção: NO-GO.** Depois do aceite do preview, provar recuperação dos dois projetos e ensaiar a reconciliação completa do legado em cópia representativa antes de qualquer alteração de ambiente. A ordem técnica e o rollback permanecem nos itens desta página.

## Homologação final · 05/12

- [Preview descartável de avaliação](https://sb-2s3qacq9gxea.vercel.run/signup), URL com prazo da sessão (40 minutos desde a criação). Banco, worker e autenticação locais fictícios. Verificados: HTTP 200 em cadastro e login, autenticação fictícia pela API e bloqueio da chave de servidor pelo proxy. A aprovação funcional existente, 12 renderizações e 41 verificações, permanece no commit `59bcce6`.
- [Ensaio de histórico aprovado](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47537997943): 13 versões antigas simuladas remapeadas, somente 19–27 executadas, conta fictícia preservada, rollback e reaplicação. As assinaturas, preços e rejeição de evento antigo/duplicação também passaram no ensaio. Foi usado schema-base equivalente do repositório e um ledger sintético; não foi certificado reparo do Supabase CLI nem transformação in-place da migration 12 de homologação.
- A recuperação real permanece pendente. O verificador de duas cópias do Storage compara inventários, chaves, tamanhos e SHA-256. A comparação pode ser reutilizada após download do destino restaurado. A cópia de origem exige acesso de leitura e destino privado criptografado.
- **Produção: NO-GO.** Aceitar preview, comprovar banco e Storage dos dois projetos, validar a transformação de homolog específica da 12 e o plano de histórico no clone, autorizar janela, aplicar 19–27 no histórico reconciliado e verificar Worker/agendador antes de promover frontend. PR #30 e migration 28 separados. Aplicar o rollback documentado se houver regressão.
