-- When a trip's dates change, options for anything not booked yet no longer fit: they are hidden, their picks are
-- cleared, and trips.relook tells Claude which kinds to look up again. Bookings are never touched.
create function travel.dates_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_booked text[]; v_kinds text[]; v_picks jsonb;
begin
  select coalesce(array_agg(distinct data->>'kind'), '{}') into v_booked from travel.docs where collection = 'bookings' and deleted_at is null and data->>'tripId' = new.id;
  select coalesce(array_agg(k), '{}') into v_kinds from unnest(array['flight', 'hotel', 'car']) k where not k = any(v_booked) and coalesce(new.data->'needs'->>k, 'true') <> 'false';
  update travel.docs set deleted_at = now(), updated_at = now()
    where collection = 'options' and deleted_at is null and data->>'tripId' = new.id and not data->>'kind' = any(v_booked);
  v_picks := case when jsonb_typeof(new.data->'picks') = 'object' then new.data->'picks' else '{}' end;
  if not 'flight' = any(v_booked) then v_picks := v_picks - array['flight', 'flightOut', 'flightBack']; new.data := new.data - array['fares', 'fareNote']; end if;
  if not 'hotel' = any(v_booked) then v_picks := v_picks - 'hotel'; end if;
  if not 'car' = any(v_booked) then v_picks := v_picks - 'car'; new.data := new.data - 'carPlan'; end if;
  new.data := new.data || jsonb_build_object('picks', v_picks, 'relook', jsonb_build_object('at', now(), 'why', 'dates', 'kinds', to_jsonb(v_kinds), 'booked', to_jsonb(v_booked),
    'was', jsonb_build_object('start', old.data->>'start', 'end', old.data->>'end')));
  return new;
end $$;
revoke execute on function travel.dates_changed() from public, anon, authenticated;
create trigger dates_changed before update on travel.docs for each row
  when (new.collection = 'trips' and new.deleted_at is null and old.deleted_at is null and (new.data->>'start' is distinct from old.data->>'start' or new.data->>'end' is distinct from old.data->>'end'))
  execute function travel.dates_changed();

-- A new look-up asked for on the phone starts Claude's check when that is connected.
create function travel.relook_asked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then perform travel.call_hook('answer'); end if;
  return null;
end $$;
revoke execute on function travel.relook_asked() from public, anon, authenticated;
create trigger relook_asked after update on travel.docs for each row
  when (new.collection = 'trips' and new.data->'relook'->>'at' is not null and new.data->'relook'->>'at' is distinct from old.data->'relook'->>'at') execute function travel.relook_asked();

-- An option that comes back under an old id counts as new.
create trigger doc_back after update on travel.docs for each row
  when (new.collection in ('options', 'bookings') and old.deleted_at is not null and new.deleted_at is null) execute function travel.doc_added();
