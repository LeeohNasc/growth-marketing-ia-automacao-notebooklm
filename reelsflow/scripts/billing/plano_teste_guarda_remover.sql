-- Remove a trava do plano temporário (só depois de o plano ter sido removido pela reversão).
do $$ begin
  if exists (select 1 from public.billing_plans where code = 'teste_homolog') then raise exception 'plano de teste ainda existe: reverta antes'; end if;
  drop trigger if exists zz_guarda_teste_homolog on public.billing_checkout_sessions;
  drop trigger if exists zz_guarda_teste_homolog on public.subscriptions;
  drop function if exists backup_plano_teste.guarda_teste_homolog();
end $$;
select count(*) gatilhos_restantes from pg_trigger where tgname = 'zz_guarda_teste_homolog';
