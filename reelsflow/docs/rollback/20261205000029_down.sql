-- ROLLBACK da migration 20261205000029 (reservas de conexão OAuth da Zernio + identidade única por plataforma).
--
-- Não apaga contas: só remove a coluna zernio_platform_identity (e o índice único que impede conectar a mesma
-- conta da rede duas vezes) e as reservas temporárias. Depois do rollback, a proteção contra conexão duplicada some.
-- Ordem: reverta antes as migrations posteriores (34 → 30).
-- Rode numa transação única:  psql "$DB_URL" --single-transaction -v ON_ERROR_STOP=1 -f <este arquivo>
-- e remova a linha da versão em supabase_migrations.schema_migrations, se o CLI a registrou.

drop function if exists app.reserve_zernio_oauth(uuid, uuid, uuid, public.social_platform, uuid);
drop table if exists app.zernio_oauth_reservations;
drop index if exists public.social_accounts_zernio_platform_identity_uq;
alter table public.social_accounts drop column if exists zernio_platform_identity;
