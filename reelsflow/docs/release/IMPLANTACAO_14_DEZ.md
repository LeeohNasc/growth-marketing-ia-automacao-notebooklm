# Sequência de implantação: migrations 19–35, worker e app

Data: 14/12/2026.

**Só pode ser executada com a sua autorização expressa.** Nada desta sequência foi executado em produção.

- Produção hoje: 13 migrations (1–11, 15, 17).
- Pendentes: **19–35 = 17**. A 35 entrou no sprint final.
- Homologação: 1–11, 15, 17 e 19–35, todas aplicadas e testadas.

## Antes (D-0, cerca de 30 min)

| # | Passo | Quem | Como verificar |
|---|---|---|---|
| 1 | Backup lógico da produção na sua máquina: `bash scripts/backup/run-production-backup.sh` | você | o arquivo `.evidencia.txt` diz "restauração isolada COMPROVADA" |
| 2 | Confirmar que existe backup diário no painel (Database → Backups) | você | data do último backup |
| 3 | Leitura da produção: publicações nos próximos 60 min e resíduos de B1 (`scheduled` em campanha `completed`) | eu, só leitura | lista vazia, ou fila pausada (`queue_paused`) durante a janela |
| 4 | `DB_URL=… EXPECT_REF=mxeazufhstmdvpvhfjhw bash scripts/release/apply-pending.sh --dry-run` | você, ou eu com autorização | lista exatamente as 17 pendentes e nenhuma migration estranha no histórico |

## Janela (cerca de 15 min; recomendação: horário de pouco uso)

1. **Migrations:** `DB_URL=… EXPECT_REF=mxeazufhstmdvpvhfjhw bash scripts/release/apply-pending.sh`
   - Aplica uma por transação, grava o histórico e para no primeiro erro.
   - Usa `lock_timeout` de 10 s.
   - A 28 reescreve `media_assets`: em banco vazio leva menos de 1 s; na produção depende do volume.
   - **Nunca usar `supabase db push`.**
2. **Worker:** implantar `worker-tick` do commit final, com o arquivo `supabase/functions/worker-tick/index.ts` e o bundle.
   - Conferir os logs: `tick done` sem erro por 5 min.
   - A versão atual da produção (v7) está guardada em `docs/rollback/worker-tick-prod-v7/` para rollback.
3. **App:** fazer o deploy de produção do projeto Vercel `reelsflow` a partir da branch, ou depois do merge, que exige a sua autorização.
   - As variáveis do Preview já estão separadas (feito em 12/12).
4. **Fumaça (10 min):**
   - login;
   - Biblioteca;
   - Composer com uma conta de teste;
   - Fila: "Tentar novamente" em um item em revisão;
   - Assinatura: a página abre;
   - cabeçalho `content-security-policy` presente;
   - cookie com `Secure`.

## Critérios de rollback e como fazer

| Sinal | Ação |
|---|---|
| Erro numa migration | O script para e a transação daquela migration é desfeita. Avaliar o erro. Para voltar tudo: `docs/rollback/*_down.sql` em ordem reversa a partir da última aplicada. A 19 é só documental e não deve ser revertida. Cadeia testada: 35→19→35 com catálogo idêntico. |
| Worker com erro repetido | Reimplantar a v7 de `docs/rollback/worker-tick-prod-v7/` |
| App quebrado | Na Vercel, "Promote" do deploy de produção anterior. É instantâneo e não mexe no banco. |
| Perda de dados | Restaurar o backup do passo 1 num projeto **novo**, nunca sobre a produção, e comparar antes de decidir. |

Evidências: `docs/release/evidencias/BACKUP_ROLLBACK_2026-12-12.md`.
