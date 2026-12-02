-- Rollback da migration 20261203000023_billing_manage.sql
drop function if exists public.billing_manage_context(uuid, uuid);
