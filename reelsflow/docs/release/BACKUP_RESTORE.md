# Zellon AI — Backup, restauração verificada e recuperação

> **Situação em 12/12/2026 (sprint final).**
> - O procedimento foi comprovado de novo em pilha local descartável: 82 tabelas idênticas, banco e arquivos íntegros. Evidência: `evidencias/BACKUP_ROLLBACK_2026-12-12.md` §2.
> - O rollback 35→19→35 resultou em catálogo idêntico (mesma evidência, §1). `scripts/release/apply-pending.sh` aplicou as 17 migrations, recusou o projeto errado (código 2) e, rodado de novo, aplicou 0 (`TEST_RESULTS.md` §3).
> - **Backup da PRODUÇÃO: NÃO executado.** Exige a senha do banco e a chave service_role da produção, que só você tem. Comando: `bash scripts/backup/run-production-backup.sh` na sua máquina, e me enviar só o `.evidencia.txt`.
> - Produção no plano **Free** do Supabase. A existência de backup automático diário não foi confirmada: confira em *Database → Backups*.
> - Inventário da produção (leitura, 12/12): 19 MB de banco, 172 MB em 57 objetos de Storage, 3 usuários e 2 workspaces. O backup completo leva poucos minutos.
>
> **Critério do GO:** `.evidencia.txt` da produção com "restauração isolada COMPROVADA (banco + arquivos)". Sem isso, NO-GO.


Data: 06/12/2026 · Scripts: `scripts/backup/backup-restore-verify.sh` + `scripts/backup/storage-files.mjs`

## 1. Status

| Item | Status |
|---|---|
| Procedimento (banco + arquivos + restauração isolada + verificação) | **Comprovado localmente** (origem = Supabase local com 82 tabelas e 109 arquivos) |
| Backup de **produção** | **NÃO executado.** Exige a senha do banco e a chave service_role, que ficam só na máquina do dono |
| Bloqueio P0 "backup restaurável" | **Continua aberto** até a execução abaixo imprimir `COMPROVADA (banco + arquivos)` |

## 2. Cobertura

| Objeto | Como é salvo | Verificação automática origem × restaurado |
|---|---|---|
| Esquema public/app (tabelas, views, funções, gatilhos, tipos) | `db dump` | corpo de cada função (md5), texto de cada gatilho |
| Dados public, auth (users, identities, sessões…), storage (objects, buckets com limites/MIME) | `db dump --data-only` | contagem + hash do conteúdo de **cada** tabela (82), independente da ordem das colunas |
| Papéis | `db dump --role-only` | lista de papéis |
| Políticas RLS public/app **e storage/auth** | dump + exportação do catálogo | texto completo de cada política; tabelas com RLS |
| Permissões (GRANT/REVOKE) | `grants.sql` do catálogo | ACL de cada tabela/sequência e função |
| Gatilhos da aplicação em auth/storage | `managed_triggers.sql` | incluídos em "gatilhos" |
| Jobs do pg_cron | `cron_jobs.sql` | nome, agenda e comando; destino exige **todos desativados** |
| Histórico de migrations do CLI | `migration_history.sql` | hash da tabela |
| Arquivos do Storage | download pela API → `storage/` + `storage_manifest.tsv` (sha256) | tamanho (e MD5 quando não multipart) na cópia; sha256 relido **do destino restaurado** |
| Referências banco → Storage | — | caminhos de `media_assets`/`editorial_cards` sem arquivo e arquivos sem referência: iguais na origem e no destino |

## 3. Problemas corrigidos no script (06/12)

1. Erros do `db dump` iam para `/dev/null` → agora vão para `execucao.log`, com URL, JWT e chaves mascarados.
2. Senha na linha de comando (visível em `ps`) → agora vai em `PGPASSWORD`; a URL sem senha segue para o CLI.
3. **Permissões não restauradas:** a tabela `audit_logs` e outras voltavam com acesso total para `anon`/`authenticated`. O `db dump` não reproduz os REVOKE. Isto foi detectado pela nova verificação e corrigido com `grants.sql`.
4. Histórico de migrations perdido. Sem ele, um `db push` futuro tentaria reaplicar tudo.
5. Gatilhos em `auth.users` e jobs do pg_cron ficavam de fora. Os jobs voltam **desativados**, porque o comando chama a Edge Function de produção.
6. A verificação só contava funções. Agora compara o corpo de cada uma, além de permissões e papéis.
7. O hash das linhas dependia da ordem das colunas, e o `verificacao.txt` acumulava execuções anteriores.
8. As portas 57921/57922 colidiam com outras pilhas locais. Agora `RESTORE_PORT_BASE` (padrão 58920) é configurável, e o script aborta se a porta estiver em uso ou coincidir com a origem.
9. Os arquivos do Storage não eram copiados. Agora são copiados e verificados por sha256.
10. Sem a parte do Storage, o resultado final é **PARCIAL** (código 3), nunca "COMPROVADA".

## 4. Evidência (local, 06/12)

```
tabelas: 82 idênticas, 0 diferentes
politicas OK (74) · rls OK (72) · grants OK (52) · funcoes OK (125) · gatilhos OK (51)
papeis OK (16) · extensoes OK (8) · cron OK (3, desativados no destino) · storage_refs OK
arquivos backup: 109 íntegros · arquivos verify (lidos do destino): 109 íntegros
RESULTADO: restauração isolada COMPROVADA (banco + arquivos)        exit=0
```

Testes negativos:
- um sha256 adulterado no manifesto → `1 com falha`, exit 2;
- `upload` para `*.supabase.co` sem `ALLOW_REMOTE_UPLOAD=1` → recusado;
- destino em porta ocupada ou igual à da origem → abortado antes do dump.

As 3 primeiras execuções acharam diferenças reais: permissões, histórico de migrations e um bug do próprio script. O script não aprova restauração incompleta.

## 5. RTO / RPO

| | Valor | Base |
|---|---|---|
| **RPO** | igual ao intervalo entre backups manuais. Hoje: **nunca houve backup de produção** | plano Free: sem backup automático e sem PITR |
| Tempo do backup de produção | ~3–6 min (inferência) | local: dump 8 s + restauração 1 s + stack ~1–2 min; produção tem 19 MB de banco + 172 MB em 57 arquivos, e o download depende da sua conexão |
| **RTO** da corrupção de dados (restauração para um projeto novo) | **~1–2 h** (inferência, não medido em nuvem) | criar projeto, aplicar os dumps, recriar segredos/Edge Functions, enviar 172 MB, apontar a Vercel |
| RTO de falha de app | minutos | promover o deploy anterior na Vercel |

## 6. Limitações reais (não protegidas pelo backup)

- **Segredos:** Vault `worker_tick_secret`, segredos das Edge Functions (Zernio etc.) e variáveis da Vercel. Só os **nomes** são salvos; os valores precisam estar no seu gerenciador de senhas.
- **Código das Edge Functions em produção** (worker-tick v7, delete-account, meta-data-deletion): baixar com `supabase functions download` (passo 2 do RC).
- **Configuração do projeto:** Auth (URLs, provedores, SMTP), limites e domínios. Fica no painel e não é exportada.
- **21 dos 57 arquivos** foram enviados em partes (multipart). Para eles, a cópia confere só o tamanho, não o MD5 da origem. O sha256 garante que o destino é idêntico ao backup, não que o backup é idêntico à origem byte a byte.
- **Consistência:** o dump não é instantâneo entre tabelas e arquivos. Faça-o sem uso ativo; o worker pode alterar jobs durante o dump.
- **Destino da prova:** a restauração verificada usa um Supabase **local**. A restauração para um projeto **na nuvem** segue o runbook, mas não foi exercitada.
- **Extensões:** as versões podem diferir entre a nuvem e o stack local (o script só registra AVISO).
- **Sigilo do backup:** a pasta contém dados pessoais (e-mails, hashes de senha) e arquivos de clientes. Guarde-a cifrada e fora do repositório (LGPD).

## 7. Próxima etapa autorizada (você, no Ubuntu do WSL2)

Um único comando faz tudo. Ele confere as ferramentas, pede as credenciais sem eco, testa a leitura, faz o backup e a restauração isolada, cifra com gpg AES-256, testa a decriptação e grava a evidência. Só então apaga a pasta aberta.

```bash
cd ~/criaflow/reelsflow && git pull && bash scripts/backup/run-production-backup.sh
```

Quando o script pedir, informe:
- o host do Session pooler (Painel → Connect);
- a senha do banco;
- a chave `service_role` (Settings → API Keys → Legacy).

Nada disso aparece na tela, entra no histórico ou vai para os logs. Ao terminar, envie **somente** o arquivo `~/criaflow-backups/<nome>.evidencia.txt`.

Na sessão de 06/12, o fluxo completo foi testado de ponta a ponta com origem local:
- COMPROVADA, 221 entradas no arquivo cifrado e decriptação OK, exit 0;
- senha com `@ : / # %` aceita;
- host inválido recusado;
- nenhum segredo na saída.

## 7b. Backup 100% na nuvem (GitHub Actions → Backblaze B2)

Workflow: `.github/workflows/reelsflow-backup.yml`. Scripts: `scripts/backup/ci-backup.sh`, `ci-tools.sh` e `selftest-source.sh`.

**Modos:**

| Modo | Origem | Destino | Quando roda |
|---|---|---|---|
| autoteste | Supabase descartável com as migrations e dados fictícios | rclone local | push na branch isolada ou manual |
| conectividade | produção, só leitura (TCP/HTTPS, login, privilégios de leitura, acesso ao destino) | — | push na branch isolada ou manual |
| backup | produção | Backblaze B2 | **só manual**, com confirmação `BACKUP-PRODUCAO`, só pelo dono do repositório, no ambiente `backup-producao` |

**Etapas de um backup:**
1. Dump e cópia dos arquivos, com restauração isolada e verificação (`backup-restore-verify.sh`).
2. Criptografia com gpg AES-256 (S2K SHA-512, 65M iterações). A frase-senha é passada por descritor, nunca na linha de comando.
3. Decifragem completa e conferência do sha256 de **cada** arquivo.
4. Remoção do conteúdo aberto.
5. Envio sem sobrescrita (`--immutable`) e releitura do destino com comparação de sha256.

**Logs públicos** (o repositório é público): os scripts rodam com `BACKUP_PUBLIC_LOG=1`, que não imprime contagens de linhas nem trechos de SQL. Os segredos são mascarados e o workflow não publica artifacts.

**Credenciais** (Settings → Environments → `backup-producao`):

| Tipo | Nome | Origem |
|---|---|---|
| Secret | `SUPABASE_DB_PASSWORD` | senha do banco |
| Secret | `SUPABASE_SERVICE_ROLE_KEY` | chave service_role (legacy) |
| Secret | `BACKUP_PASSPHRASE` | 24+ caracteres, guardada também no gerenciador de senhas |
| Secret | `B2_KEY_ID`, `B2_APPLICATION_KEY` | chave restrita a 1 bucket, sem `deleteFiles` |
| Secret | `B2_BUCKET` | nome do bucket |
| Variable | `SUPABASE_POOLER_HOST` | host do Session pooler, não secreto |

## 8. Runbook de rollback e recuperação

| Cenário | Ação |
|---|---|
| Migration falhou | É atômica: não deixa resíduo. Pare e não reaplique. O app V1 continua funcionando (comprovado). |
| App V2 com defeito | Vercel → *Promote* do deploy anterior (`dpl_C6dh…`). O esquema fica, porque é compatível. |
| Studio com defeito | Mesmo rollback do app; opcionalmente aplique `docs/rollback/20261204000027_down.sql`. |
| **Corrupção ou perda de dados** | Ver "Recuperação de dados", abaixo. |

### Recuperação de dados (sem sobrescrever produção)

1. **Congelar:** desativar os jobs (`select cron.alter_job(jobid, active := false) from cron.job;`). Isso exige sua autorização, porque altera produção.
2. Conferir `sha256sum -c SHA256SUMS` dentro da pasta do backup.
3. **Criar um projeto Supabase NOVO.** Não restaure por cima do atual: preserve-o para perícia.
4. Restaurar nele, nesta ordem, como no script:
   - `roles.sql` → `schema.sql`;
   - `session_replication_role = replica` → `data.sql` → `origin`;
   - `managed_policies.sql` → `managed_triggers.sql` → `cron_jobs.sql` → `grants.sql` → `migration_history.sql`.
5. **Arquivos:** com o destino na nuvem, os arquivos sobem pela API (`upload` regrava os metadados do objeto) e o sha256 é relido:
   ```
   STORAGE_URL=https://<novo>.supabase.co STORAGE_SERVICE_KEY=… ALLOW_REMOTE_UPLOAD=1 \
     node scripts/backup/storage-files.mjs upload <pasta>
   ```
6. Recriar os segredos (`worker_tick_secret` no Vault e os das Edge Functions), reimplantar as Edge Functions e ajustar a URL nos jobs do cron. Reativar os jobs só depois do item 7.
7. Comparar o projeto novo com o backup: rodar as consultas de `estrutura/` e conferir as contagens de `verificacao.txt`.
8. Apontar as variáveis da Vercel para o projeto novo e fazer o deploy (com autorização). Depois, smoke: login, Biblioteca e uma publicação real.

O modo `upload` e o passo 4 numa nuvem **não foram testados**. Teste-os primeiro num projeto descartável antes de depender deles.
