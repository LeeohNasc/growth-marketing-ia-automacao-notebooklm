-- Rollback da migration 41: remove a guarda de assinatura vigente, a verificação prévia e o registro de exclusões.
-- Perde apenas app.account_deletions (hash do id + contagens; nenhum dado pessoal).
drop trigger if exists on_auth_user_deleted_log on auth.users;
drop function if exists app.log_account_deletion();
drop table if exists app.account_deletions;
drop function if exists public.account_deletion_subscription_blockers();
drop trigger if exists workspaces_guard_live_subscription on public.workspaces;
drop function if exists app.guard_workspace_live_subscription();
drop function if exists app.workspace_has_live_subscription(uuid);
