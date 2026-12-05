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
