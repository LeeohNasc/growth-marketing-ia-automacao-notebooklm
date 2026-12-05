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
