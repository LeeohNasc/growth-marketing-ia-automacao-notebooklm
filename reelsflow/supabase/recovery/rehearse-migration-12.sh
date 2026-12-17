#!/usr/bin/env bash
set -euo pipefail
[[ "${PGHOST:-}" == 127.0.0.1 && "${GITHUB_ACTIONS:-}" == true ]]
umask 077
work="$(mktemp -d)"
source_db=criaflow_legacy12
target_db=criaflow_target27
createdb --maintenance-db=postgres "$source_db"
createdb --maintenance-db=postgres "$target_db"
p() { local db="$1"; shift; psql -Xq -v ON_ERROR_STOP=1 -d "$db" "$@"; }
for db in "$source_db" "$target_db"; do
  p "$db" -f supabase/tests/supabase-shim.sql
done
for f in supabase/migrations/*.sql; do
  p "$target_db" -f "$f"
  version="$(basename "$f")"
  if [[ "${version:12:2}" -le 10 ]]; then p "$source_db" -f "$f"; fi
done
[[ "$version" == 20261204000027_studio_projects.sql ]]
curl -fsSL --retry 2 "https://raw.githubusercontent.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/c8b7c3b976bd11632b43f93dc78d5dfa949c499a/reelsflow/supabase/migrations/20261121000012_billing_stripe.sql" > "$work/12.sql"
[[ "$(git hash-object "$work/12.sql")" == 008bc39dca40b66d86700c1fa4c105a2f3033115 ]]
p "$source_db" -f "$work/12.sql"
for db in "$source_db" "$target_db"; do
  p "$db" <<'SQL'
insert into auth.users(id,email) values ('10000000-0000-4000-8000-000000000001','legado@exemplo.test');
insert into public.workspaces(id,name,slug,created_by) values
 ('10000000-0000-4000-8000-000000000002','Legado','legado','10000000-0000-4000-8000-000000000001');
insert into public.subscriptions(workspace_id,plan)
values ('10000000-0000-4000-8000-000000000002','starter') on conflict (workspace_id) do nothing;
SQL
done
p "$source_db" <<'SQL'
update public.subscriptions set provider='stripe',stripe_customer_id='cus_Legacy12',stripe_subscription_id='sub_Legacy12',
 stripe_price_id='price_Legacy12',billing_interval='month',provider_status='active',current_period_end='2027-01-01',provider_synced_at='2026-12-01'
where workspace_id='10000000-0000-4000-8000-000000000002';
insert into public.billing_checkout_sessions(id,workspace_id,plan,billing_interval,stripe_price_id,stripe_session_id,status)
values ('10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','starter','month','price_Legacy12','cs_Legacy12','completed');
insert into public.billing_events(event_id,type,stripe_created,livemode,workspace_id,object_id,status,attempts)
values ('evt_Legacy12','checkout.session.completed','2026-12-01',false,'10000000-0000-4000-8000-000000000002','cs_Legacy12','processed',2);
SQL
subcols=workspace_id,provider,stripe_customer_id,stripe_subscription_id,stripe_price_id,billing_interval,provider_status,current_period_end,cancel_at_period_end,provider_synced_at
checkoutcols=id,workspace_id,plan,billing_interval,stripe_price_id,stripe_session_id,url,status,created_by,created_at,expires_at
eventcols=event_id,type,stripe_created,livemode,workspace_id,object_id,status,attempts,note,received_at,processed_at
for item in "subscriptions:$subcols" "billing_checkout_sessions:$checkoutcols" "billing_events:$eventcols"; do
  table="${item%%:*}"
  cols="${item#*:}"
  p "$source_db" -c "\\copy (select $cols from public.$table) to '$work/$table.csv' with (format csv)"
done
# A estrutura canônica é criada pelas migrations; o transporte escreve apenas dados.
schema() {
  pg_dump -s --no-owner --no-acl -d "$target_db" | sed -E '/^\\(un)?restrict /d'
}
schema >"$work/before.sql"
cat >"$work/import.sql" <<SQL
begin;
create temp table legacy_subscriptions as select $subcols from public.subscriptions with no data;
create temp table legacy_billing_checkout_sessions as select $checkoutcols from public.billing_checkout_sessions with no data;
create temp table legacy_billing_events as select $eventcols from public.billing_events with no data;
\\copy legacy_subscriptions from '$work/subscriptions.csv' with (format csv)
\\copy legacy_billing_checkout_sessions from '$work/billing_checkout_sessions.csv' with (format csv)
\\copy legacy_billing_events from '$work/billing_events.csv' with (format csv)
insert into public.billing_prices (plan_version_id,billing_interval,unit_amount,stripe_price_id,active)
select id,'month',1200,'price_Legacy12',false from public.billing_plan_versions where plan='starter' order by version limit 1;
update public.subscriptions d set stripe_customer_id=s.stripe_customer_id
from legacy_subscriptions s where d.workspace_id=s.workspace_id;
select public.billing_apply_subscription(s.workspace_id,s.stripe_customer_id,s.stripe_subscription_id,
  s.stripe_price_id,s.provider_status,s.current_period_end,s.cancel_at_period_end,s.provider_synced_at)
from legacy_subscriptions s;
\\i supabase/recovery/import-legacy-billing-data.sql
SQL
cat >>"$work/import.sql" <<'SQL'
do $fixture$ begin
 if not exists (select 1 from public.subscriptions where stripe_subscription_id='sub_Legacy12' and plan_version_id is not null and current_period_end='2027-01-01') then
   raise exception 'Assinatura original não reconciliada';
 end if;
 if not exists (select 1 from public.billing_checkout_sessions c join public.billing_prices p on p.id=c.price_row_id
    where c.stripe_session_id='cs_Legacy12' and p.stripe_price_id='price_Legacy12' and c.status='completed') then
   raise exception 'Checkout original não preservado';
 end if;
 if public.billing_event_begin('evt_Legacy12','checkout.session.completed',now(),false,'cs_Legacy12') is distinct from 'skip'
   or not exists (select 1 from public.billing_events where event_id='evt_Legacy12' and attempts=2 and status='processed') then
   raise exception 'Replay alterou o evento original';
 end if;
 if has_table_privilege('authenticated','public.billing_events','SELECT') then raise exception 'Evento exposto'; end if;
end $fixture$;
SQL
{ cat "$work/import.sql"; echo 'rollback;'; } | p "$target_db"
[[ "$(p "$target_db" -Atc "select count(*) from public.billing_events where event_id='evt_Legacy12'")" == 0 ]]
{ cat "$work/import.sql"; echo 'commit;'; } | p "$target_db"
schema >"$work/after.sql"
cmp "$work/before.sql" "$work/after.sql"
echo '12 histórica byte a byte → dados para 27: assinatura, checkout, evento, replay, rollback/reaplicação e DDL preservado.'
