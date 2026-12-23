-- Reversão da migration 54 (egress_grants). Transação única; não apaga mídia nem consumo estimado.
-- Efeito: o navegador volta a poder assinar vídeos direto (contorno reaberto) e a medição real deixa de existir.
-- Uso: psql "$DB" -v ON_ERROR_STOP=1 -1 -f docs/rollback/m54_homologacao.sql
drop policy if exists media_objects_select on storage.objects;
create policy media_objects_select on storage.objects for select to authenticated
  using (bucket_id = 'media' and app.has_role(app.try_uuid((storage.foldername(name))[1]), 'viewer'));

create or replace function public.egress_reserve(p_workspace uuid, p_media uuid[], p_purpose text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.has_role(p_workspace, 'viewer') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  perform app.egress_take(auth.uid());
  return app.egress_account(p_workspace, p_media, p_purpose, auth.uid()::text);
end $$;
revoke all on function public.egress_reserve(uuid, uuid[], text) from public, anon;
grant execute on function public.egress_reserve(uuid, uuid[], text) to authenticated;

drop function if exists public.workspace_egress(uuid);
drop function if exists public.egress_measured_record(uuid, bigint, text, timestamptz, timestamptz, text);
drop table if exists public.egress_measurements;
drop function if exists app.egress_granted(text);
drop table if exists app.egress_grants;

update public.billing_plan_versions
   set limits = limits - 'egress_bytes_month',
       note = 'RASCUNHO plano único Brazil first: R$ 99,90/mês ou R$ 899,10/ano (BRL); futuro US$ 20/US$ 180 (USD). Cotas provisórias: 50 GB, 300 min de transcrição, 300 créditos de IA, 1 conta por rede social; sem cobrança de excedente.'
 where plan = 'pro' and version = 3 and status = 'draft';

delete from supabase_migrations.schema_migrations where name = 'egress_grants';
