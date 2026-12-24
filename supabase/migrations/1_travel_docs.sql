-- Applied to Supabase project work-travel-app as migration travel_docs.
-- Private schema: not exposed through the Data API.
create schema travel;
revoke all on schema travel from public, anon, authenticated;
create table travel.docs (
  collection text not null check (collection in ('trips','options','bookings','days','expenses','reports','settings')),
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,120}$'),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (collection, id)
);
create index docs_trip on travel.docs ((data->>'tripId'));
alter table travel.docs enable row level security;
create function travel.save(p_collection text, p_id text, p_data jsonb) returns jsonb
language sql set search_path = '' as $$
  insert into travel.docs as d (collection, id, data) values (p_collection, p_id, p_data)
  on conflict (collection, id) do update
    set data = d.data || excluded.data, updated_at = now(), deleted_at = null
  returning d.data;
$$;
create function travel.hide(p_collection text, p_id text) returns integer
language sql set search_path = '' as $$
  with h as (
    update travel.docs set deleted_at = now(), updated_at = now()
    where deleted_at is null and ((collection = p_collection and id = p_id)
      or (p_collection = 'trips' and data->>'tripId' = p_id))
    returning 1)
  select count(*)::int from h;
$$;
revoke all on all tables in schema travel from public, anon, authenticated;
revoke all on all functions in schema travel from public, anon, authenticated;
