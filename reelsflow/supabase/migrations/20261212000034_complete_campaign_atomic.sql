-- Zellon AI — Migration 34. Conclusão de campanha sem corrida com "Tentar novamente".
-- Defeito (auditoria de 12/12/2026, reproduzido em apps/worker/test/retry-reopen.test.ts): o worker escolhia as
-- campanhas sem pendências num comando e as concluía em outro (`update ... where status = 'active'`), sem checar de
-- novo. Uma retentativa (reschedule_job) entre os dois — ou com a transação aberta enquanto o worker esperava a trava —
-- deixava a publicação "Agendada" numa campanha concluída, que o worker não promove: ela nunca saía.
-- Correção: a conclusão passa a acontecer dentro de uma função que primeiro trava a campanha (FOR UPDATE) e só então
-- confere as pendências. Em READ COMMITTED cada comando da função tem um instantâneo novo, então a conferência enxerga
-- tudo o que quem segurava a trava gravou:
--   - reschedule_job trava a campanha antes da publicação (migration 31): conflita;
--   - inserir publicação numa campanha pega FOR KEY SHARE pela chave estrangeira: conflita com FOR UPDATE.
-- Nada mais muda: mesmas regras de elegibilidade e o mesmo resumo de antes. Só o worker chama (schema app, sem acesso
-- de anon/authenticated). Sem alteração de tabela ou dado.
-- Rollback: docs/rollback/20261212000034_down.sql (remove a função; o worker volta ao caminho antigo sozinho).

create or replace function app.complete_campaign_if_done(p_campaign uuid, p_now timestamptz default now())
returns jsonb language plpgsql set search_path = '' as $$
declare c record; s jsonb;
begin
  select id, source_collection_id, end_date, timezone into c
    from public.campaigns where id = p_campaign and status = 'active' for update;
  if not found then return null; end if;
  if not exists (select 1 from public.publication_jobs j where j.campaign_id = p_campaign) then return null; end if;
  if exists (
    select 1 from public.publication_jobs j
     where j.campaign_id = p_campaign
       and j.status in ('draft','scheduled','queued','preparing','uploading','processing_remote','publishing','failed_retryable','uncertain','needs_review')
  ) then return null; end if;
  if c.source_collection_id is not null and (c.end_date is null or c.end_date >= (p_now at time zone c.timezone)::date) then
    return null;
  end if;
  select coalesce(jsonb_object_agg(t.status, t.n), '{}'::jsonb) into s
    from (select j.status::text as status, count(*)::int as n from public.publication_jobs j where j.campaign_id = p_campaign group by j.status) t;
  update public.campaigns set status = 'completed', completed_at = now(), summary = s where id = p_campaign;
  return s;
end $$;
revoke all on function app.complete_campaign_if_done(uuid, timestamptz) from public;
