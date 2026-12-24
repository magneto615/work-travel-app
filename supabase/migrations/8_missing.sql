-- A note marked missing:true says a booking looks missing or changed. It has its own notification switch.
create or replace function travel.doc_added() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_start text; v_trip text := new.data->>'tripId'; v_day text;
begin
  select data->>'start' into v_start from travel.docs where collection = 'trips' and id = v_trip and deleted_at is null;
  if v_start !~ '^\d{4}-\d\d-\d\d$' or v_start is null then return null; end if;
  v_day := to_char(v_start::date, 'FMMon FMDD');
  if new.collection = 'notes' then
    if new.data->>'missing' = 'true' then
      perform travel.notify('missing:' || v_trip, 'Something may be missing', 'Look at your ' || v_day || ' trip in the app.', 't-' || v_trip, interval '1 minute');
    elsif new.data->>'kind' = 'question' then
      perform travel.notify('question:' || v_trip, 'Claude has a question', 'It''s about your ' || v_day || ' trip. Answer it in the app.', 't-' || v_trip, interval '1 minute');
    end if;
  elsif v_start < to_char(now(), 'YYYY-MM-DD') then return null;
  elsif new.collection = 'options' then
    perform travel.notify('options:' || v_trip, 'Travel options are ready', 'Choices for your ' || v_day || ' trip are in the app.', 't-' || v_trip || '-bookings', interval '3 minutes');
  elsif auth.uid() is null then -- not when the booking was typed in on the phone
    perform travel.notify('booked:' || v_trip, 'Booking added', 'A booking for your ' || v_day || ' trip is in the app.', 't-' || v_trip || '-bookings', interval '3 minutes');
  end if;
  return null;
end $$;
