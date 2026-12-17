# Conexão de redes: teste SIMULADO (Zernio falsa)

Nada aqui chama a Zernio nem redes sociais reais. Usa o banco local (stack `rfbilling`, 127.0.0.1:57021/57022).

| Peça | Porta | Papel |
|---|---|---|
| `fake-zernio.cjs` | 57032 | Zernio falsa (perfis, contas, URL de autorização) |
| `fn-serve.mjs` | 57031 | a Edge Function `zernio-connect` **do repositório**, servida com Deno |
| `proxy.cjs` | 57030 | "Supabase" do app: `/functions/v1/zernio-connect` → 57031; o resto → Kong 57021 |
| app (`next start`) | 3100 | build com `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:57030` e `ZERNIO_SELF_CONNECT=true`, `ZERNIO_STATUS_CACHE_MS=0` |

O navegador é interceptado em `https://zernio-oauth.test/**`: o teste simula o usuário autorizando (ou recusando) e
devolve o redirecionamento de volta ao app, como a rede faria.

```bash
node fake-zernio.cjs & node proxy.cjs &
PUBKEY=<chave publicável local> deno run --node-modules-dir=none --allow-net --allow-env --allow-read fn-serve.mjs &
# app: build e start como na tabela
PW=<@playwright/test> SBJS=<@supabase/supabase-js> PWFILE=<arquivo com a senha dos usuários de teste> OUT=<pasta> node connect-simulated.cjs
```

Cobre: botão "Conectar primeira conta", conexão de dois usuários em dois workspaces, retorno ao workspace certo,
isolamento (tela, API e página), reconexão sem duplicata, limite do plano, mesma conta em outro workspace,
cancelamento, falha do provedor, agendamentos intactos e os avisos de indisponibilidade.
