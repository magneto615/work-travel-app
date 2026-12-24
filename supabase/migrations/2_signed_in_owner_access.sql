-- Only accounts listed here can see or change anything. Starts empty.
create table travel.owner (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table travel.owner enable row level security;
revoke all on travel.owner from public, anon, authenticated;

create function travel.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from travel.owner where user_id = (select auth.uid()));
$$;

create policy owner_reads on travel.docs for select to authenticated using ((select travel.is_owner()));
create policy owner_adds on travel.docs for insert to authenticated with check ((select travel.is_owner()));
create policy owner_changes on travel.docs for update to authenticated using ((select travel.is_owner())) with check ((select travel.is_owner()));

revoke execute on all functions in schema travel from public, anon;
grant usage on schema travel to authenticated;
grant select, insert, update on travel.docs to authenticated;
grant execute on function travel.is_owner(), travel.save(text, text, jsonb), travel.hide(text, text) to authenticated;

create function public.app_load() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('allowed', travel.is_owner(), 'docs',
    coalesce((select jsonb_agg(jsonb_build_object('collection', collection, 'id', id, 'data', data))
      from travel.docs where deleted_at is null), '[]'::jsonb));
$$;
create function public.app_save(p_collection text, p_id text, p_data jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select travel.save(p_collection, p_id, p_data); $$;
create function public.app_hide(p_collection text, p_id text) returns integer
language sql security invoker set search_path = '' as $$ select travel.hide(p_collection, p_id); $$;
revoke execute on function public.app_load(), public.app_save(text, text, jsonb), public.app_hide(text, text) from public, anon;
grant execute on function public.app_load(), public.app_save(text, text, jsonb), public.app_hide(text, text) to authenticated;
