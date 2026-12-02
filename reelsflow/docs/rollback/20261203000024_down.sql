-- Rollback da migration 20261203000024_auth_rate_limits.sql (o app libera as ações se a função não existir).
drop function if exists public.auth_rate_check(text, text[]);
drop function if exists app.auth_rate_policy(text, text);
drop table if exists public.auth_rate_limits;
