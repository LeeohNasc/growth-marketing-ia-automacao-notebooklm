-- Planejamento editorial (Zellon AI V4.0). Migration 30.
-- Um conteúdo planejado é uma campanha em RASCUNHO com editorial_status = 'planned'. Rascunhos nunca entram na
-- fila (o worker só promove publicações 'scheduled' de campanhas 'active'). Este arquivo só acrescenta:
--   - campaigns.editorial_status ('planned' | 'approved'; padrão 'approved' = comportamento atual inalterado);
--   - quem aprovou e quando;
--   - travas no banco: aprovar exige admin; campanha planejada não ativa; publicação de campanha planejada
--     não sai do rascunho (só pode ser cancelada).
-- Nenhuma linha existente muda de valor. Rollback: docs/rollback/20261209000030_down.sql.

alter table public.campaigns
  add column editorial_status text not null default 'approved' check (editorial_status in ('planned', 'approved')),
  add column approved_by uuid references auth.users(id) on delete set null,
  add column approved_at timestamptz;

create function app.guard_campaign_editorial()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.editorial_status = 'planned' and new.status <> 'draft' then
      raise exception 'planned content must stay in draft' using errcode = 'P0001';
    end if;
    new.approved_by := null;
    new.approved_at := null;
    return new;
  end if;
  if new.editorial_status is distinct from old.editorial_status then
    if old.status <> 'draft' then
      raise exception 'editorial status is fixed after scheduling' using errcode = 'P0001';
    end if;
    if new.editorial_status = 'approved' then
      -- chamadas com usuário (API) exigem admin; processos internos sem usuário não passam por aqui
      if (select auth.uid()) is not null and not app.has_role(new.workspace_id, 'admin') then
        raise exception 'approval requires admin' using errcode = '42501';
      end if;
      new.approved_by := (select auth.uid());
      new.approved_at := now();
    else
      new.approved_by := null;
      new.approved_at := null;
    end if;
  elsif new.approved_by is distinct from old.approved_by or new.approved_at is distinct from old.approved_at then
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
  end if;
  if new.editorial_status = 'planned' and new.status not in ('draft', 'archived') then
    raise exception 'content not approved' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger campaigns_editorial before insert or update on public.campaigns
  for each row execute function app.guard_campaign_editorial();

-- Defesa extra: nenhuma publicação de campanha planejada sai do rascunho (exceto cancelamento).
create function app.guard_job_editorial()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status not in ('draft', 'cancelled') and new.campaign_id is not null
     and (tg_op = 'INSERT' or old.status is distinct from new.status)
     and exists (select 1 from public.campaigns c where c.id = new.campaign_id and c.editorial_status = 'planned') then
    raise exception 'content not approved' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger publication_jobs_editorial before insert or update of status on public.publication_jobs
  for each row execute function app.guard_job_editorial();

-- O usuário só escreve editorial_status (mesmo padrão de grants por coluna da migration 3); quem/quando aprovou é do banco.
grant insert (editorial_status), update (editorial_status) on public.campaigns to authenticated;

revoke all on function app.guard_campaign_editorial() from public, anon, authenticated;
revoke all on function app.guard_job_editorial() from public, anon, authenticated;
