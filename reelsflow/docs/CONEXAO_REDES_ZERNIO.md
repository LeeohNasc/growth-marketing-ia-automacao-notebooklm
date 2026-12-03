# Conexão de redes pelo próprio cliente (Zernio)

Status: **implementado atrás de interruptor, desligado por padrão**. Nada muda em produção até a implantação autorizada.

## Fluxo
1. Admin/dono clica em "Conectar <rede>" na tela de Contas (só aparece com `ZERNIO_SELF_CONNECT=true` no app).
2. Server action chama a Edge Function `zernio-connect` (`action: start`). A função confere o usuário no Supabase Auth, exige papel admin/owner, garante o perfil Zernio com `externalId = workspace.id` e devolve o `authUrl` (só https).
3. O navegador autoriza na rede e volta para `/w/<slug>/accounts?zernio=retorno`.
4. A tela chama `action: finalize`. A função lista na Zernio **as contas do perfil deste workspace** e vincula via `link_zernio_account` (função de banco revogada de usuários). Parâmetros da URL de volta (profileId, accountId, username, error_message) **nunca** decidem o vínculo nem são exibidos.

## Segurança (verificado em teste)
- Desligada → 404; sem token/token inválido → 401; fora do workspace ou editor → 403.
- Conta devolvida pela Zernio com outro `profileId` é ignorada; outro workspace não alcança as contas.
- Erro da Zernio → 502 genérico, sem detalhes; a chave nunca aparece em URL.
- Limite do plano: a conta recusada é relatada (`plan_limit`) sem impedir as demais.

## Testes
| Camada | Resultado |
|---|---|
| `connect-flow.test.ts` (vitest) | 5/5 |
| `client.test.ts` (corpos de erro) | 33/33 na suíte do cliente |
| `zernio-connect/index.test.ts` (Deno + Zernio falsa + Postgres local) | 2/2 |
| UI (Playwright, interruptor ligado/desligado, axe, 390 px) | 9/9 |
| E2E CI | 72/72 |

Não testado: Zernio real (exige plano/contrato confirmados e conta de rede social de teste).

## Implantação (exige autorização individual)
1. Deploy da Edge Function `zernio-connect` (`verify_jwt` pode ficar ligado; a função revalida o usuário).
2. Segredos da função: `ZERNIO_SELF_CONNECT=true`, `APP_URL=https://<domínio do app>` (`ZERNIO_API_KEY` já existe).
3. Vercel: `ZERNIO_SELF_CONNECT=true` e novo deploy.
4. Homologação com uma conta de teste real em cada rede antes de liberar a clientes.

Rollback: remover `ZERNIO_SELF_CONNECT` (app e função). Contas já vinculadas permanecem; desconectar pela tela atual.

## Bloqueios
- Confirmação comercial da Zernio: plano permite perfis por cliente e OAuth hospedado com marca própria?
- Bundles gerados: `node apps/worker/scripts/build-zernio-connect.mjs` (função) e `build-edge.mjs` (worker).
