-- Work days from separately picked departing and returning flights.
create or replace function travel.site_days(p_id text, out d_from date, out d_to date)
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
    union all select case data->>'leg' when 'out' then jsonb_build_object('arrive', data->>'arrive') when 'back' then jsonb_build_object('leave', data->>'depart') else data end
      from travel.docs where collection = 'options' and deleted_at is null and data->>'tripId' = p_id and id in (t->'picks'->>'flight', t->'picks'->>'flightOut', t->'picks'->>'flightBack')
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
