-- Beta controlado V1.0 — painel de acompanhamento (SOMENTE LEITURA; rodar como service_role no SQL Editor do ambiente do beta).
-- Participantes = convites com note começando por 'beta-controlado'. Saída sem e-mail, nome ou conteúdo: só P1..P5 e números.
-- Workspaces sintéticos/de teste ficam de fora porque não pertencem a convidados do beta.

with part as (
  select row_number() over (order by b.created_at) as n, u.id as user_id, b.created_at as invited_at, b.accepted_at
    from public.beta_invites b join auth.users u on lower(u.email) = b.email
   where b.note like 'beta-controlado%' and b.revoked_at is null
),
ws as (
  select p.n, w.id as workspace_id, w.created_at
    from part p join public.workspace_members m on m.user_id = p.user_id and m.role = 'owner'
    join public.workspaces w on w.id = m.workspace_id
)
select 'P' || p.n as participante,
       p.accepted_at::date                                                      as cadastro,
       (select count(*) from ws where ws.n = p.n)                                as workspaces,
       (select count(*) from public.media_assets a join ws on ws.workspace_id = a.workspace_id and ws.n = p.n where a.deleted_at is null) as midias,
       (select round(sum(a.size_bytes) / 1e6) from public.media_assets a join ws on ws.workspace_id = a.workspace_id and ws.n = p.n where a.deleted_at is null) as mb,
       (select count(*) from public.studio_projects s join ws on ws.workspace_id = s.workspace_id and ws.n = p.n) as projetos_studio,
       (select count(*) from public.split_projects s join ws on ws.workspace_id = s.workspace_id and ws.n = p.n) as projetos_tela_dividida,
       -- tempo até o 1º conteúdo exportado (render ligado a projeto Studio ou Tela Dividida)
       (select min(x.t) from (select s.rendered_at t from public.studio_projects s join ws on ws.workspace_id = s.workspace_id and ws.n = p.n
                              union all select s.rendered_at from public.split_projects s join ws on ws.workspace_id = s.workspace_id and ws.n = p.n) x) - p.accepted_at as ate_1a_exportacao,
       (select count(*) from public.social_accounts s join ws on ws.workspace_id = s.workspace_id and ws.n = p.n where s.status = 'active' and s.platform <> 'mock') as redes_reais,
       (select count(*) from public.social_accounts s join ws on ws.workspace_id = s.workspace_id and ws.n = p.n where s.provider = 'zernio' and s.status <> 'disconnected') as contas_zernio_cobraveis,
       (select count(*) from public.ai_requests r join ws on ws.workspace_id = r.workspace_id and ws.n = p.n) as ia_chamadas,
       (select round(coalesce(sum(r.cost_micros), 0) / 1e6, 4) from public.ai_requests r join ws on ws.workspace_id = r.workspace_id and ws.n = p.n) as ia_usd,
       (select count(*) from public.feedback f where f.user_id = p.user_id) as feedbacks,
       (select count(*) from public.client_errors e where e.user_id = p.user_id) as erros_navegador
  from part p order by p.n;

-- Totais de custo do beta (teto de autorização: ver docs/BETA_CONTROLADO_V1.md §3)
-- select count(*) filter (where provider = 'zernio' and status <> 'disconnected') as zernio_total from public.social_accounts;
-- select total_seconds_used, total_seconds_cap from public.transcribe_settings;
-- select sum(cost_micros)/1e6 as ia_usd_mes from public.ai_requests where created_at >= date_trunc('month', now());
