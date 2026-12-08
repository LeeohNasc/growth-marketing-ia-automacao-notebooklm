# CriaFlow V2.0 · preparação da RC2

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

## Revisão independente · 05/12 — critérios de liberação

- [x] CI sintético já aprovado no código 59bcce6; não repetir suíte integral sem mudança de código.
- [x] Logs do run 47537997943 conferidos: checkout f708f9d88ad8005d348de2d65dca28dfee729a66, 13 versões remapeadas em ledger fictício, 19–27 aplicadas, registro preservado e rollback/reexecução. O PostgreSQL shim não agenda pg_cron/pg_net/vault; a prova não cobre o worker agendado real.
- [x] Cadastro do segundo sandbox aberto no navegador; prazo de sessão de 40 minutos, sem persistência. Acessibilidade observada não garante disponibilidade futura. Aceite pelo proprietário e avaliação funcional adicional de ponta a ponta continuam pendentes; não prolongar nem recriar sem verificar quota.
- [x] Verificador Node de Storage executado com fixture sintética: sucesso em cópia íntegra e falha esperada em alteração de conteúdo de mesmo tamanho e ETag. Não comprova backup real.
- [x] PR #30 consultado: aberto, rascunho, não mesclado. Manter separado.
- [ ] Executor privado autorizado, credenciais das duas origens e destino criptografado, conforme procedimento atualizado. Sem estes não executar dumps reais em runner público/sandbox de preview.
- [ ] Clonar/reproduzir estrutura legada específica da homologação (migration 12, tabelas e funções de cobrança, catálogo, grants/RLS e histórico), povoar com fixtures representativas e demonstrar transformação sem perda, comparação de schema/ledger, reaplicação e rollback. O ensaio de produção sintética não encerra este item.
- [ ] Provar restauração de banco e Storage de cada origem; guardar relatório agregado privado, checksums e evidência de leitura. Capturar também versões e configurações de infraestrutura e integrações, sem segredos no Git.

### Ordem operacional após aprovação dos bloqueios

1. Congelar candidato por SHA; conferir bases e escopo dos PRs #22–24 → #25–29 → #31; manter #30/28 fora. Registrar versão em execução, IDs dos deploys e worker anterior; verificar filas, tarefas atrasadas e saúde. Obter aprovação explícita da janela e plano de rollback.
2. Capturar backup consistente recente e repetir validação; ensaiar plano histórico em clone comprovado. Não corrigir ledger por número ou timestamp sem equivalência demonstrada. Bloquear novos jobs/escritas conforme janela autorizada e reconciliar jobs já iniciados sem duplicar publicações.
3. Aplicar somente migrations aprovadas e ausentes 19–27 na sequência, com verificações antes/depois. Interromper em qualquer erro ou mudança inesperada. Não aplicar 28.
4. Atualizar Worker/Edge Functions compatíveis, conferir watchdog, agendador, filas, credenciais e métricas; migration 26 precede worker de métricas. Validar frontend candidato com backend isolado antes de promover. Publicação real somente com autorização específica.
5. Promover frontend somente após Go explícito; observar erros, auth/RLS, uploads, render, miniaturas e Composer, sem disparar publicações ou cobranças reais durante smoke. Registrar resultado e versão.
6. Se falhar: congelar avanço e novas tarefas, preservar logs e estado dos jobs; voltar frontend/worker apenas se compatíveis com schema vigente. Não reverter schema destrutivamente. Em corrupção/incompatibilidade, preservar origem e restaurar em destino separado e comparar; planejar reconciliação de escritas posteriores e retomada com aprovação. Não sobrescrever banco existente automaticamente.

**Decisão permanece NO-GO para produção.** Nenhuma alteração dos bancos existentes, integração em main ou promoção autorizada por esta revisão.

## Operação final · 05/12

- [Ensaio da migration 12 original](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47539820273): o runner conferiu o blob histórico, aplicou 12 sobre a base até 10 e transportou registros fictícios de assinatura, checkout e evento para um banco novo em 27. Confirmou catálogo, replay, rollback e reaplicação. O DDL antes/depois da importação permaneceu igual ao destino canônico (dump de esquema sem donos e ACLs); a permissão de leitura de eventos para authenticated foi verificada separadamente. O caminho testado é reconstrução em destino novo, não alteração in-place. O inventário completo e a restauração dos dados reais permanecem obrigatórios.
- Preview descartável: [cadastro](https://sb-2s3qacq9gxea.vercel.run/signup) respondeu 200 na verificação. Expiração prevista 13h23 de São Paulo. Dois projetos Supabase estão ativos e os dois slots Free estão ocupados. Não há deploy persistente isolado disponível com essa configuração. Não pausar ou reusar os bancos existentes.
- Recuperação real: [capture-private.sh](../scripts/backup/capture-private.sh) reúne backup/restauro SQL, dupla leitura do Storage, comparação de inventários e SHA-256 e pacote age. Sintaxe Bash conferida. Não executado contra origens reais. Ainda é necessário verificar leitura dos binários após restauração conjunta com o banco e a abertura do pacote criptografado. Executar em host Linux privado já autorizado, ou Codespace pessoal de repositório privado com franquia confirmada, gasto adicional bloqueado e porta privada, sem credenciais/artifacts em Actions de repositório público. Encerrar e limpar a sessão após exportar o pacote por canal privado.
- Na estação privada, entre em `reelsflow/`, configure dois perfis AWS de leitura e `AGE_RECIPIENT` com a chave pública. Para cada origem: `bash scripts/backup/capture-private.sh REF 'ENDPOINT_S3_DO_PAINEL' PERFIL_AWS '/volume-criptografado/pasta-nova'`. O script solicita a URL do banco sem eco. Siga [o procedimento de verificação pós-restauro](RECUPERACAO_EXECUCAO_LOCAL.md). Não enviar credenciais, caminhos de objetos, dumps ou chaves privadas pelo chat.
- **NO-GO para produção.** Primeiro provar recuperação dos dois projetos e aceitar o preview. Em homologação, aplicar a rota de reconstrução apenas em destino novo autorizado, com manifestos e conferência dos registros/objetos reais. Validar a correspondência do histórico em clone; aplicar sequência 19–27 na janela autorizada, com Worker/agendador verificados e promoção de frontend por último. Preservar versões anteriores compatíveis e preparar retorno a partir de cópia isolada se os dados divergirem. PR #30 e migration 28 seguem separados.

## Evidência pós-auditoria

- O verificador do pacote privado confere o SHA-256 do arquivo age, extrai em diretório novo e recalcula o manifesto dos objetos a partir da cópia recuperada. A extração de arquivos não comprova a restauração em um serviço Storage nem o restore PostgreSQL a partir do pacote.
- Execute em um host Linux privado com volume criptografado fora do repositório. Instale Bash, PostgreSQL Client, Docker/CLI Supabase para o ensaio de banco, Node.js, AWS CLI v2, age e GNU tar/coreutils. Use uma sessão administrativa autorizada só para preparar as dependências, e execute a verificação como operador comum. Configure o perfil AWS de leitura e informe a URL PostgreSQL de leitura apenas no prompt privado do script de captura. Entregue a chave pública em AGE_RECIPIENT e mantenha a chave privada em custódia separada.
- Para cada projeto, execute capture-private.sh conforme o runbook. Após transportar o pacote criptografado e seu checksum ao executor de recuperação, configure AGE_IDENTITY_FILE com o caminho local da identidade e execute `bash scripts/backup/verify-private-package.sh /volume/projeto.tar.age /volume/readback-projeto`. O diretório de destino deve ser novo, com pai privado já criado. O pacote contém material privado mesmo após a extração e deve permanecer sob custódia.
- Restaure o banco a partir dos dumps extraídos e recarregue os objetos em um Storage descartável compatível. Compare RLS, permissões, dados, referências e hashes após download desse destino. Aplique e reverta as migrations apenas nas cópias restauradas.
- Aceite do #32 permanece separado. Na frente de conectores, a ação de remoção/desconexão exige correspondência com o workspace da página antes de invocar o RPC responsável pela autorização. Interoperabilidade Zernio real e Stripe Sandbox permanecem no checklist de aprovação.
