-- A check started from the phone reads the email and confirms bookings. It runs on its own and can't reach a trip's
-- chat, so answers, new options and booking requests wait for the hourly check instead of starting one.
drop trigger note_answered on travel.docs;
drop trigger relook_asked on travel.docs;
drop trigger booking_asked on travel.docs;
drop function travel.note_answered();
drop function travel.relook_asked();
create or replace function travel.booking_asked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Only when something was just marked as booked, not when that is taken back.
  if auth.uid() is not null and jsonb_typeof(new.data->'booked') = 'object' and exists (
    select 1 from jsonb_each(new.data->'booked') e where jsonb_typeof(e.value) = 'object' and not e.value ? 'note') then
    perform travel.call_hook('answer');
  end if;
  return null;
end $$;
