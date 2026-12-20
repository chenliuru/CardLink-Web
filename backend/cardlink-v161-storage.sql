-- CardLink PRD V1.6 阶段 C Storage 增量结构。
-- 创建私有 PG bucket，并限制登录用户只能访问自己 UID 目录下的对象。
-- 对象路径约定为 cardlink/<uid>/payment-proofs/<token>。
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('cardlink','cardlink',false,5242880,ARRAY['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

create policy cardlink_buckets_select on storage.buckets
  for select to anon, authenticated using (id='cardlink');

create policy cardlink_objects_select on storage.objects
  for select to authenticated
  using (bucket_id='cardlink' and (storage.foldername(name))[1]=current_setting('request.jwt.claim.sub',true));

create policy cardlink_objects_insert on storage.objects
  for insert to authenticated
  with check (bucket_id='cardlink' and (storage.foldername(name))[1]=current_setting('request.jwt.claim.sub',true));

create policy cardlink_objects_update on storage.objects
  for update to authenticated
  using (bucket_id='cardlink' and (storage.foldername(name))[1]=current_setting('request.jwt.claim.sub',true))
  with check (bucket_id='cardlink' and (storage.foldername(name))[1]=current_setting('request.jwt.claim.sub',true));

create policy cardlink_objects_delete on storage.objects
  for delete to authenticated
  using (bucket_id='cardlink' and (storage.foldername(name))[1]=current_setting('request.jwt.claim.sub',true));
