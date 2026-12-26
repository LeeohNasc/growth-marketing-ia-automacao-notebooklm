-- Pro V3 com 150 GB/mês de tráfego — PREPARADO, CONDICIONADO. Só roda com os dois portões registrados em
-- app.release_gates (mig 56): 'r2_validated' (R2 ligado e validado: driver S3 + cópia verificada + regressão) e
-- 'margin_validated' (margem de contribuição medida ≥ 50% com dados reais de tráfego). Precisa de autorização.
-- Pro V3 em rascunho: altera o rascunho. Já ativo (imutável): cria a próxima versão em rascunho com 150 GB
-- (a ativação é outra decisão). Nunca aposenta versões. Reversão: voltar a 30 GB no rascunho, ou descartar a nova versão.
begin;
do $$
declare v public.billing_plan_versions; nextv int;
begin
  if to_regclass('app.release_gates') is null then
    raise exception 'portão ausente: aplique a migration 56 (storage_r2)';
  end if;
  if (select count(distinct code) from app.release_gates where code in ('r2_validated', 'margin_validated') and passed_at is not null) < 2 then
    raise exception 'portão não aprovado: r2_validated e margin_validated precisam estar registrados';
  end if;
  if coalesce((select driver from app.storage_settings where id), 'supabase') <> 's3' then
    raise exception 'portão não aprovado: armazenamento ainda é o Supabase';
  end if;
  select * into v from public.billing_plan_versions where plan = 'pro' and version = 3;
  if v.status = 'draft' then
    update public.billing_plan_versions
       set limits = v.limits || jsonb_build_object('egress_bytes_month', 150::bigint * 1024 * 1024 * 1024) where id = v.id;
  else
    select max(version) + 1 into nextv from public.billing_plan_versions where plan = 'pro';
    insert into public.billing_plan_versions (plan, version, status, limits, features, note)
    values ('pro', nextv, 'draft', v.limits || jsonb_build_object('egress_bytes_month', 150::bigint * 1024 * 1024 * 1024), v.features,
            'Pro V3 com 150 GB/mês (após R2 e margem validados).');
  end if;
end $$;
commit;
