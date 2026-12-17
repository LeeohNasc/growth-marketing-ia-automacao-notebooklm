# E2E simulado — exclusão de conta

App real (build local) → Edge Function `delete-account` real servida localmente → Supabase **local**.
Só usuários descartáveis criados pelo próprio roteiro; nada de homologação ou produção.

1. Stack local no ar (Kong 57021, Postgres 57022) com as migrations até a 41.
2. `SUPABASE_URL=http://127.0.0.1:57021 SUPABASE_ANON_KEY=… SUPABASE_SERVICE_ROLE_KEY=… deno run --node-modules-dir=none --allow-net --allow-env --allow-read fn-serve.mjs`
   (chaves do stack **local**).
3. `node proxy.cjs`
4. Build do web com `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:57030 NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3100` e `next start -p 3100`.
5. `PW=<playwright> SBJS=<@supabase/supabase-js> PWFILE=<arquivo com senha de teste> OUT=<pasta de capturas> node delete-simulated.cjs`

Cenários: função ausente (erro original) → mensagem clara e nada apagado; nova tentativa conclui; assinatura ativa
bloqueia e libera após cancelar; proprietário único bloqueado; membro de workspace compartilhado excluído sem afetar o
workspace, a assinatura e as mídias; registro de auditoria sem e-mail nem id.
