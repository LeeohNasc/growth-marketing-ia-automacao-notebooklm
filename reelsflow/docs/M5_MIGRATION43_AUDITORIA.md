# M5 — Auditoria da Migration 43 (`20261220000043_studio_transcripts.sql`)

**Fato:** a 43 **já está aplicada** em homolog (`oejdfucnvrsusdbjkfmm`, versão `20261215205955`), sob a autorização anterior. Nesta etapa **nada foi aplicado remotamente**; a auditoria foi feita no Postgres local e por leitura em homolog.

| Aspecto | Resultado | Evidência |
|---|---|---|
| Tabelas: `transcribe_settings` (1 linha), `transcribe_jobs`, `studio_transcripts` | PASS | migration; RLS ligada nas 3 |
| RLS/permissões | PASS | settings sem acesso; jobs: select de colunas para membros; transcripts: select para membros; nenhum insert/update direto | transcribe.test |
| `security definer` + `search_path=''` | PASS em todas as funções | migration |
| Desligada por padrão | PASS — `enabled=false` recusa **antes** de qualquer contagem | homolog: usado 0; teste de rota "enabled=false" |
| Teto acumulado 600 s (homolog) | PASS — `total_seconds_cap=600`, monotônico, nunca devolvido; mínimo cobrado 10 s; 595 + 10 → recusa; 600/600 → recusa sem mudar contador | testes de rota (2) + leitura em homolog |
| Cache/idempotência | PASS — chave única (workspace, mídia, **sha256**, idioma, modelo, versão do motor); 2ª chamada não custa | testes de cache |
| Concorrência | PASS — trava consultiva global; concorrência por usuário (padrão 1); 4 pedidos simultâneos → só 1 chega ao provedor | teste de rota novo |
| Job órfão | PASS — `stale_after` 10 min marca `timeout` e cobra a estimativa | migration |
| Exclusão/retenção | PASS — mídia na lixeira apaga transcrições (gatilho); FK `on delete cascade` por workspace e mídia; jobs mantêm histórico de custo com `set null` | migration + transcribe.test |
| Compatibilidade | PASS — só acrescenta; única alteração em tabela anterior: coluna opcional `ai_workspace_settings.transcribe_daily_seconds_cap` | migration |
| **Abuso: gastar o teto chamando `transcribe_begin` direto** | **FAIL (Alta, latente)** — qualquer editor poderia consumir os 600 s sem transcrever **quando ligada**. Hoje não explorável (desligada). Corrigido pela **migration 44** (local) | ai-abuse.test |

## Rollback e o contador
`docs/rollback/20261220000043_down.sql` apaga `transcribe_settings` → **o contador acumulado é perdido**; reaplicar a 43 recria com `total_seconds_used = 0` (o teto "zera"). Nesta auditoria o rollback passou a:
- imprimir o estado do contador antes de apagar (para restauração manual);
- **recusar** rodar com a migration 44 aplicada (ordem: 44↓ antes de 43↓).

Ciclo local testado: 44↓ → 43↓ (NOTICE com `total_seconds_used: 123`) → 43↑ (contador 0, como documentado) → 44↑ — PASS.

## Conclusão
Estrutura segura e desligada. **Não ligar** a transcrição em homolog antes da migration 44 (o vetor de abuso só fica ativo com `enabled=true`).
