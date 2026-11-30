# Fase 1 · Etapa 2 — Segurança e estabilidade (30/11–01/12/2026)

Branch `claude/reelsflow-security`, criada a partir da linha de produção (`be8df04`, a mesma do PR #1).
Nada foi implantado; produção, banco, worker, Zernio e Stripe não foram alterados.

## 1. Ciclo /login ↔ /w com sessão revogada — IMPLEMENTADO (local)
- **Causa raiz:** o proxy confere só a assinatura/validade do JWT (sem rede) e considera o usuário logado;
  as páginas validam com `getUser()`, que detecta a revogação e mandavam para `/login`; o proxy devolvia
  para `/w` — ciclo até o JWT expirar (até 1 h).
- **Correção:** commit `08ead49` reaproveitado sem conflitos. Páginas, ações e callbacks OAuth vão para
  `/auth/session-ended`, que só limpa a sessão **deste dispositivo** quando o Auth CONFIRMA que ela não
  vale (4xx). Link de terceiros não desloga quem tem sessão válida (CSRF); queda do Auth não desloga.
- **Evidência:** suíte de segurança passou de "3 comportamentos conhecidos" para **0** (revogada em outro
  dispositivo, usuário bloqueado, conta excluída → terminam no login, sem dados); `auth-resilience.cjs`:
  logout em outra aba, revogação global com aviso no login, cookie inválido — sem ciclo.

## 2. Travamento de ~60 s com o Auth fora do ar — IMPLEMENTADO (local)
- **Causa raiz:** nenhuma chamada ao Auth tinha limite de tempo (proxy: `getClaims`/renovação; páginas:
  `getUser`), então a requisição esperava o timeout da plataforma.
- **Correção:** `lib/supabase/auth-timeout.ts` — limite de **5 s só nas chamadas `/auth/v1/`** (banco e
  Storage seguem como antes), aplicado aos clientes do servidor e do proxy. "Auth indisponível" (rede,
  limite, 5xx) é separado de "sessão inválida" (4xx): vai para `/auth/indisponivel` (503, mensagem
  amigável, "Tentar novamente" para a página pedida — só caminhos internos). **Falha fechada:** nada
  protegido abre sem confirmação, e ninguém é deslogado por lentidão.
- **Evidência** (Auth atrasado em 8 s por proxy local): resposta em **5,0 s** com 503, sem dados, sessão
  preservada; login mostra erro em 5,4 s; quando o Auth volta, a mesma sessão funciona; e2e confirma que
  "Tentar novamente" recusa URL externa (`https://…`, `//…`, `/\…`).

## 3. Callback de exclusão da Meta (503) — IMPLEMENTADO (local) · implantação pendente
- **Causa raiz:** a rota da Vercel exigia `META_APP_SECRET` e `SUPABASE_SERVICE_ROLE_KEY`; nenhuma das duas
  está configurada em produção → 503 `not_configured`.
- **Correção:** processamento na Edge Function `meta-data-deletion` (Supabase): confere a assinatura HMAC
  do `signed_request` e executa `public.meta_data_deletion` (já existente, restrita a `service_role`) pela
  conexão do próprio banco. A rota pública na Vercel (**mesma URL cadastrada na Meta**) só repassa o corpo
  e monta a URL de status. A Vercel continua **sem** a chave de serviço e sem o segredo da Meta.
  Respostas: 200 `{url, confirmation_code}`, 400 assinatura/corpo inválidos, 413 corpo grande, 503 não
  configurado/indisponível (com `retry-after`), 500/502 falha. Logs nunca contêm o corpo, o segredo nem o id.
- **Evidência:** 7 testes da lógica da função com Postgres real (válida → tokens apagados, conta
  desconectada, agendamentos cancelados, código consultável, só o hash do id guardado; repetida → 200 sem
  efeito em dobro; assinatura/segredo/algoritmo/payload adulterados → 400 sem executar; sem segredo → 503;
  logs limpos) + 3 testes da rota pública.
- **Pendente para funcionar em produção** (cada item exige autorização): implantar a função
  (`verify_jwt: false`), cadastrar `META_APP_SECRET` como segredo da função (valor real só por você),
  implantar o app. A camada Deno da função (`index.ts`, ~20 linhas) só é validada no deploy: não há Deno
  nem CLI do Supabase neste ambiente.

## 4. Auditoria complementar (repositório público)
| Item | Resultado |
|---|---|
| Segredos no histórico (74 commits, todas as branches) | **nenhum**: sem chaves Supabase/Stripe/AWS/GitHub, JWT de serviço, chave privada ou `.env`; só valores locais (`postgres:postgres@127.0.0.1`) e placeholders |
| Dados pessoais | e-mail pessoal ausente; autores são endereços `noreply` |
| Identificadores de infraestrutura | ref do Supabase e IDs de projeto/time da Vercel aparecem em docs — não são segredos, mas revelam a infraestrutura (risco baixo) |
| Dependências de produção (`pnpm audit --prod`) | 0 vulnerabilidades conhecidas |
| Rotas e ações | todas verificam identidade, são públicas por natureza (login/cadastro) ou verificam no banco (`accept_invitation`, `create_workspace` exigem `auth.uid()`) |
| Isolamento entre workspaces | suíte de segurança: 4 papéis, outro workspace, sem vínculo, JWT adulterado — sem falhas |
| Variáveis de ambiente (Vercel) | produção só com chaves públicas; prévia com segredos do Stripe (pendente de confirmação se são de teste) |
| Prévias antigas com chave de serviço | 11, todas exigem login na Vercel; exclusão e rotação **não** feitas (autorização específica) |

## 5. Rollback
- App: promover o deploy anterior na Vercel (nenhum banco é alterado por esta etapa).
- Função `meta-data-deletion`: é nova e independente — remover ou desativar; a rota volta a responder 503.
- Código: `git revert` do merge.
