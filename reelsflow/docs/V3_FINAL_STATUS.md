# Zellon AI V3.0 — status final de homologação

Data: 08/12/2026 · Branch `claude/zellon-v3` · PR #34 (rascunho, sem merge) · Homologação: https://criaflow-demo.vercel.app (Supabase `criaflow-demo`, só dados fictícios). Produção não tocada.

## Banco (criaflow-demo)

| Item | Resultado |
|---|---|
| Backup `backup_pre_v3` (mídias, contas, publicações, campanhas, Studio, bucket) | íntegro: 0 divergências contra os dados atuais; schema sem acesso de `anon`/`authenticated` |
| Histórico | 24 migrations; 27 → 28 (`audio_media`) → 29 (`zernio_oauth_reservations`) |
| Migrations 28 e 29 | aplicadas em transação; `kind` dos 16 vídeos igual ao backup; 4 contas e 25 publicações preservadas |
| RLS / permissões | 0 tabelas públicas sem RLS; `app.zernio_oauth_reservations` com RLS e sem grants; `reserve_zernio_oauth` sem EXECUTE para `authenticated`; gatilhos anti-áudio na campanha e na fila presentes; bucket aceita MP3/M4A |

## Testes reais na homologação

| Fluxo | Resultado |
|---|---|
| Login, senha errada, rota protegida sem sessão, workspace alheio (404), sair | OK |
| 11 páginas do app | 200, sem erro de console nem 4xx/5xx; navegador só fala com hosts da demo |
| Envio de vídeo → worker (duração, miniatura) | OK (v3-homolog, 5 s) |
| Studio: clipe da Biblioteca + envio de MP3 como música + exportação MP4 no navegador | OK (MP3 vira `kind=audio`, pronto em 8 s de duração; exportação em ~7 s) |
| Biblioteca → Publicação rápida → Fila (conta simulada) | agendamento criado (`scheduled`); execução: ver abaixo |
| Marca Zellon AI (landing, login, painel, Studio, título, prévia de link, favicon) | OK |
| Cadastro | **bloqueado fora do código**: o Supabase da demo usa o e-mail padrão, que só envia para membros da equipe ("Email address not authorized"); nenhum usuário fica criado |

## Testes simulados (mocks, no CI)

Conexões sociais e OAuth multiperfil Zernio (reserva de uso único, reconexão), idempotência, retries, reconciliação, Stripe Sandbox (contrato de evidências e webhooks com fixtures), limites por plano: cobertos pela suíte do CI (domínio, conectores, banco com pgTAP/RLS, worker, E2E) — **não** executados contra Zernio/Stripe reais.

## Correções feitas nesta etapa

- Worker da demo: wrapper com `Deno.env.set` derrubava a função (500: `NotSupported`). Revertido para um wrapper que não altera o ambiente.

## Bloqueios externos

1. Segredo `ENABLE_SIMULATED_ACCOUNTS=true` na Edge Function da demo (painel Supabase → Edge Functions → Secrets): sem ele o worker recusa publicar em conta simulada.
2. SMTP próprio (ou desligar confirmação de e-mail) e Site URL no Auth da demo: cadastro e recuperação de senha.
3. Chaves de teste Zernio e Stripe para a homologação.
4. Backup de produção (senha do banco) — bloqueia GO de produção, não a homologação.
5. Logo em SVG oficial (hoje recorte do arquivo raster fornecido).

## Pendências não bloqueantes

- Aviso de console no Studio após exportar ("AudioSample was garbage collected without being closed"): sem efeito no arquivo; P3.
- Cookies de sessão sem `Secure` (padrão do @supabase/ssr; o site só é servido em HTTPS): P2.
