# Edge Function `worker-tick` v7: cópia de restauração

Cópia exata do código implantado na produção (projeto Supabase `mxeazufhstmdvpvhfjhw`), salva antes do
próximo deploy do worker (Fase 1, PR #9). **Nada aqui está em uso.** Serve só para restaurar a v7.

## Origem

| Item | Valor |
| --- | --- |
| Função | `worker-tick` (id `e78beaca-5c38-463b-99ef-9e42ff09ac5b`), **versão 7**, `verify_jwt = false` |
| Implantada em | 01/12/2026, 22:33–22:35 UTC |
| Extraída em | 02/12/2026, pela API do Supabase (`get_edge_function`), somente leitura |
| Hash do pacote implantado (`ezbr_sha256`, calculado pelo Supabase) | `3886ad3f86fbc51b5c1e50fe66ed55cc9874f5866ed170bbcb0523cc884abaa1` |
| Código do worker carregado pela v7 | `worker.bundle.js` do commit `6e9e364ff20a4d049422c3bd70891f68c4b775a4` (raw.githubusercontent.com), SHA-256 `16d109724d2a16184228580b10f612bec03b7eecb7af4e48442d3405aac12215` |

## Arquivos e hashes (SHA-256)

| Arquivo | SHA-256 | Conferido contra |
| --- | --- | --- |
| `source/index.ts` | `c759a03f49616cffd4892a089982a350e07c844755133d2c639be72d629353ff` | Texto devolvido pela API (igual) e cópia usada no deploy da v7 (igual) |
| `_shared/keys.ts` | `f36902532d8b3bfff3b4e046e09695f5628dda6f66444be5deec4dd17fe43a6d` | Texto devolvido pela API (igual) e `reelsflow/supabase/functions/_shared/keys.ts` no commit `6e9e364` (igual) |

A estrutura das pastas é a mesma da função implantada: `source/index.ts` importa `../_shared/keys.ts`.

## Como restaurar a v7 (somente com autorização)

1. Conferir os hashes acima (`sha256sum source/index.ts _shared/keys.ts`).
2. Conferir que o pacote do worker do commit `6e9e364` ainda está acessível e com o mesmo SHA-256:
   `curl -s https://raw.githubusercontent.com/leeohnasc/growth-marketing-ia-automacao-notebooklm/6e9e364ff20a4d049422c3bd70891f68c4b775a4/reelsflow/supabase/functions/worker-tick/worker.bundle.js | sha256sum`
3. Implantar a função `worker-tick` com estes dois arquivos, ponto de entrada `source/index.ts` e
   `verify_jwt = false`, pelo MCP do Supabase (`deploy_edge_function`) ou pelo CLI.
4. Verificar: a função muda de versão (nova numeração, conteúdo da v7); logs com "tick key choice" em
   `secret_keys`/`ok`; sem "tick failed"; o agendador conclui todas as execuções; heartbeat a menos de 3 min.

Os segredos da função (`SUPABASE_SECRET_KEYS`, `TOKEN_ENCRYPTION_KEY`, `ZERNIO_API_KEY` e outros) ficam no
Supabase e **não fazem parte desta cópia**. A restauração não mexe neles.
