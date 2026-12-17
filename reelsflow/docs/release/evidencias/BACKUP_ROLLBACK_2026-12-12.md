# Evidências — backup/restauração e rollback das migrations (Fase 9.1)

Data da execução: 12/12/2026 · Código: `436baea` (branch `claude/zellon-redesign`) · **Nenhuma operação em produção.**

## O que estas evidências provam e o que NÃO provam

| Prova | Resultado | Limite |
|---|---|---|
| Os scripts de backup (`scripts/backup/backup-restore-verify.sh`) geram um pacote que restaura banco + Storage idênticos | **Comprovado** em origem local descartável com dados fictícios | **Não** prova que exista backup da produção hoje, nem o tempo de restauração com o volume real |
| Cadeia de migrations 19→34 sobe, desce (34→19) e sobe de novo sem perda de objeto | **Comprovado** em Postgres 16 local efêmero | Shim local (sem pg_cron/pg_net/Vault); rollback de 28 só funciona sem áudios na Biblioteca; down de 19 é documental (não reverter) |
| Homologação tem exatamente as migrations do repositório | **Comprovado** (leitura do histórico da demo `oejdfucnvrsusdbjkfmm`: 1–11, 15, 17, 19–34) | Versão da 34 na demo é `20261212003932` (aplicada via MCP; nome igual) |

## 1. Rollback das migrations — `bash scripts/release/rollback-chain.sh`

Saída (avisos NOTICE do shim removidos; caminhos locais mascarados):

```
execução: 2026-12-12T17:32:10Z
commit: 436baea
postgres: /usr/lib/postgresql/16/bin
up 1..34 OK
down 34 OK; down 33 OK; down 32 OK; down 31 OK; down 30 OK; down 29 OK; down 28 OK; down 27 OK; down 26 OK; down 25 OK; down 24 OK; down 23 OK; down 22 OK; down 21 OK; down 20 OK; down 19 OK; objetos base17=856 chain=856
657c657
< fn public.meta_data_deletion(p_meta_user_id text) 34db366f17a180ac3735e442825a44c9
---
> fn public.meta_data_deletion(p_meta_user_id text) ed29f3fcd646665a1252a0e50b9952f6
re-up 19..34 OK
CATÁLOGO após reaplicar == 1..34: IGUAL

real	0m6.039s
user	0m2.978s
sys	0m1.060s
```

Leitura:
- `objetos base17=856 chain=856`: após descer 34→19, o catálogo (colunas, funções por md5 de `pg_get_functiondef`,
  políticas, gatilhos, restrições, índices, buckets, enums) tem o mesmo número de objetos que um banco só com 1..17.
- Única diferença: `public.meta_data_deletion` — esperado; a 19 corrige um bug e o down documental não a reverte.
- Reaplicar 19..34 volta a um catálogo idêntico ao de 1..34.
- Tempo total: ~6 s (banco vazio). Em produção, a 28 reescreve `media_assets` (ver revisão do PR #35).

## 2. Backup e restauração isolada — `selftest-source.sh` + `backup-restore-verify.sh`

Origem: Supabase local descartável (`rfsource`) com todas as migrations, 1 usuário fictício e 3 arquivos aleatórios.
Destino: outro Supabase local descartável (`rfrestore`), apagado ao fim. Saída (URLs e chaves locais mascaradas):

```
1/6 dump (papéis, esquema, dados) + objetos fora do db dump
   716K em 7 s · políticas gerenciadas 4 · gatilhos 1 · cron 0 · segredos (nomes) 1
2/6 arquivos do Storage
   arquivos backup: 3 íntegros, 0 com falha
3/6 Supabase descartável (projeto rfrestore, portas 58920–58929, só local)
4/6 restauração
   ok em 1 s
5/6 verificação origem × restaurado
   tabelas: 82 idênticas, 0 diferentes
   politicas    OK (74 itens)
   rls          OK (73 itens)
   grants       OK (53 itens)
   funcoes      OK (134 itens)
   gatilhos     OK (58 itens)
   papeis       OK (16 itens)
   extensoes    OK (8 itens)
   cron         OK (0 itens)
   storage_refs OK (1 itens)
   arquivos verify: 3 íntegros, 0 com falha
6/6 limpeza do Supabase descartável
RESULTADO: restauração isolada COMPROVADA (banco + arquivos)

real	0m33.991s
user	0m16.567s
sys	0m3.951s
```

Pacote gerado (local, não versionado; contém só dados fictícios): 14 arquivos com `SHA256SUMS`
(`data.sql`, `grants.sql`, `managed_policies.sql`, `managed_triggers.sql`, `cron_jobs.sql`, `migration_history.sql`, …).

## 3. O que falta para considerar o backup de PRODUÇÃO validado (exige você)

1. Supabase (produção) → *Database → Backups*: confirmar plano com backup diário e a data do último. **Só olhar.**
2. Na **sua máquina** (Linux/WSL2/macOS, com Docker): `bash scripts/backup/run-production-backup.sh`. O script pede
   host do pooler, senha do banco e chave service_role **sem eco** (nada no chat, histórico ou logs), só LÊ a produção,
   restaura num Supabase local descartável, cifra o pacote com gpg e grava `<backup>.evidencia.txt` sem dados pessoais.
   O pacote cifrado fica num destino privado seu — **nunca** em artifact do GitHub nem neste repositório.
3. Me envie apenas o `.evidencia.txt` (ou o resumo dele): contagens de tabelas/políticas/arquivos e o tempo total = RTO
   medido com o volume real.
