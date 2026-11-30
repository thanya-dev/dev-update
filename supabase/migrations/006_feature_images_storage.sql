-- Public storage bucket for feature screenshots shown in a project's Gallery tab.
-- Images are uploaded from the app (resized in the browser) and their public URLs are
-- appended to manday.gallery. Same access model as the tables: the app's key can read,
-- upload and delete (there is no login yet).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('feature-images', 'feature-images', true, 10485760, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do nothing;

create policy "feature images: read" on storage.objects
  for select to anon, authenticated using (bucket_id = 'feature-images');
create policy "feature images: upload" on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'feature-images');
create policy "feature images: delete" on storage.objects
  for delete to anon, authenticated using (bucket_id = 'feature-images');
