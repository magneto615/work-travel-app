-- Claude's questions, suggestions and notes on a trip, answered in the app.
alter table travel.docs drop constraint docs_collection_check;
alter table travel.docs add constraint docs_collection_check
  check (collection in ('trips','options','bookings','days','expenses','reports','settings','contacts','notes'));

create or replace function travel.doc_added() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_start text; v_trip text := new.data->>'tripId'; v_day text;
begin
  select data->>'start' into v_start from travel.docs where collection = 'trips' and id = v_trip and deleted_at is null;
  if v_start !~ '^\d{4}-\d\d-\d\d$' or v_start is null then return null; end if;
  v_day := to_char(v_start::date, 'FMMon FMDD');
  if new.collection = 'notes' then
    if new.data->>'kind' = 'question' then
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
drop trigger doc_added on travel.docs;
create trigger doc_added after insert on travel.docs for each row when (new.collection in ('options', 'bookings', 'notes')) execute function travel.doc_added();

-- An answer typed or tapped in the app starts Claude's check when that is connected; otherwise the hourly check finds it.
create function travel.note_answered() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then perform travel.call_hook('answer'); end if;
  return null;
end $$;
revoke execute on function travel.note_answered() from public, anon, authenticated;
create trigger note_answered after update on travel.docs for each row
  when (new.collection = 'notes' and coalesce(new.data->>'answer', '') <> '' and new.data->>'answer' is distinct from old.data->>'answer') execute function travel.note_answered();
