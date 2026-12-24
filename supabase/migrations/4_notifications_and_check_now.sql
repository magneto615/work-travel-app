-- Phone notifications and the "Check now" button. The app only calls the database; the database calls the
-- app-hook function (supabase/functions/app-hook) with a secret that never leaves the server.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- Server-only values: the hook secret made here, and the push key pair the function makes on its first run.
create table travel.server_keys (name text primary key, value text not null);
create table travel.push_devices (
  endpoint text primary key check (endpoint ~ '^https://([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com)/' and length(endpoint) < 1000),
  keys jsonb not null,
  added_at timestamptz not null default now()
);
create table travel.notices (
  id bigint generated always as identity primary key,
  key text not null,
  title text not null check (length(title) <= 80),
  body text not null check (length(body) <= 200),
  go text not null default '',
  due timestamptz not null default now(),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  tries int not null default 0
);
create unique index notices_waiting on travel.notices (key) where sent_at is null;
alter table travel.server_keys enable row level security;
alter table travel.push_devices enable row level security;
alter table travel.notices enable row level security;
revoke all on travel.server_keys, travel.push_devices, travel.notices from public, anon, authenticated;
insert into travel.server_keys values ('hook_secret', encode(extensions.gen_random_bytes(32), 'hex'));

create function travel.call_hook(p_what text) returns void
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := 'https://bhdzzohjzexevzphoerx.supabase.co/functions/v1/app-hook',
    body := jsonb_build_object('what', p_what),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-secret', (select value from travel.server_keys where name = 'hook_secret')),
    timeout_milliseconds := 20000);
$$;

-- Queue one notification. The part of the key before ":" is its kind: options, question, booked, leave, notes, fuel, report.
-- A kind switched off in settings/notify is skipped. The same key waiting to go out is replaced, not repeated.
create function travel.notify(p_key text, p_title text, p_body text, p_go text default '', p_wait interval default '0') returns void
language sql security definer set search_path = '' as $$
  insert into travel.notices as n (key, title, body, go, due)
  select p_key, p_title, p_body, p_go, now() + p_wait
  where not exists (select 1 from travel.docs where collection = 'settings' and id = 'notify' and data->>split_part(p_key, ':', 1) = 'false')
  on conflict (key) where sent_at is null do update
    set title = excluded.title, body = excluded.body, go = excluded.go, due = least(excluded.due, n.created_at + interval '15 minutes');
$$;

-- New options or a new booking: one notification per trip, a few minutes after the last one lands.
create function travel.doc_added() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_start text; v_trip text := new.data->>'tripId'; v_day text;
begin
  select data->>'start' into v_start from travel.docs where collection = 'trips' and id = v_trip and deleted_at is null;
  if v_start ~ '^\d{4}-\d\d-\d\d$' and v_start >= to_char(now(), 'YYYY-MM-DD') then
    v_day := to_char(v_start::date, 'FMMon FMDD');
    if new.collection = 'options' then
      perform travel.notify('options:' || v_trip, 'Travel options are ready', 'Choices for your ' || v_day || ' trip are in the app.', 't-' || v_trip || '-bookings', interval '3 minutes');
    elsif auth.uid() is null then -- not when the booking was typed in on the phone
      perform travel.notify('booked:' || v_trip, 'Booking added', 'A booking for your ' || v_day || ' trip is in the app.', 't-' || v_trip || '-bookings', interval '3 minutes');
    end if;
  end if;
  return null;
end $$;
create trigger doc_added after insert on travel.docs for each row when (new.collection in ('options', 'bookings')) execute function travel.doc_added();

-- Text to a local date-time, or null when it is not one.
create function travel.local_time(p text) returns timestamp
language plpgsql immutable set search_path = '' as $$
begin return case when p ~ '^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d)?)?$' then p::timestamp end; exception when others then return null; end $$;

-- Local time at the trip. trips.tz is an IANA name such as America/Chicago; Eastern when blank or wrong.
create function travel.trip_now(p_tz text, p_now timestamptz) returns timestamp
language plpgsql stable set search_path = '' as $$
begin return p_now at time zone coalesce(nullif(p_tz, ''), 'America/New_York'); exception when others then return p_now at time zone 'America/New_York'; end $$;

-- Days on site, by the same rule as siteDays() in app.js.
create function travel.site_days(p_id text, out d_from date, out d_to date)
language plpgsql stable set search_path = '' as $$
declare t jsonb; s date; e date; arr timestamp; lv timestamp; g1 date; g2 date;
begin
  select data into t from travel.docs where collection = 'trips' and id = p_id;
  s := travel.local_time(t->>'start')::date; e := travel.local_time(t->>'end')::date;
  if s is null or e is null then return; end if;
  g1 := case when e - s > 1 then s + 1 else s end; g2 := case when e - s > 1 then e - 1 else e end;
  d_from := travel.local_time(t->>'siteFrom')::date; d_to := travel.local_time(t->>'siteTo')::date;
  if d_from is not null and d_to is not null then return; end if;
  with b as (select data from travel.docs where collection = 'bookings' and deleted_at is null and data->>'tripId' = p_id and data->>'kind' = 'flight'),
  f as (select data from b where exists (select 1 from b x where coalesce(x.data->>'arrive', '') <> '' or coalesce(x.data->>'leave', '') <> '')
    union all select data from travel.docs where collection = 'options' and deleted_at is null and id = t->'picks'->>'flight' and data->>'tripId' = p_id
      and not exists (select 1 from b x where coalesce(x.data->>'arrive', '') <> '' or coalesce(x.data->>'leave', '') <> ''))
  select min(travel.local_time(data->>'arrive')) filter (where length(data->>'arrive') > 10 and travel.local_time(data->>'arrive')::date between s and e),
         max(travel.local_time(data->>'leave')) filter (where length(data->>'leave') > 10 and travel.local_time(data->>'leave')::date between s and e) into arr, lv from f;
  if d_from is null then
    d_from := coalesce(arr::date + case when arr::time <= '12:00' then 0 else 1 end, g1);
    if d_to is null then
      d_to := coalesce(lv::date - case when lv::time >= '15:00' then 0 else 1 end, g2);
      if d_from > d_to then d_from := g1; d_to := g2; end if;
    elsif d_from > d_to then d_from := d_to; end if;
  else
    d_to := greatest(coalesce(lv::date - case when lv::time >= '15:00' then 0 else 1 end, g2), d_from);
  end if;
end $$;

-- Timed reminders. Each has its own key, so it goes out once, and only within three hours of its time.
create function travel.reminders(p_now timestamptz default now()) returns void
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
        from travel.site_days(t.id) s where v_here::date between s.d_from and s.d_to and not exists (select 1 from travel.docs
          where collection = 'days' and deleted_at is null and id = t.id || '_' || v_here::date
          and (data->>'kind' in ('off', 'travel') or concat(data->>'done', data->>'issues', data->>'settings', data->>'recs') <> ''))
      union all
      select 'fuel:' || t.id || ':' || v_end, 'Fill the tank', 'Fuel up before you return the rental car.', 't-' || t.id, v_here, v_drop
        where exists (select 1 from travel.docs where collection = 'bookings' and deleted_at is null and data->>'tripId' = t.id and data->>'kind' = 'car')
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

-- Every minute: queue reminders, then send whatever is due.
create function travel.every_minute() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform travel.reminders();
  delete from travel.notices where created_at < now() - interval '60 days';
  if exists (select 1 from travel.push_devices) and exists (select 1 from travel.notices
    where sent_at is null and due <= now() and due > now() - interval '1 day' and tries < 5 and (claimed_at is null or claimed_at < now() - interval '2 minutes')) then
    perform travel.call_hook('push');
  end if;
end $$;

-- What the signed-in app may ask for. Each checks the owner list first.
create function travel.device_on(p_endpoint text, p_keys jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not travel.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if jsonb_typeof(p_keys) <> 'object' or length(p_keys::text) > 500 then raise exception 'bad keys'; end if;
  insert into travel.push_devices (endpoint, keys) values (p_endpoint, p_keys) on conflict (endpoint) do update set keys = excluded.keys;
  return true;
end $$;
create function travel.device_off(p_endpoint text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not travel.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from travel.push_devices where endpoint = p_endpoint;
  return true;
end $$;
create function travel.test_notice() returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not travel.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  perform travel.notify('test', 'Notifications are on', 'You will hear when options are ready or Claude has a question.');
  perform travel.call_hook('push');
  return true;
end $$;
create function travel.check_now() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_last timestamptz;
begin
  if not travel.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select (data->>'askedAt')::timestamptz into v_last from travel.docs where collection = 'settings' and id = 'claude';
  if v_last > now() - interval '1 minute' then return (select data from travel.docs where collection = 'settings' and id = 'claude'); end if;
  perform travel.call_hook('check');
  return travel.save('settings', 'claude', jsonb_build_object('askedAt', now(), 'askState', 'sending'));
end $$;
create function travel.push_key() returns text
language sql stable security definer set search_path = '' as $$
  select value from travel.server_keys where name = 'push_public' and travel.is_owner();
$$;

create function public.app_device_on(p_endpoint text, p_keys jsonb) returns boolean language sql security invoker set search_path = '' as $$ select travel.device_on(p_endpoint, p_keys); $$;
create function public.app_device_off(p_endpoint text) returns boolean language sql security invoker set search_path = '' as $$ select travel.device_off(p_endpoint); $$;
create function public.app_test_notice() returns boolean language sql security invoker set search_path = '' as $$ select travel.test_notice(); $$;
create function public.app_check_now() returns jsonb language sql security invoker set search_path = '' as $$ select travel.check_now(); $$;
create or replace function public.app_load() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('allowed', travel.is_owner(), 'pushKey', travel.push_key(), 'docs',
    coalesce((select jsonb_agg(jsonb_build_object('collection', collection, 'id', id, 'data', data))
      from travel.docs where deleted_at is null and collection <> 'contacts'), '[]'::jsonb));
$$;

revoke execute on function travel.call_hook(text), travel.notify(text, text, text, text, interval), travel.doc_added(), travel.every_minute(),
  travel.local_time(text), travel.trip_now(text, timestamptz), travel.site_days(text), travel.reminders(timestamptz),
  travel.device_on(text, jsonb), travel.device_off(text), travel.test_notice(), travel.check_now(), travel.push_key(),
  public.app_device_on(text, jsonb), public.app_device_off(text), public.app_test_notice(), public.app_check_now() from public, anon, authenticated;
grant execute on function travel.device_on(text, jsonb), travel.device_off(text), travel.test_notice(), travel.check_now(), travel.push_key(),
  public.app_device_on(text, jsonb), public.app_device_off(text), public.app_test_notice(), public.app_check_now() to authenticated;

select cron.schedule('travel-every-minute', '* * * * *', 'select travel.every_minute()');
