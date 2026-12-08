# Backup privado e prova de recuperação

O workflow de homologação usa dados fictícios e publica apenas evidência sintética. Os backups reais ficam fora do GitHub, inclusive dos artifacts e caches. Usar um runner remoto para dados reais exigiria autorização para o executor e para um destino privado criptografado. O runner aprovado para CI sintético não resolve essas duas condições.

## Terminal autorizado

1. Usar um terminal Bash com Docker ativo e cliente PostgreSQL 17. Verificar com `docker info`, `psql --version` e `npx -y supabase@3.5.0 --version`. Usar um diretório privado em volume criptografado, fora da árvore Git. Executar separadamente para produção e homologação.
2. Obter a conexão de origem no painel Supabase e injetá-la em `SOURCE_DB_URL` pelo cofre ou prompt oculto local. Não usar `set -x`. Conferir o projeto pelo host/identidade da conexão sem exibir a URL completa. A credencial é exclusiva do processo de backup.
3. No diretório `reelsflow`, executar `umask 077` e `bash scripts/backup/backup-restore-verify.sh "$BACKUP_DIR/db"`. O script cria o destino local descartável e verifica hashes e contagens do banco. Não alterar o destino do script para um projeto existente. Bloquear saída do stack descartável para integrações reais. Revisar o log em privado, especialmente se a restauração falhar.
4. Copiar o bucket `media` separadamente com o cliente Supabase Storage/S3 autenticado pelo perfil de origem autorizado. Preservar o caminho e tipo MIME. Gerar um manifesto ordenado por chave com tamanho e SHA-256 de cada objeto. Validar a cópia contra uma segunda leitura da origem ou checksum explícito do provedor. ETag não deve ser presumido SHA-256. Refazer inventário antes e depois e resolver qualquer diferença.
5. Restaurar os arquivos em bucket descartável com a mesma estrutura, sem endpoints de produção. Ler de volta e comparar SHA-256 e tamanho. Conferir correspondência com as referências de mídia restauradas e realizar uma leitura autenticada de amostra. Guardar o manifesto, arquivos e dumps criptografados no destino privado e compartilhar somente resultados agregados.
6. Repetir para a segunda origem. Marcar como comprovada somente a origem que tiver dump, restauração de banco, cópia e leitura dos arquivos validadas. Uma execução com dados fictícios não altera esse estado.

Referência primária: [Supabase Database Backups](https://supabase.com/docs/guides/platform/backups). O script do projeto restaura o banco; os arquivos transferidos exigem a verificação independente descrita acima.

## Configuração no Windows e execução

1. No PowerShell como administrador, execute `wsl --install -d Ubuntu`. Reinicie se solicitado. No Ubuntu, instale [Docker Engine](https://docs.docker.com/engine/install/ubuntu/), [PostgreSQL Client 17](https://www.postgresql.org/download/linux/ubuntu/), [Node.js 22](https://nodejs.org/en/download) e [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html). Instale `age`, Git e utilitários com `sudo apt install age git ca-certificates curl`. Confirme que `docker info` funciona na sua conta.
2. Clone a branch `codex/criaflow-v2-rc1` e entre em `reelsflow/`. Em volume privado criptografado, crie dois diretórios novos, separados, fora do clone. Use `umask 077`. Gere a identidade uma única vez com `age-keygen -o /caminho/privado/identidade.agekey` e guarde a chave privada em cofre separado. Defina `AGE_RECIPIENT` com o destinatário público.
3. Para cada origem, configure `BACKUP_DIR` para seu diretório novo. No painel Supabase, use **Connect → Session pooler** e confirme o projeto. Injete a URL por prompt oculto: `read -r -s -p 'URL do banco: ' SOURCE_DB_URL; echo; export SOURCE_DB_URL`. Em **Storage → Configuration → S3**, copie endpoint e região. Configure `aws configure --profile criaflow-producao` ou `criaflow-homolog` e exporte `AWS_PROFILE` com o perfil correspondente. Prefira credencial restrita à leitura. Chaves S3 de projeto têm acesso amplo: mantenha-as no provedor seguro da estação e revogue após o uso. Exporte `S3_ENDPOINT` para a origem exata.
4. Execute os comandos abaixo em Bash. Não use `set -x`. Aguarde o término e confira a prova de restauração do script antes de passar para o Storage.

```bash
set -euo pipefail
umask 077
export AWS_PAGER=''
bash scripts/backup/backup-restore-verify.sh "$BACKUP_DIR/db"
aws s3api list-objects-v2 --bucket media --endpoint-url "$S3_ENDPOINT" --output json > "$BACKUP_DIR/s3-before.json"
aws s3 sync s3://media "$BACKUP_DIR/media" --endpoint-url "$S3_ENDPOINT" --only-show-errors
aws s3 sync s3://media "$BACKUP_DIR/recheck" --endpoint-url "$S3_ENDPOINT" --only-show-errors
aws s3api list-objects-v2 --bucket media --endpoint-url "$S3_ENDPOINT" --output json > "$BACKUP_DIR/s3-after.json"
(cd "$BACKUP_DIR/media" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum) > "$BACKUP_DIR/media.sha256"
(cd "$BACKUP_DIR/recheck" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum) > "$BACKUP_DIR/recheck.sha256"
cmp "$BACKUP_DIR/media.sha256" "$BACKUP_DIR/recheck.sha256"
```

5. Compare os inventários normalizados por chave, tamanho e ETag e compare os tamanhos locais. Capture ContentType de origem por `head-object`. Em outro destino descartável local, com o banco restaurado e sem egress para Stripe/Zernio, restaure os arquivos com as chaves e MIME originais. Baixe novamente a partir do destino, compare SHA-256 e tamanhos e verifique as referências de mídia e uma leitura autenticada. O script de banco encerra seu stack; ele não prova o retorno dos binários.
6. Empacote apenas banco, mídia, manifestos e evidências privadas. Exemplo: `tar -C "$BACKUP_DIR" -cf - db media media.sha256 s3-before.json s3-after.json | age -r "$AGE_RECIPIENT" -o "$BACKUP_DIR.tar.age"`. Inclua os metadados MIME e o relatório no pacote final. Confira a abertura com `age -d -i /caminho/privado/identidade.agekey "$BACKUP_DIR.tar.age" | tar -tf - > /dev/null` e gere `sha256sum "$BACKUP_DIR.tar.age"`. Envie somente o relatório agregado e o hash ao Work. Repita para a outra origem e limpe as variáveis com `unset SOURCE_DB_URL AWS_PROFILE S3_ENDPOINT`.

## Verificação automática

No Windows, a conferência dos binários pode ser executada em PowerShell com Node.js e AWS CLI, sem WSL ou Docker. Depois de gerar os inventários S3 de antes/depois e baixar as duas cópias, execute na pasta reelsflow:

```powershell
node scripts/backup/verify-storage-copy.mjs "$env:BACKUP_DIR/s3-before.json" "$env:BACKUP_DIR/s3-after.json" "$env:BACKUP_DIR/media" "$env:BACKUP_DIR/recheck" > "$env:BACKUP_DIR/storage-validation.json"
if ($LASTEXITCODE -ne 0) { throw 'Falha na verificação dos arquivos do Storage' }
```

O relatório contém as chaves privadas dos objetos e deve ficar dentro do volume criptografado com os dumps. Repita a verificação trocando a segunda cópia pelos arquivos baixados do destino restaurado. Mantenha a exportação de MIME separada.

## Alternativa ao WSL para os bancos

Uma máquina Ubuntu **privada já autorizada** com Docker, cliente PostgreSQL 17, CLI do Supabase e volume criptografado pode executar exatamente o mesmo procedimento. Copie apenas o repositório e configure os segredos no cofre da máquina, separados por projeto. Retorne hashes de pacotes criptografados e o resultado agregado. O sandbox público de preview e o runner do repositório público ficam reservados a dados fictícios. Em plano Supabase com backups gerenciados, verifique **Database → Backups**; o dump/backup do provedor não inclui os objetos binários, e qualquer restauração deve ir para um destino novo autorizado. Em plano Free, use dump lógico da CLI.

## Decisão de execução sem WSL (05/12)

- Preferência: executor Linux privado já disponível, com disco criptografado, sem exposição pública, usando o script existente. Não criar infraestrutura paga nem enviar segredos por chat. Um runner self-hosted pode ser usado somente em máquina privada, com workflow revisado e sem artifacts/caches contendo dados reais; não anexá-lo ao repositório público.
- Windows nativo: pode-se iniciar pela cópia de Storage com AWS CLI v2, Node e PowerShell, sem WSL. Usar duas pastas novas em volume criptografado e executar a validação automática acima. Antes de baixar, confirmar endpoint e perfil por projeto; não reutilizar pasta de outro projeto. Verificar código de saída de cada comando AWS e Node. Não publicar o JSON de manifesto. A restauração no destino descartável continua obrigatória.
- PostgreSQL 17 nativo para Windows permite um dump lógico complementar via pg_dump/pg_restore e inspeção do catálogo, mas não equivale ao procedimento Supabase de roles, schema, dados e objetos gerenciados. Não marcar backup restaurável por esse dump sozinho. Para o procedimento completo, manter o executor Linux privado (local ou remoto autorizado). Referência: https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore.
- A documentação oficial também descreve GitHub Actions (https://supabase.com/docs/guides/deployment/ci/backups). Não executar com dados reais no workflow público existente; primeiro autorizar executor e destino privado criptografado, confirmar retenção/controles e revisar scripts/segredos. O conector Supabase de leitura não transfere os binários nem substitui essas condições.

### Pré-execução e critérios de aceite

Usar diretórios vazios por execução e verificar espaço para duas cópias locais do Storage, dump, stack descartável e pacote final. Registrar projeto, horário UTC e hash do commit. Evitar alterações concorrentes nas origens durante captura; as três operações de dump não compartilham necessariamente um único snapshot e o comparador verifica a origem em momentos posteriores. Se houver variação, interromper e repetir em uma janela autorizada consistente. Revisar também o histórico de migrations, funções/triggers (definições, não só contagens), grants, RLS, referências, extensões, configurações externas e segredos necessários à recuperação; o script atual não prova todos esses itens. O log e os dumps ficam privados. Não tratar backup do código como backup de dados.

Validação independente do verificador Node com fixture fictícia (05/12): cópia íntegra de 3 bytes aprovada; arquivo adulterado de mesmo tamanho rejeitado; alteração de ETag no inventário rejeitada. Não comprova transferência real, MIME ou restauração do bucket. Para cada projeto, exigir relatório agregado de dump, restauro, contagens, diferenças zero ou justificadas, leitura dos arquivos restaurados, SHA-256 e localização privada do pacote. Sem esses itens: NO-GO.
