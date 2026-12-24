-- Contacts: one document per company with its people inside, loaded separately from trips.
alter table travel.docs drop constraint docs_collection_check;
alter table travel.docs add constraint docs_collection_check
  check (collection in ('trips','options','bookings','days','expenses','reports','settings','contacts'));

create or replace function public.app_load() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('allowed', travel.is_owner(), 'docs',
    coalesce((select jsonb_agg(jsonb_build_object('collection', collection, 'id', id, 'data', data))
      from travel.docs where deleted_at is null and collection <> 'contacts'), '[]'::jsonb));
$$;
create function public.app_contacts(p_after text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'data', data) order by id), '[]'::jsonb)
  from (select id, data from travel.docs where deleted_at is null and collection = 'contacts' and id > p_after order by id limit 300) x;
$$;
revoke execute on function public.app_contacts(text) from public, anon;
grant execute on function public.app_contacts(text) to authenticated;
