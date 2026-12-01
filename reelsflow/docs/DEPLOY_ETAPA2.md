# Plano de implantação — Etapa 2 (segurança) · EXECUTADO em 01/12 (sem o callback da Meta)

> Resultado: app `dpl_C6dhxcUg9mVspynKb2FHDBDmftpS` em produção; callback da Meta adiado (sem aplicativo
> Meta próprio; a Zernio é a integração em uso). Ver `HOMOLOGACAO_ETAPA2.md`.

Pré-requisitos: merge do PR #2 autorizado; autorização específica para cada passo abaixo.
Estado de referência (01/12): app `dpl_4mNPp6iTHdztefTVQbBogRNad5kN`, worker `worker-tick` v6, agendador 1/min.

## Ordem (e por quê)
1. **Edge Function primeiro.** É nova e não recebe tráfego até o app mudar; a rota atual continua respondendo
   503. Se algo falhar aqui, nada do que funciona hoje é afetado.
2. **App depois.** O app novo repassa para a função. Mesmo que fosse implantado antes por engano, a ausência
   da função vira 503 "indisponível" (nunca 400) — corrigido nesta revisão.

## 1. Edge Function `meta-data-deletion`
1. Implantar `supabase/functions/meta-data-deletion/{index.ts,handler.ts}` com **`verify_jwt: false`**
   (mesmo procedimento do `worker-tick`). A autenticidade vem da assinatura HMAC, conferida no handler.
2. **Prova do `verify_jwt: false` e da conexão, antes do segredo:** `POST` sem JWT deve responder **503
   `not_configured`** (vindo da função). Com `verify_jwt` ligado, o gateway responderia 401 antes da função.
3. **Segredo (`META_APP_SECRET`):** cadastrado **por você** em Supabase → Edge Functions → Secrets, com o
   valor de Meta for Developers → app → Configurações → Básico → Chave secreta do app. O valor nunca passa
   pelo chat, por arquivos do repositório ou por logs (a função não registra o corpo, o segredo nem o id).
   Confirmação sem ver o valor: um `POST` com assinatura qualquer passa a responder **400** (e não 503).
4. Testes em produção **sem dados reais**: assinatura inválida → 400; `GET` → 405; corpo > 16 KB → 413.
5. Solicitação **válida** em produção (opcional, requer autorização — grava 1 linha em
   `data_deletion_requests` com 0 contas): você gera o `signed_request` na sua máquina com o segredo real
   para um `user_id` fictício (sem contas vinculadas) e envia; espera-se 200 com `{url, confirmation_code}`
   e a página `/data-deletion/<código>` mostrando "concluída". Repetir a mesma requisição → 200, novo
   código, 0 contas.

## 2. App (Vercel)
1. Build limpo de produção a partir do merge (`--prod --skip-domain`, gru1), sem atribuir domínio.
2. Verificação no build (somente leitura, com o token de proteção): rotas protegidas → login;
   `/auth/indisponivel?next=/w` → 503 com link interno; `POST /api/meta/data-deletion` inválido → 400
   vindo da função; e2e de leitura (`test-homolog/remote-readonly.cjs`).
3. Promover; reversão pronta (`dpl_4mNPp6…`).
4. **Monitorar 15 min:** sondas a cada 30 s, logs de execução da Vercel e da função, sinal do worker,
   execuções do agendador, `ops_alerts`, nenhuma publicação/campanha alterada.

## 3. Verificação com sua sessão (checklist após a promoção)
- Login; abrir Início, Criar, Calendário, Resultados, Configurações.
- Duas abas: sair em uma → a outra vai ao login (sem ciclo).
- Biblioteca: abrir, buscar, enviar um vídeo de teste (opcional).
- Card Editorial: "escolher da Biblioteca" carrega o vídeo.
- Publicação rápida: abrir e revisar (agendar só com autorização; se agendar, data distante e cancelar).
- Worker: sinal recente e agendador sem falhas (eu confiro no banco, só leitura).

## 4. Rollback
| Parte | Como | Efeito |
|---|---|---|
| App | promover `dpl_4mNPp6iTHdztefTVQbBogRNad5kN` | volta ao comportamento atual (callback 503, sem limite de tempo do Auth) |
| Função | remover a função ou o segredo | a rota responde 503 "indisponível" |
| Código | `git revert` do merge | — |
Nenhuma etapa altera o banco, o worker, a Zernio ou o Stripe.

## Evidências locais já obtidas
- Função real (`index.ts`) no **Deno 2.1.4** contra Postgres local (`scripts/test-edge-meta-deletion.cjs`):
  válida 200 com exclusão pelo driver `postgres` (mesmo do `worker-tick` em produção), repetida 200 sem efeito
  em dobro, 5 simultâneas 200, inválida 400, GET 405, sem segredo 503, logs sem segredo/id/corpo.
- Ponta a ponta local app → função → banco (`scripts/test-edge-meta-chain.cjs`): 200 com URL pública e
  código; status consultável; repetida 200; inválida 400; função fora do ar 502 sem travar.
- Produção (só leitura): a consulta anônima de status (`data_deletion_status`) aceita a chave pública nova
  (HTTP 200) — o Supabase local não aceita, por isso a página de status é conferida em produção.
