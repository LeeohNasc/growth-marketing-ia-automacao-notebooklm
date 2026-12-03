-- Rollback da migration 20261201000019_meta_deletion_count_fix.sql
-- Restaura public.meta_data_deletion(text) exatamente como na migration 20261119000004 (versão hoje em produção:
-- hash da definição, sem comentários, idêntico ao da produção em 03/12/2026). Mesma assinatura e permissões;
-- só a contagem de contas sob concorrência volta ao comportamento anterior. Sem efeito em dados.
begin;
create or replace function public.meta_data_deletion(p_meta_user_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_code text; v_n integer := 0; r record;
begin
  v_code := encode(extensions.gen_random_bytes(12), 'hex');
  for r in select distinct t.social_account_id from public.social_account_tokens t where t.meta_user_id = p_meta_user_id loop
    update public.publication_jobs set status = 'cancelled'
     where social_account_id = r.social_account_id and status in ('draft', 'scheduled', 'queued', 'failed_retryable', 'failed_permanent', 'needs_review');
    delete from public.social_account_tokens where social_account_id = r.social_account_id;
    update public.social_accounts set status = 'disconnected', display_name = 'Conta removida a pedido do titular', avatar_url = null,
           settings = settings - 'meta_user_id'
     where id = r.social_account_id;
    v_n := v_n + 1;
  end loop;
  delete from public.oauth_states where pending ->> 'meta_user_id' = p_meta_user_id;
  insert into public.data_deletion_requests (confirmation_code, external_user_id, status, accounts_removed, completed_at)
  values (v_code, encode(extensions.digest(p_meta_user_id, 'sha256'), 'hex'), 'completed', v_n, now());
  return v_code;
end $$;
revoke all on function public.meta_data_deletion(text) from public, anon, authenticated;
grant execute on function public.meta_data_deletion(text) to service_role;
commit;
