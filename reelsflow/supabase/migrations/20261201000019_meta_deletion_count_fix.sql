-- ReelsFlow · Callback de exclusão da Meta: contagem de contas afetadas sem duplicidade.
--
-- Defeito: a versão anterior selecionava as contas (snapshot) e somava 1 por conta mesmo quando outra
-- solicitação simultânea já tinha apagado as credenciais. Duas chamadas concorrentes para o mesmo titular
-- registravam "1 conta removida" cada uma, para 1 conta real (a exclusão em si ocorria uma vez só).
--
-- Correção: a própria exclusão das credenciais (DELETE … RETURNING) define as contas afetadas. Uma chamada
-- concorrente espera o bloqueio das mesmas linhas e, após a confirmação da primeira, não encontra mais nada
-- para apagar → conta 0. Mesmo contrato (assinatura, retorno, permissões); comportamento igual sem concorrência.
create or replace function public.meta_data_deletion(p_meta_user_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_ids uuid[];
begin
  v_code := encode(extensions.gen_random_bytes(12), 'hex');

  with gone as (
    delete from public.social_account_tokens t
     where t.meta_user_id = p_meta_user_id
    returning t.social_account_id
  )
  select coalesce(array_agg(distinct g.social_account_id), '{}') into v_ids from gone g;

  if cardinality(v_ids) > 0 then
    -- demais credenciais das mesmas contas (como antes: a conta perde todas as credenciais)
    delete from public.social_account_tokens where social_account_id = any (v_ids);
    update public.publication_jobs set status = 'cancelled'
     where social_account_id = any (v_ids)
       and status in ('draft', 'scheduled', 'queued', 'failed_retryable', 'failed_permanent', 'needs_review');
    update public.social_accounts
       set status = 'disconnected', display_name = 'Conta removida a pedido do titular', avatar_url = null,
           settings = settings - 'meta_user_id'
     where id = any (v_ids);
  end if;

  delete from public.oauth_states where pending ->> 'meta_user_id' = p_meta_user_id;
  insert into public.data_deletion_requests (confirmation_code, external_user_id, status, accounts_removed, completed_at)
  values (v_code, encode(extensions.digest(p_meta_user_id, 'sha256'), 'hex'), 'completed', cardinality(v_ids), now());
  return v_code;
end $$;

revoke all on function public.meta_data_deletion(text) from public, anon, authenticated;
grant execute on function public.meta_data_deletion(text) to service_role;
