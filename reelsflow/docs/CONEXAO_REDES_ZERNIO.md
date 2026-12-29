# Conexão de redes pelo próprio cliente (Zernio)

Status: **implementado atrás de interruptor, desligado por padrão**. Nada muda em produção até a implantação autorizada.

## Fluxo
1. Admin/dono clica em "Conectar <rede>" na tela de Contas (só aparece com `ZERNIO_SELF_CONNECT=true` no app).
2. Server action chama a Edge Function `zernio-connect` (`action: start`). A função confere o usuário no Supabase Auth, exige papel admin/owner, garante o perfil Zernio com `externalId = workspace.id` e devolve o `authUrl` (só https).
3. O navegador autoriza na rede e volta para `/w/<slug>/accounts?zernio=retorno`.
4. A tela chama `action: finalize`. A função lista na Zernio **as contas do perfil deste workspace** e vincula via `link_zernio_account` (função de banco revogada de usuários). Parâmetros da URL de volta (profileId, accountId, username, error_message) **nunca** decidem o vínculo nem são exibidos.

## Tentativas sem bloqueio (migration 71)
Antes: uma única reserva por workspace por 15 min. Fechar a janela de autorização travava **todas** as redes
("Já existe uma conexão em andamento…") até expirar. Agora:
- **Várias tentativas convivem** (redes diferentes, administradores diferentes). Não há espera obrigatória.
- **Nova tentativa substitui a anterior** do mesmo usuário para a mesma rede/reconexão (`superseded`). O retorno
  da tentativa antiga é recusado (`invalid_attempt`): "Esta tentativa não vale mais. Clique em Conectar…".
- **Janela própria**: a autorização abre numa janela; fechar sem concluir mostra "Conexão cancelada." e avisa o
  servidor (`action: end`, `abandoned`). Esse aviso **não** é definitivo: se a janela só pareceu fechada (provedores
  com COOP), o retorno legítimo ainda conclui. Sem janela (bloqueador), segue na mesma aba; o botão Voltar também
  é reconhecido. Mesmo sem nenhum aviso do navegador, a próxima tentativa substitui a anterior no servidor.
- **Conclusão pela janela**: a janela de autorização conclui sozinha e avisa a aba original por `BroadcastChannel`
  (não depende de `window.opener`).
- **Limite do plano**: aviso antecipado no início; a garantia é o gatilho `enforce_account_limits` no vínculo,
  serializado por workspace. Tentativas simultâneas nunca passam do contratado (a excedente recebe `plan_limit`).
- **Proteção contra abuso**: até 30 inícios por workspace por hora (`rate_limited`).
- **Expiração (15 min)**: só proteção e limpeza.
- **Limpeza assíncrona** (`app.claim_zernio_cleanup`/`finish_zernio_cleanup`, via `EdgeRuntime.waitUntil` depois da
  resposta): apaga só o perfil **vazio** criado pela tentativa (externalId = id da tentativa) e **não referenciado**
  por nenhuma conta do Zellon. Perfil com conta é preservado (`kept`, revisão manual). Falha temporária: até 5 novas
  tentativas com espera crescente. Itens arrendados por 10 min (duas execuções nunca pegam o mesmo).
- Reversão: `docs/rollback/20270111000071_down.sql` + função `docs/rollback/zernio-connect-v2`.

## Limpeza agendada (migration 72)
Independe de acessos de clientes e do fundador.
- **pg_cron a cada 30 min** → `app.zernio_cleanup_tick()`: só no banco, expira as vencidas e conta a fila.
  **Fila vazia: nenhuma chamada HTTP nem à Zernio.**
- Com fila: `pg_net` chama a Edge Function **`zernio-cleanup`** (verify_jwt desligado; aceita só o cabeçalho
  `x-cleanup-secret`, comparado em tempo constante com o segredo do Vault `zernio_cleanup_secret`, gerado dentro do
  banco e nunca exibido). Sem CORS; a resposta tem só contagens.
- **Concorrência**: uma execução por vez em todo o ambiente (`app.zernio_cleanup_lease`, atômico, vence em 5 min) +
  arrendamento por item (`for update skip locked`); despacho repetido bloqueado por 10 min sem execução registrada.
- **Lote**: até 5 itens por execução (≤ 15 chamadas à Zernio; o limite documentado é 60/min para 0–2 contas).
- **O que é apagado**: só perfil vazio na Zernio, criado pela própria tentativa (externalId), de tentativa encerrada,
  não referenciado por conta do Zellon nem por outra tentativa. A Zernio também recusa (409) perfil com conta ativa.
- **Retentativas**: espera crescente (5, 10, 15, 20 min); após 5 falhas o perfil é preservado (`kept`).
- **Auditoria**: `app.zernio_cleanup_runs` (origem, itens, resultado, código de erro, sem dados de cliente).
- **Painel** (Infraestrutura → "Limpeza de conexões abandonadas") e alertas em `ops_alerts`: `zernio_cleanup_kept`
  (revisão manual), `zernio_cleanup_failing` (3 execuções seguidas com falha), `zernio_cleanup_stalled` (fila parada há
  mais de 2 h ou rotina não configurada). Resolvem-se sozinhos.
- **Custo**: Zernio cobra por conta conectada; "Profiles are free and unlimited on current plans" (docs.zernio.com,
  pricing/social). pg_cron/pg_net incluídos no Supabase. Edge Function: no máximo 48 chamadas/dia, só com fila.
- Reversão: `docs/rollback/20270111000072_down.sql`.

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
| `zernio-cleanup/index.test.ts` (Deno: autenticação, matriz de segurança, concorrência, lote, retentativas, alertas) | 2/2 |
| `supabase/tests/src/zernio-cleanup.test.ts` (painel e permissões) | 3/3 |
| `zernio-connect/index.test.ts` (Deno + Zernio falsa + Postgres local) | 5/5 (inclui 4 redes: janela fechada, cancelamento, troca de rede, reconexão imediata, simultâneas, callback antigo, duplicidade, limite, isolamento, limpeza) |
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

## Correção P0 (15/12/2026): "Conectar primeira conta" sem efeito e redes "Indisponível"

**Causa raiz** (verificada):
1. Configuração: na homologação a integração nunca foi ativada. A função `zernio-connect` não estava publicada, não havia `ZERNIO_API_KEY` nem `ZERNIO_SELF_CONNECT`, e não há variáveis da Meta/Instagram nativo. Por isso as 4 redes caíam em "Indisponível".
2. Código: "Conectar conta" e "Conectar primeira conta" eram só âncoras `#redes-sociais`. Com a seção já visível na tela, o clique não fazia nada perceptível. E a lista para onde levavam não tinha nenhuma ação nem explicação.
3. Código: "Reconectar" na linha de uma conta Zernio não enviava o id da conta. A reconexão virava uma conexão nova e terminava em conflito.

**Correção:**
- A função ganhou `action: "status"` (sem login, sem chamar a Zernio). Ela responde se está ligada, tem chave e tem `APP_URL` válido.
- A página só oferece "Conectar" quando a função confirma prontidão (cache de 60 s; `ZERNIO_STATUS_CACHE_MS` muda o tempo). Quando não está pronta, mostra o motivo: não liberada, em configuração ou sem resposta. As redes aparecem como "Indisponível neste ambiente".
- Os botões rolam até as redes, destacam a seção e põem o foco no primeiro "Conectar" (ou no aviso).
- "Reconectar" envia o id da conta. Há mensagens claras para os erros da função.

**Testes:**
- `zernio-connect/index.test.ts`: 3/3.
- `apps/web/test-homolog/accounts/connect-simulated.cjs`: 35/35, com Zernio falsa, dois usuários, dois workspaces e um terceiro para indisponibilidade.
- E2E do CI: 82 + 4 pulados.

**Estado da homologação (15/12):**
- Função `zernio-connect` v1 publicada (`verify_jwt` ligado). Sem segredos, ela responde `404 disabled`.
- Vercel `criaflow-demo` tem `ZERNIO_SELF_CONNECT=true`.
- A página mostra "em configuração" até que os segredos da função existam.

### Para validar uma conexão real (responsável pela conta)
1. Na Zernio, crie uma chave **só para a homologação** e confira se o plano cobra por perfil: cada tentativa cria um perfil, e os vazios são apagados.
2. Supabase da homologação → *Edge Functions → Secrets*. Crie `ZERNIO_API_KEY` (a chave), `ZERNIO_SELF_CONNECT` = `true` e `APP_URL` = `https://criaflow-demo.vercel.app`.
3. Antes de a chave valer, peça para eu desconectar as 3 contas "(fictícia)" da demo: o worker consultaria IDs inventados.
4. Em até 60 s, a página Contas passa a mostrar "Conectar" nas 4 redes. Use uma conta **de teste** (privada ou não listada) e clique em Contas → Conectar → a rede escolhida.
5. Autorize na rede. A volta deve cair em `/w/<seu workspace>/accounts?zernio=retorno` com "Conta conectada: @…".
6. Eu confiro no banco: conta ativa, `zernio_platform_identity` preenchida, `account.connected` na auditoria e nenhuma reserva pendente.
7. Repita com um segundo usuário em outro workspace e teste "Cancelar" na tela da rede: deve aparecer "A autorização foi cancelada na rede social."

Nenhuma publicação é feita nesse teste. Publicar exige autorização separada.
