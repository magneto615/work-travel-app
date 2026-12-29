-- Trip photos: private files, only for the signed-in owner. One docs row (collection photos) for each photo.
alter table travel.docs drop constraint docs_collection_check;
alter table travel.docs add constraint docs_collection_check check (collection in ('trips','options','bookings','days','expenses','reports','settings','contacts','notes','photos'));
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('trip-photos', 'trip-photos', false, 15728640, array['image/jpeg']);
create policy trip_photos_read on storage.objects for select to authenticated using (bucket_id = 'trip-photos' and (select travel.is_owner()));
create policy trip_photos_add on storage.objects for insert to authenticated with check (bucket_id = 'trip-photos' and (select travel.is_owner()));
create policy trip_photos_delete on storage.objects for delete to authenticated using (bucket_id = 'trip-photos' and (select travel.is_owner()));
