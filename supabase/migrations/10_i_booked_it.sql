-- "I booked it" saves trips.booked. A tap starts Claude's check when that is connected; otherwise the hourly check finds it.
create trigger booked_said after update on travel.docs for each row
  when (new.collection = 'trips' and new.data->'booked' is distinct from old.data->'booked') execute function travel.booking_asked();
