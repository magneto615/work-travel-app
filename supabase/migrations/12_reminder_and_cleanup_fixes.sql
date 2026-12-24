-- Reminders follow the day types set by hand and the ticked "Fill the tank", a deleted trip takes its waiting
-- notifications with it, and the every-minute job's own log is kept to three days so it can't fill the database.
create or replace function travel.reminders(p_now timestamptz default now()) returns void
language plpgsql security definer set search_path = '' as $$
declare t record; r record; v_home timestamp := p_now at time zone 'America/New_York'; v_here timestamp; v_start date; v_end date; v_drop timestamp;
begin
  for t in select id, data from travel.docs where collection = 'trips' and deleted_at is null and coalesce(data->>'completed', '') <> 'true' loop
    v_start := travel.local_time(t.data->>'start')::date; v_end := travel.local_time(t.data->>'end')::date;
    continue when v_start is null or v_end is null or v_home::date < v_start - 1 or v_home::date > v_end + 2;
    v_here := travel.trip_now(t.data->>'tz', p_now);
    -- Filling the tank: two hours before the car goes back, or 6 PM the evening before an early return.
    select min(travel.local_time(data->>'dropoff')) filter (where length(data->>'dropoff') > 10) into v_drop from travel.docs
      where collection = 'bookings' and deleted_at is null and data->>'tripId' = t.id and data->>'kind' = 'car';
    if v_drop is null then
      select max(travel.local_time(data->>'leave')) filter (where length(data->>'leave') > 10) - interval '2 hours' into v_drop from travel.docs
        where collection = 'bookings' and deleted_at is null and data->>'tripId' = t.id and data->>'kind' = 'flight';
    end if;
    v_drop := coalesce(v_drop, v_end + time '14:00') - interval '2 hours';
    if v_drop::time < '08:00' then v_drop := v_drop::date - 1 + time '18:00'; end if;
    for r in
      select 'leave:' || t.id || ':' || v_start as key, 'You leave tomorrow' as title, 'Your trip details are in the app.' as body, 't-' || t.id as go, v_home as at_now, v_start - 1 + time '09:00' as at_time
      union all
      select 'notes:' || t.id || ':' || v_here::date, 'Add today''s notes', 'A few lines on today''s work, while it''s fresh.', 't-' || t.id || '-days', v_here, v_here::date + time '19:00'
        from travel.site_days(t.id) s left join travel.docs d on d.collection = 'days' and d.deleted_at is null and d.id = t.id || '_' || v_here::date
        where v_here::date between v_start and v_end
          and case when coalesce(d.data->>'kind', '') <> '' then d.data->>'kind' in ('service', 'both') else v_here::date between s.d_from and s.d_to end
          and concat(d.data->>'done', d.data->>'issues', d.data->>'settings', d.data->>'recs') = ''
      union all
      select 'fuel:' || t.id || ':' || v_end, 'Fill the tank', 'Fuel up before you return the rental car.', 't-' || t.id, v_here, v_drop
        where coalesce(t.data->'checks'->>'fuel', '') <> 'true'
          and exists (select 1 from travel.docs where collection = 'bookings' and deleted_at is null and data->>'tripId' = t.id and data->>'kind' = 'car')
      union all
      select 'report:' || t.id || ':' || v_end, 'Your trip report is ready to review', 'Check the hours, notes and costs, then approve it.', 't-' || t.id || '-report', v_home, v_end + 1 + time '09:00'
        where not exists (select 1 from travel.docs where collection = 'reports' and deleted_at is null and id = t.id and coalesce(data->>'body', '') <> '')
    loop
      if r.at_now >= r.at_time and r.at_now < r.at_time + interval '3 hours' and not exists (select 1 from travel.notices where key = r.key) then
        perform travel.notify(r.key, r.title, r.body, r.go);
      end if;
    end loop;
  end loop;
end $$;

create or replace function travel.every_minute() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform travel.reminders();
  if extract(minute from now()) = 30 then
    delete from travel.notices where created_at < now() - interval '60 days';
    delete from cron.job_run_details where end_time < now() - interval '3 days';
  end if;
  if exists (select 1 from travel.push_devices) and exists (select 1 from travel.notices
    where sent_at is null and due <= now() and due > now() - interval '1 day' and tries < 5 and (claimed_at is null or claimed_at < now() - interval '2 minutes')) then
    perform travel.call_hook('push');
  end if;
end $$;

create function travel.trip_hidden() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from travel.notices where sent_at is null and split_part(key, ':', 2) = new.id;
  return null;
end $$;
revoke execute on function travel.trip_hidden() from public, anon, authenticated;
create trigger trip_hidden after update on travel.docs for each row
  when (new.collection = 'trips' and new.deleted_at is not null and old.deleted_at is null) execute function travel.trip_hidden();
