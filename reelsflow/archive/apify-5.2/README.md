# Arquivo — integração Apify (Zellon 5.2 RC1) — DESCONTINUADA

Decisão do responsável (5.2 RC2): o download automático de vídeos do YouTube foi descartado.
Este código **não é compilado nem implantado** (fica fora de `apps/` e `packages/`). Ele é mantido só como referência.

| Arquivo | Origem | O que era |
|---|---|---|
| `web/lib/providers/apify.ts` | `apps/web/lib/providers/` | cliente da API Apify v2 |
| `web/lib/providers/registry.ts` | idem | registro de Actors (`authorization: "unverified"`) |
| `web/lib/providers/youtube-import.ts` | idem | orquestração (orçamento, webhook, validação) |
| `web/components/provider-import.tsx` | `apps/web/components/` | UI no Auto Clips |
| `web/api/media-provider/route.ts` | `apps/web/app/api/media/provider/` | rota status/start/poll/cancel |
| `web/api/apify-webhook/route.ts` | `apps/web/app/api/integrations/apify/webhook/` | webhook |
| `tests/provider-route.int.ts` | `supabase/tests/route/` | 8 testes com API simulada (passavam no RC1) |

No lugar das duas rotas ficaram stubs que respondem **410 Gone**, sem rede e sem banco.
`supabase/tests/route/apify-discontinued.int.ts` falha se algum código do app voltar a referenciar a Apify.

O banco **não foi alterado**: a migration 50 (`provider_imports`, orçamentos) continua aplicada e sem uso.
O orçamento global e os orçamentos por workspace são 0, então qualquer tentativa falha fechada. Os testes de banco (`provider-import.test.ts`) continuam na suíte.
Remover a migration exige uma migration nova, com análise de dependências: o rollback está em `docs/rollback/20261227000050_down.sql`, e **não** foi executado.

Para reativar seria preciso, no mínimo: evidência de autorização do YouTube ou dos titulares, mover o código de volta, revisão de segurança e orçamento aprovado.
