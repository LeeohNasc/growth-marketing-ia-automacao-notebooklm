-- 69: Satisfação nativa (sem serviço externo): avaliação por estrelas, NPS separado e convite ocasional.
--
-- Privacidade: cada usuário só lê o que ele mesmo enviou (RLS); nada é editável ou apagável pelo cliente; a leitura
-- geral é exclusiva do administrador por função própria (mig 70). Textos são conteúdo não confiável: guardados como
-- texto puro (o app nunca os interpreta como HTML). Nada aqui é publicado como depoimento.
-- Anti-spam: 1 avaliação a cada 20 h por usuário, sem repetir conteúdo idêntico em 30 dias; 1 NPS a cada 30 dias.
-- Convite: no máximo a cada 14 dias, nunca obrigatório; "depois" adia 7 dias, "não quero" adia 30 dias e, após
-- 3 recusas, o convite para de aparecer por 180 dias. A opção permanente de avaliar continua sempre disponível.
--
-- ROLLBACK: drop function public.feedback_prompt_mark(text, text); drop function public.feedback_prompt_due();
--           drop table public.feedback_prompt_state; drop table public.nps_responses; drop table public.product_ratings;
--           drop function app.guard_product_rating(); drop function app.guard_nps_response(); drop function app.rating_categories();

create or replace function app.rating_categories() returns text[] language sql immutable as $$
  select array['facilidade', 'design', 'editor', 'legendas', 'ia', 'agendamento', 'publicacao', 'conexao',
               'desempenho', 'armazenamento', 'preco', 'sugestao', 'erro', 'outros']
$$;

create table public.product_ratings (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  workspace_id uuid references public.workspaces (id) on delete set null,
  stars        smallint not null check (stars between 1 and 5),
  category     text check (category in ('facilidade', 'design', 'editor', 'legendas', 'ia', 'agendamento', 'publicacao', 'conexao',
                                        'desempenho', 'armazenamento', 'preco', 'sugestao', 'erro', 'outros')),
  liked        text check (char_length(liked) <= 1000),
  improve      text check (char_length(improve) <= 1000),
  problem      text check (char_length(problem) <= 1000),
  wish         text check (char_length(wish) <= 1000),
  source       text not null default 'manual' check (source in ('manual', 'prompt')),
  created_at   timestamptz not null default now()
);
create index product_ratings_created_idx on public.product_ratings (created_at desc);
create index product_ratings_user_idx on public.product_ratings (user_id, created_at desc);
alter table public.product_ratings enable row level security;
create policy product_ratings_insert on public.product_ratings for insert to authenticated
  with check (user_id = (select auth.uid()) and (workspace_id is null or app.has_role(workspace_id, 'viewer')));
create policy product_ratings_select_own on public.product_ratings for select to authenticated using (user_id = (select auth.uid()));
revoke update, delete on public.product_ratings from authenticated;
revoke all on public.product_ratings from anon;

create table public.nps_responses (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  workspace_id uuid references public.workspaces (id) on delete set null,
  score        smallint not null check (score between 0 and 10),
  comment      text check (char_length(comment) <= 1000),
  created_at   timestamptz not null default now()
);
create index nps_responses_created_idx on public.nps_responses (created_at desc);
create index nps_responses_user_idx on public.nps_responses (user_id, created_at desc);
alter table public.nps_responses enable row level security;
create policy nps_insert on public.nps_responses for insert to authenticated
  with check (user_id = (select auth.uid()) and (workspace_id is null or app.has_role(workspace_id, 'viewer')));
create policy nps_select_own on public.nps_responses for select to authenticated using (user_id = (select auth.uid()));
revoke update, delete on public.nps_responses from authenticated;
revoke all on public.nps_responses from anon;

-- Normaliza (texto vazio → nulo, sem caracteres de controle) e aplica os limites anti-spam.
create or replace function app.guard_product_rating()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  new.liked   := nullif(btrim(regexp_replace(new.liked,   '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g')), '');
  new.improve := nullif(btrim(regexp_replace(new.improve, '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g')), '');
  new.problem := nullif(btrim(regexp_replace(new.problem, '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g')), '');
  new.wish    := nullif(btrim(regexp_replace(new.wish,    '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g')), '');
  new.created_at := now();
  if exists (select 1 from public.product_ratings r where r.user_id = new.user_id and r.created_at > now() - interval '20 hours') then
    raise exception 'rate limited: product_ratings' using errcode = '54000';
  end if;
  t := concat_ws('|', new.stars, new.category, new.liked, new.improve, new.problem, new.wish);
  if exists (select 1 from public.product_ratings r where r.user_id = new.user_id and r.created_at > now() - interval '30 days'
               and concat_ws('|', r.stars, r.category, r.liked, r.improve, r.problem, r.wish) = t
               and (new.liked is not null or new.improve is not null or new.problem is not null or new.wish is not null)) then
    raise exception 'duplicate rating' using errcode = '23505';
  end if;
  return new;
end $$;
create trigger product_ratings_guard before insert on public.product_ratings for each row execute function app.guard_product_rating();

create or replace function app.guard_nps_response()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.comment := nullif(btrim(regexp_replace(new.comment, '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g')), '');
  new.created_at := now();
  if exists (select 1 from public.nps_responses r where r.user_id = new.user_id and r.created_at > now() - interval '30 days') then
    raise exception 'rate limited: nps_responses' using errcode = '54000';
  end if;
  return new;
end $$;
create trigger nps_responses_guard before insert on public.nps_responses for each row execute function app.guard_nps_response();

-- Estado do convite por usuário (só o próprio usuário, e só pelas funções abaixo).
create table public.feedback_prompt_state (
  user_id         uuid primary key references auth.users (id) on delete cascade,
  last_prompted_at timestamptz,
  snoozed_until   timestamptz,
  dismiss_count   integer not null default 0,
  updated_at      timestamptz not null default now()
);
alter table public.feedback_prompt_state enable row level security;
revoke all on public.feedback_prompt_state from anon, authenticated;

-- Qual convite mostrar agora: 'rating', 'nps' ou nulo. Só depois de uso real (conta com 3+ dias e conteúdo
-- agendado ou publicado num workspace do usuário). O app ainda evita telas de edição, exportação e publicação.
create or replace function public.feedback_prompt_due()
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s public.feedback_prompt_state;
  v_created timestamptz;
begin
  if v_uid is null then return null; end if;
  select u.created_at into v_created from auth.users u where u.id = v_uid;
  if v_created is null or v_created > now() - interval '3 days' then return null; end if;
  select * into s from public.feedback_prompt_state where user_id = v_uid;
  if s.user_id is not null then
    if s.snoozed_until is not null and s.snoozed_until > now() then return null; end if;
    if s.last_prompted_at is not null and s.last_prompted_at > now() - interval '14 days' then return null; end if;
    if s.dismiss_count >= 3 and s.updated_at > now() - interval '180 days' then return null; end if;
  end if;
  if not exists (select 1 from public.workspace_members m join public.publication_jobs j on j.workspace_id = m.workspace_id
                  where m.user_id = v_uid and j.status in ('scheduled', 'queued', 'published')) then
    return null;
  end if;
  if not exists (select 1 from public.product_ratings r where r.user_id = v_uid and r.created_at > now() - interval '60 days') then
    return 'rating';
  end if;
  if v_created < now() - interval '14 days'
     and not exists (select 1 from public.nps_responses r where r.user_id = v_uid and r.created_at > now() - interval '90 days') then
    return 'nps';
  end if;
  return null;
end $$;

create or replace function public.feedback_prompt_mark(p_kind text, p_action text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_kind not in ('rating', 'nps') or p_action not in ('shown', 'snooze', 'dismiss') then
    raise exception 'invalid' using errcode = '22023';
  end if;
  insert into public.feedback_prompt_state as s (user_id, last_prompted_at, snoozed_until, dismiss_count, updated_at)
  values (v_uid, now(),
          case p_action when 'snooze' then now() + interval '7 days' when 'dismiss' then now() + interval '30 days' end,
          case when p_action = 'dismiss' then 1 else 0 end, now())
  on conflict (user_id) do update set
    last_prompted_at = now(),
    snoozed_until = case p_action when 'snooze' then now() + interval '7 days' when 'dismiss' then now() + interval '30 days' else s.snoozed_until end,
    dismiss_count = s.dismiss_count + case when p_action = 'dismiss' then 1 else 0 end,
    updated_at = now();
end $$;

revoke all on function public.feedback_prompt_due() from public, anon;
revoke all on function public.feedback_prompt_mark(text, text) from public, anon;
grant execute on function public.feedback_prompt_due() to authenticated;
grant execute on function public.feedback_prompt_mark(text, text) to authenticated;
