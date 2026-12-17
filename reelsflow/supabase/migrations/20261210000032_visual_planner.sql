-- Zellon AI V4.1 — Planejador visual. Migration 32. Só acrescenta; nenhuma linha existente muda de valor.
--
-- 1) Planejar em lote: create_planned_batch cria, numa única transação, a campanha PLANEJADA (rascunho) com os
--    perfis e as mídias na ordem escolhida. Idempotente por (workspace, client_request_id): repetir o pedido
--    (clique duplo, nova tentativa, requisições simultâneas) devolve a mesma campanha, sem duplicar nada.
--    As publicações são calculadas depois por planCampaign (motor determinístico do domínio) e gravadas por
--    save_campaign_plan (que já trava a campanha e não duplica). Planejado nunca entra na fila (migration 30).
-- 2) Prévia do feed: swap_job_times troca, de forma atômica, os horários de duas publicações FUTURAS do mesmo
--    perfil. Não muda status (rascunho continua rascunho: nada é aprovado ou publicado por arrastar), não mexe em
--    publicações concluídas, em andamento, de campanhas encerradas/arquivadas ou dentro da janela de edição.
--
-- Rollback: docs/rollback/20261210000032_down.sql.

alter table public.campaigns add column client_request_id uuid;
create unique index campaigns_client_request_uq on public.campaigns (workspace_id, client_request_id)
  where client_request_id is not null;

create function public.create_planned_batch(
  p_workspace uuid, p_request uuid, p_name text, p_timezone text, p_weekdays smallint[], p_times text[],
  p_start date, p_end date, p_accounts uuid[], p_media uuid[], p_order text default 'manual')
returns table (campaign_id uuid, created boolean)
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_n int; i int;
begin
  if not app.has_role(p_workspace, 'editor') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_request is null then
    raise exception 'request id required' using errcode = '22023';
  end if;
  -- mesmo pedido: devolve o que já existe (a trava abaixo serializa pedidos simultâneos com a mesma chave)
  perform pg_advisory_xact_lock(hashtextextended('zellon:batch:' || p_workspace::text || ':' || p_request::text, 0));
  select c.id into v_id from public.campaigns c where c.workspace_id = p_workspace and c.client_request_id = p_request;
  if v_id is not null then
    campaign_id := v_id; created := false; return next; return;
  end if;

  if coalesce(array_length(p_accounts, 1), 0) not between 1 and 20 then
    raise exception 'between 1 and 20 accounts' using errcode = '22023';
  end if;
  if coalesce(array_length(p_media, 1), 0) not between 1 and 200 then
    raise exception 'between 1 and 200 media' using errcode = '22023';
  end if;
  if (select count(distinct x) from unnest(p_media) x) <> array_length(p_media, 1)
     or (select count(distinct x) from unnest(p_accounts) x) <> array_length(p_accounts, 1) then
    raise exception 'duplicated items' using errcode = '22023';
  end if;
  if p_end is null or p_end < p_start or p_end > p_start + 89 then
    raise exception 'period must be 1 to 90 days' using errcode = '22023';
  end if;
  if p_order not in ('manual', 'upload', 'oldest', 'newest', 'random') then
    raise exception 'invalid order' using errcode = '22023';
  end if;
  select count(*) into v_n from public.social_accounts a
   where a.id = any (p_accounts) and a.workspace_id = p_workspace and a.status <> 'disconnected';
  if v_n <> array_length(p_accounts, 1) then
    raise exception 'account outside workspace or disconnected' using errcode = '42501';
  end if;
  select count(*) into v_n from public.media_assets m
   where m.id = any (p_media) and m.workspace_id = p_workspace and m.status = 'ready' and m.deleted_at is null
     and m.kind in ('video', 'image');
  if v_n <> array_length(p_media, 1) then
    raise exception 'media outside workspace or not ready' using errcode = '42501';
  end if;

  insert into public.campaigns (workspace_id, name, timezone, weekdays, times, start_date, end_date, order_strategy,
                                mode, created_by, editorial_status, client_request_id)
  values (p_workspace, left(trim(p_name), 120), p_timezone, p_weekdays, p_times, p_start, p_end, p_order,
          'mirrored', (select auth.uid()), 'planned', p_request)
  returning id into v_id;
  insert into public.campaign_targets (campaign_id, workspace_id, social_account_id)
  select v_id, p_workspace, a from unnest(p_accounts) a;
  for i in 1 .. array_length(p_media, 1) loop
    insert into public.campaign_media (campaign_id, workspace_id, media_asset_id, position)
    values (v_id, p_workspace, p_media[i], i - 1);
  end loop;
  perform app.audit(p_workspace, 'campaign.batch_planned', 'campaign', v_id::text,
    jsonb_build_object('media', array_length(p_media, 1), 'accounts', array_length(p_accounts, 1), 'start', p_start, 'end', p_end));
  campaign_id := v_id; created := true; return next;
end $$;
revoke all on function public.create_planned_batch(uuid, uuid, text, text, smallint[], text[], date, date, uuid[], uuid[], text) from public, anon;
grant execute on function public.create_planned_batch(uuid, uuid, text, text, smallint[], text[], date, date, uuid[], uuid[], text) to authenticated;

create function public.swap_job_times(p_a uuid, p_b uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.publication_jobs; b public.publication_jobs; v_ca uuid; v_cb uuid;
begin
  if p_a is null or p_b is null or p_a = p_b then
    raise exception 'two different publications required' using errcode = '22023';
  end if;
  select campaign_id into v_ca from public.publication_jobs where id = p_a;
  select campaign_id into v_cb from public.publication_jobs where id = p_b;
  -- mesma ordem de travas de reschedule_job / set_campaign_status: campanhas, depois publicações (por id)
  perform 1 from public.campaigns where id in (v_ca, v_cb) order by id for update;
  perform 1 from public.publication_jobs where id in (p_a, p_b) order by id for update;
  select * into a from public.publication_jobs where id = p_a;
  select * into b from public.publication_jobs where id = p_b;
  if a.id is null or b.id is null or a.workspace_id <> b.workspace_id or not app.has_role(a.workspace_id, 'editor') then
    raise exception 'not found' using errcode = '42501';
  end if;
  if a.social_account_id is distinct from b.social_account_id then
    raise exception 'publications belong to different profiles' using errcode = 'P0001';
  end if;
  if a.status not in ('draft', 'scheduled') or b.status not in ('draft', 'scheduled') then
    raise exception 'only planned or scheduled publications can be reordered' using errcode = 'P0001';
  end if;
  if least(a.scheduled_at, b.scheduled_at) <= now() + app.edit_freeze() then
    raise exception 'publication is too close to its scheduled time' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.campaigns c where c.id in (v_ca, v_cb) and c.status not in ('draft', 'active', 'paused')) then
    raise exception 'campaign is not editable' using errcode = 'P0001';
  end if;
  update public.publication_jobs j
     set scheduled_at = x.at, next_attempt_at = x.at,
         local_date = (x.at at time zone j.timezone)::date, local_time = (x.at at time zone j.timezone)::time,
         dst_adjusted = false, pinned = true
    from (values (a.id, b.scheduled_at), (b.id, a.scheduled_at)) as x(id, at)
   where j.id = x.id;
  perform app.audit(a.workspace_id, 'job.swapped', 'publication_job', a.id::text,
    jsonb_build_object('with', b.id, 'from', a.scheduled_at, 'to', b.scheduled_at));
  perform app.audit(a.workspace_id, 'job.swapped', 'publication_job', b.id::text,
    jsonb_build_object('with', a.id, 'from', b.scheduled_at, 'to', a.scheduled_at));
end $$;
revoke all on function public.swap_job_times(uuid, uuid) from public, anon;
grant execute on function public.swap_job_times(uuid, uuid) to authenticated;
