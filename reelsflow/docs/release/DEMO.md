# CriaFlow 2.0 — ambiente de demonstração

Data: 07/12/2026 · Código: commit `70298a1` (branch `claude/criaflow-v2-rc1-sync`; app idêntico ao `59bcce6` homologado)

## Endereço e recursos

| Item | Valor |
|---|---|
| URL | https://criaflow-demo.vercel.app |
| Vercel | projeto `criaflow-demo` (separado; sem Git vinculado; região de funções `gru1`) |
| Supabase | projeto `criaflow-demo` (`oejdfucnvrsusdbjkfmm`, sa-east-1, plano Free) |
| Produção | **não tocada**: `reelsflow` / `reelsflow-xi.vercel.app` / Supabase `mxeazufhstmdvpvhfjhw` |
| Homologação antiga | `reelsflow-homolog` **pausado** (dados preservados; reativável no painel por 90 dias) |

## Como foi montado

1. As 22 migrations do repositório foram aplicadas em ordem, cada uma em transação, com o histórico gravado em `supabase_migrations.schema_migrations`.
2. **Única alteração:** a migration 7 (`worker_schedule`) tem a URL do worker de **produção** escrita no código. Na demo ela foi aplicada com a URL da própria demo. Sem essa troca, o cron da demo chamaria a produção.
3. Worker `worker-tick`: Edge Function que importa o código do repositório fixado no commit `70298a1`. As contas simuladas dependem do segredo `ENABLE_SIMULATED_ACCOUNTS=true` na Edge Function, que ainda não foi criado. Não há `ZERNIO_API_KEY`, `TOKEN_ENCRYPTION_KEY` nem chaves da Meta: nenhuma publicação real é possível.
4. Dados fictícios: `scripts/ux/seed-ux.sql`, com os e-mails trocados para `demo@exemplo.test` (workspace cheio) e `demo-vazio@exemplo.test` (vazio). Os 10 vídeos e as miniaturas foram gerados com ffmpeg. As 3 contas Instagram/TikTok/YouTube do seed se chamam "(fictícia)", não têm credencial e ficam **pausadas**: os agendamentos de exemplo aparecem na Fila, mas não são executados.
5. Variáveis na Vercel: só `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (da demo), `ENABLE_SIMULATED_ACCOUNTS=true` e `AUTH_RATE_SECRET` (novo). **Nenhum segredo de produção**, nenhuma chave Stripe e nenhuma `SUPABASE_SERVICE_ROLE_KEY`.

## Funciona / não funciona

| Recurso | Situação |
|---|---|
| Login, navegação, Visão geral, Biblioteca, Calendário, Campanhas, Fila, Analytics, Contas, Studio, Templates, Configurações | funciona |
| Envio de vídeo → processamento pelo worker (duração, miniatura) | funciona (testado) |
| Projetos do Studio, Card Editorial e Tela Dividida (salvos no banco) | funciona; a exportação MP4 roda no navegador |
| Agendar numa **conta simulada** | o agendamento funciona. A execução fica **recusada** ("Contas simuladas estão desativadas neste ambiente. O post não foi publicado em nenhuma rede.") até o segredo `ENABLE_SIMULATED_ACCOUNTS=true` ser criado no painel (Edge Functions → Secrets) |
| Publicar nas 3 contas "(fictícia)" | indisponível: contas pausadas e sem credencial Zernio |
| Conectar Instagram/TikTok/YouTube reais | indisponível (sem chaves) |
| Assinatura / checkout Stripe | indisponível (sem Stripe) |
| Excluir conta | indisponível (precisa da chave de serviço, que não foi copiada) |
| Cadastro novo / recuperar senha por e-mail | **limitado**: o Supabase da demo usa o e-mail padrão (poucos envios por hora), e o link do e-mail aponta para `localhost` até a Site URL ser configurada no painel (Auth → URL Configuration) |

## Disponibilidade (sem promessa de 24/7)

- **Vercel Hobby:** a URL não expira. Não há SLA, e o uso tem limites mensais gratuitos; se um limite for atingido, o projeto é pausado até o mês seguinte, sem cobrança.
- **Supabase Free:** o projeto é **pausado após 7 dias com pouca atividade**. A Supabase manda um aviso por e-mail cerca de uma semana antes. O worker consulta o banco a cada minuto, o que provavelmente conta como atividade, mas isso **não está confirmado**. Se pausar: painel → projeto → *Resume project* (o dado é preservado por 90 dias).
- **Limites gratuitos:** 500 MB de banco, 1 GB de Storage e 500 mil chamadas de Edge Function por mês. O worker usa cerca de 43 mil chamadas por mês.
- **Custo recorrente:** zero, enquanto as duas contas ficarem nos planos gratuitos.

## Desfazer

- Demo: apagar o projeto Vercel `criaflow-demo` e o projeto Supabase `criaflow-demo`.
- Homologação antiga: painel Supabase → `reelsflow-homolog` → *Resume project*. Exige liberar um dos 2 slots gratuitos, por exemplo pausando a demo.

## Função temporária de montagem

A montagem usou uma Edge Function temporária, `demo-setup`, protegida por token. Ao final ela foi substituída por uma versão que só responde 410 e exige JWT.

## Homologação Zellon AI V3.0 (08/12/2026)

- Código: commit `c1075e3` (branch `claude/zellon-v3`, PR #34 em rascunho). CI verde.
- Banco da demo: migrations 28 (`audio_media`) e 29 (`zernio_oauth_reservations`) aplicadas, cada uma em transação, com histórico gravado. Antes, cópia dos dados afetados no schema `backup_pre_v3` (sem acesso público). Conferido: 16 vídeos com o mesmo `kind`, 4 contas e 25 publicações preservadas.
- Worker `worker-tick` da demo fixado no commit `c1075e3`. App publicado no projeto Vercel `criaflow-demo` (a URL técnica não muda).
- Marca: Zellon AI em todo texto exibido; logo recortada do arquivo oficial (`apps/web/public/brand`). Identificadores técnicos inalterados.
- Testado na demo: login, 11 páginas com status 200 e sem erro de console, envio de vídeo processado pelo worker novo (duração e miniatura), título e prévia de link com Zellon AI, sem "CriaFlow"/"ReelsFlow" na landing.
- Não testado: envio de MP3 pela interface; publicação simulada (segredo `ENABLE_SIMULATED_ACCOUNTS` ainda ausente); Stripe e Zernio (sem chaves de teste).
