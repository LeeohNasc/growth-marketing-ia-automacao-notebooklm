# Instagram e Facebook pela API oficial direta (Meta) — auditoria e preparação

Data: 23/12/2026. Escopo: somente os componentes da integração direta com a Meta. Zernio continua para TikTok e YouTube
e **não foi removido** (e continua disponível para Instagram/Facebook até a alternativa ser comprovada em uso real).

## Estado (fato verificado no código e nos testes)

| Item | Onde | Situação |
|---|---|---|
| OAuth Instagram (Instagram Login, sem Página) | `packages/connectors/src/meta/instagram-login.ts`, `apps/web/app/api/oauth/instagram/*` | Pronto. Escopos `instagram_business_basic`, `instagram_business_content_publish`; `state` assinado; troca por token longo (60 dias); escopos faltantes detectados. |
| OAuth Facebook (Páginas) | `meta/oauth.ts`, `api/oauth/meta/*` | Pronto. `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`; token de Página derivado do token longo do usuário. |
| Tokens | `TokenCipher` (AES-GCM, rotação por `key_version`), `PgCredentialProvider` | Cifrados no banco; nunca vão ao navegador. |
| Renovação | `apps/worker/src/publishing/tokens.ts` | Instagram renova com ≤ 15 dias, tenta de novo a cada 6 h, avisa admins com ≤ 7 dias, vencido → "requer reconexão". |
| Publicação Instagram (Reels) | `meta/instagram.ts` | Confere identidade do token (nunca publica em outra conta); checa `content_publishing_limit`; container com checkpoint e retomada; `media_publish` com estado **incerto** em falha ambígua (consulta o container em vez de publicar de novo). |
| Publicação Facebook (vídeo de Página) | `meta/facebook.ts` | Pronto, mesmo modelo de erro/checkpoint. |
| Retry | `apps/worker/src/publishing/execute.ts` + `publicationBackoffSeconds` | Backoff por classe de erro (`rate_limited`, `transient`, `auth`, `permanent`); permanentes não repetem. |
| Idempotência / duplicidade | índices `publication_jobs_no_dup_uq` (campanha, destino, mídia) e `publication_jobs_one_inflight_per_account`; lease por job; reconciliação de `uncertain` com lease | Duas execuções não publicam o mesmo item; incerteza vai para reconciliação, não para nova publicação. |
| Mesma conta por Zernio **e** direto | trigger `app.enforce_account_limits` + `accounts_per_platform = 1` no plano provisório | Bloqueado no mesmo workspace (sempre ativo, independe de `enforce_plan_quotas`). |
| Exclusão de dados (exigência Meta) | `apps/web/app/api/meta/data-deletion/route.ts` (signed_request verificado) | Pronto. |
| Worker de homologação | `apps/worker/src/edge.ts` (Edge Function `worker-tick`) | Registra Instagram e Facebook diretos; publica só com `TOKEN_ENCRYPTION_KEY` válida. |
| Testes | `packages/connectors` | **79/79** (OAuth, identidade, cota, container, incerteza, renovação). |

## O que NÃO está pronto (bloqueios externos ou configuração)
1. **Homologação sem configuração Meta**: o projeto Vercel `criaflow-demo` não tem `META_APP_ID`, `META_APP_SECRET`,
   `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `*_REDIRECT_URI` nem `TOKEN_ENCRYPTION_KEY` (verificado na lista de variáveis).
   Os segredos da Edge Function `worker-tick` não foram verificados (a ferramenta não lista nomes de segredos).
2. **Aprovações externas pendentes** (dependem do titular da conta Meta; nenhuma foi solicitada):
   - criar o **App Meta** (tipo Business) com os produtos *Instagram API with Instagram Login* e *Facebook Login for Business*;
   - cadastrar URLs de redirecionamento, política de privacidade (`/privacy`), termos e callback de exclusão de dados;
   - **App Review** de `instagram_business_content_publish`, `instagram_business_basic`, `pages_manage_posts`,
     `pages_read_engagement`, `pages_show_list` (vídeo de demonstração por permissão) para acesso avançado;
   - **Verificação da empresa** (Business Verification), exigida para acesso avançado.
   - *Hipótese a confirmar na documentação da Meta antes de decidir:* na beta fechada, as 10 contas podem ser adicionadas como
     testadoras do app (acesso padrão), o que permitiria testar sem App Review. Não confirmado nesta sessão.
3. **Publicação real não testada**: proibida pelas restrições vigentes. A validação possível sem publicar é OAuth + leitura
   (`/me`, `content_publishing_limit`) com uma conta de teste do próprio titular.
4. **Troca de provedor (Zernio → direto) para a mesma conta**: hoje exige desconectar a conta Zernio (por causa do limite de 1
   conta por rede). Publicações pendentes ligadas à conta antiga precisam de um procedimento de migração (reapontar
   `social_account_id` de jobs `queued` sem checkpoint). **Não implementado**; necessário antes de migrar clientes.

## Custo
A API direta não cobra por chamada (fato público da Meta: sem tarifa da Graph API para publicação orgânica). O custo é de
operação (App Review, manutenção de versão da Graph API, suporte). A redução esperada vem de tirar Instagram/Facebook do
plano Zernio — o valor depende do contrato Zernio, ver `COST_MODEL.md`.

## Próximos passos (em ordem)
1. Titular cria o App Meta e informa os IDs pelo mecanismo seguro de segredos (nunca pelo chat).
2. Configurar variáveis só na homologação; testar OAuth e leitura com conta de teste, **sem publicar**.
3. Autorização explícita para 1 publicação de teste em conta própria e privada.
4. Implementar a migração de provedor por conta; só então mover clientes do Zernio para o direto em Instagram/Facebook.
