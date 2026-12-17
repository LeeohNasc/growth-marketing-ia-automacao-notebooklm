-- ROLLBACK da migration 20261204000026 (métricas de conteúdo: posts publicados e snapshots diários).
--
-- ATENÇÃO: apaga as MÉTRICAS sincronizadas (social_posts, social_post_metrics_daily, metrics_sync_state).
-- São dados derivados: o worker os recoleta da Zernio após reaplicar a migration (até o limite de histórico da API).
-- Faça backup antes. Ordem: reverta antes as migrations posteriores (34 → 27).
-- Rode numa transação única:  psql "$DB_URL" --single-transaction -v ON_ERROR_STOP=1 -f <este arquivo>
-- e remova a linha da versão em supabase_migrations.schema_migrations, se o CLI a registrou.
-- O worker em execução precisa ser a versão anterior (sem sincronização de métricas) ANTES deste rollback.

drop table if exists public.social_post_metrics_daily;  -- leva índices, políticas e grants
drop table if exists public.metrics_sync_state;
drop table if exists public.social_posts;
