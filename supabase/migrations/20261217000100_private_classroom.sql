alter table public.service_offerings add column classroom jsonb not null default '{}';
alter table public.conversation_messages add column attachments jsonb not null default '[]';

grant update (classroom,description,version,updated_at) on public.service_offerings to authenticated;

-- Only confirmed registrations and their linked households have classroom access.
drop policy offerings_enrolled_select on public.service_offerings;
drop policy offerings_participant_access on public.service_offerings;
create policy classroom_enrollment on public.service_offerings for select to authenticated using (
  exists (select 1 from public.lesson_participants p
    join public.lessons l on l.id=p.lesson_id
    where l.offering_id=service_offerings.id and p.status in ('confirmed','attended','no_show')
    and p.student_id is not null and public.can_view_student_schedule(p.student_id))
);
drop policy conversations_read_access on public.conversations;
create policy conversations_read_access on public.conversations for select to authenticated using (
  public.is_studio_coach(studio_id)
  or (kind='direct' and public.can_access_student(student_id))
  or (kind='class' and exists(select 1 from public.service_offerings o where o.id=conversations.offering_id))
);
-- A class is a coach broadcast with private replies, including historical messages.
drop policy conversation_messages_read_access on public.conversation_messages;
create policy conversation_messages_read_access on public.conversation_messages for select to authenticated using (
  exists (select 1 from public.conversations c where c.id=conversation_messages.conversation_id
    and (c.kind='direct' or public.is_studio_coach(c.studio_id)
      or author_role='coach' or author_user_id=auth.uid()))
);
drop policy offering_messages_access on public.offering_messages;
create policy legacy_class_coach on public.offering_messages for select to authenticated using (public.is_studio_coach(studio_id));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('studio-shares','studio-shares',false,52428800,array['application/pdf','image/jpeg','image/png','image/webp','video/mp4','audio/mpeg','audio/mp4','text/plain','application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
create policy studio_share_upload on storage.objects for insert to authenticated with check (
  bucket_id='studio-shares' and case when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f-]{36}$' then public.is_studio_coach(split_part(name,'/',1)::uuid) else false end
);
-- The referenced parent row must itself be visible through RLS.
create policy studio_share_download on storage.objects for select to authenticated using (
  bucket_id='studio-shares' and (
    exists (select 1 from public.service_offerings o
      where o.studio_id::text=split_part(objects.name,'/',1)
      and o.classroom->'files' @> jsonb_build_array(jsonb_build_object('path',objects.name)))
    or exists (select 1 from public.conversation_messages m
      where m.deleted_at is null and m.studio_id::text=split_part(objects.name,'/',1)
      and m.attachments @> jsonb_build_array(jsonb_build_object('path',objects.name)))
  )
);
