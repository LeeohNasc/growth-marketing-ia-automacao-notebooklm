# Escala progressiva: 100 → 1.000 → 10.000 clientes (28/12/2026)

**Ambiente:** banco Postgres 16 efêmero local, com as 64 migrations, as políticas de acesso (RLS) e as funções reais do worker.
**Ressalva:** é um teste **sintético**. Ele não substitui a medição na produção, que roda em compute Micro, com outra latência de rede.

**Como reproduzir:**
- `scripts/scale/seed.sql` cria, por cliente: 1 usuário, 1 workspace, 2 contas, 20 mídias e 30 publicações (20 publicadas, 8 agendadas, 2 vencidas).
- `scripts/scale/bench.mts` mede as consultas.
- `scripts/scale/peak.mts` simula o pico da fila.

## Resultados (ms; 50 acessos simultâneos salvo indicação)
| Medição | 100 | 1.000 | 10.000 |
|---|---|---|---|
| Biblioteca, p50 / p95 | 27 / 96 | 28 / 88 | 32 / 109 |
| Biblioteca sem concorrência, p50 | 1,1 | 1,2 | 1,3 |
| Calendário de 60 dias, p50 / p95 | 25 / 39 | 24 / 37 | 26 / 40 |
| `storage_capacity()`, p50 / p95 (30 simultâneos) | 8 / 27 | 9 / 25 | 9 / 22 |
| Isolamento: usuário 1 lendo o workspace 2 | 0 linhas | 0 linhas | 0 linhas |
| Fila de mídia: duplicidades (8 workers) | 0 | 0 | 0 |
| Fila de publicação: duplicidades; máximo em andamento por conta | 0; 1 | 0; 1 | 0; 1 |
| Fila de publicação, extremo (2 por cliente no mesmo minuto): ms por lote de 25 | 10 | 34 | 514 |
| Fila de publicação, pico realista (2.000 vencidas, 10.000 clientes): ms por lote, p50 / p95 | — | — | 64 / 127 |
| Tamanho do banco | 17 MB | 42 MB | 278 MB |

## Leitura
- **Consultas do cliente** ficam estáveis até 10.000 clientes: o app sempre filtra por workspace, e há índices por workspace e data.
- **Achado:** uma consulta sem filtro de workspace faz a política de acesso varrer a tabela inteira (15–20 ms com 100 clientes, crescendo de forma linear). Nenhuma tela faz isso hoje. Regra para o futuro: toda consulta de listagem deve filtrar por `workspace_id`.
- **A reivindicação da fila cresce com o volume de itens vencidos**, não com o número de clientes. No pico realista ela fica em 64 ms por lote.
- **Gargalo de vazão (corrigido no código):**
  - A Edge Function roda uma vez por minuto e processava **3 publicações por execução**, cerca de 3 por minuto.
  - Num pico de 50 publicações no mesmo horário, a última sairia uns 17 minutos atrasada.
  - Agora o paralelismo é configurável por `WORKER_CONCURRENCY` (1–10, padrão 3).
  - Recomendado na produção: **8**. São cerca de 8 publicações por minuto, dentro do limite de tempo da função, porque cada publicação espera no máximo uns 40 s.
  - A regra de uma publicação em andamento por conta continua valendo.
- **Limite da Fase 1:** cerca de 11 mil publicações por dia com paralelismo 8.
  - Abaixo de ~1.000 clientes ativos, sobra folga.
  - Acima disso, ou com picos maiores, a próxima etapa é o **worker em contêiner contínuo**, que já existe (`apps/worker/src/main.ts`) e custa cerca de US$ 5–10/mês. Alternativa: rodar a função a cada 30 s.
- **Banco:** 278 MB com 10.000 clientes, bem abaixo dos 8 GB do Supabase Pro. O compute Micro deve ser reavaliado pela CPU real, conforme os gatilhos em `docs/CUSTOS_2027.md`.

## Reversão
O padrão 3 é o comportamento anterior. Remover `WORKER_CONCURRENCY` volta ao antigo. Pacote anterior: commit 271792a (`worker-tick` v9).
