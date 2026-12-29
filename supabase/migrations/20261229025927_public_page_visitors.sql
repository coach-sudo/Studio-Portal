-- Keep daily browser counts out of the Data API. Only the ingestion service
-- can write rows and coaches receive aggregates for their own studio.
create schema visitor_internal;
revoke all on schema visitor_internal from public, anon, authenticated;
grant usage on schema visitor_internal to service_role, authenticated;

create table visitor_internal.daily_views (
  studio_id uuid not null references public.studios(id) on delete cascade,
  day date not null,
  path text not null,
  visitor bytea not null,
  views integer not null default 1,
  primary key (studio_id, day, path, visitor)
);
alter table visitor_internal.daily_views enable row level security;
revoke all on visitor_internal.daily_views from public, anon, authenticated;
grant select, insert, update, delete on visitor_internal.daily_views to service_role;

create function public.record_public_view(
  p_path text, p_visitor uuid, p_site_slug text, p_site_id uuid default null
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  site uuid;
  today date;
  page_key text := split_part(p_path, '/', 3);
begin
  -- Resolve ownership from the published resource, never from a browser-supplied studio.
  if p_path ~ '^/actors/[^/]+$' then
    select s.studio_id into site from public.actor_profiles a
      join public.students s on s.id = a.student_id
      where a.slug = page_key and a.status = 'published' and a.published_revision_id is not null;
  elsif p_path ~ '^/(package|gift)/[0-9a-f-]{36}$' then
    select studio_id into site from public.package_definitions
      where id = page_key::uuid and active and visibility = 'public' and direct_purchase;
  elsif p_path in ('/login', '/classes', '/book', '/terms') or p_path ~ '^/book/[^/]+$' then
    select id into site from public.studios
      where id = p_site_id or (p_site_id is null and slug = p_site_slug);
    if page_key <> '' and not exists (
      select 1 from public.booking_services where studio_id = site and slug = page_key
        and published and category <> 'course'
    ) then return; end if;
  end if;
  if site is null then return; end if;

  select (now() at time zone timezone)::date into today from public.studios where id = site;
  insert into visitor_internal.daily_views as v (studio_id, day, path, visitor)
    values (site, today, p_path, sha256(convert_to(site::text || p_visitor::text, 'UTF8')))
    on conflict (studio_id, day, path, visitor) do update set views = v.views + 1;
  delete from visitor_internal.daily_views where studio_id = site and day < today - 89;
end $$;
revoke all on function public.record_public_view(text,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.record_public_view(text,uuid,text,uuid) to service_role;

create function visitor_internal.summary(p_studio uuid, p_days integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  today date;
begin
  if auth.uid() is null or public.is_studio_coach(p_studio) is not true then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_days is null or p_days not in (7,30,90) then raise exception 'VALIDATION_FAILED'; end if;
  select (now() at time zone timezone)::date into today from public.studios where id = p_studio;

  -- Deduplicate independently across dates and pages, including the grand total.
  return (
    with counts as (
      select day, path, count(distinct visitor) as visitors, coalesce(sum(views),0) as views
      from visitor_internal.daily_views
      where studio_id = p_studio and day between today - (p_days - 1) and today
      group by grouping sets ((), (day), (path))
    )
    select jsonb_build_object(
      'today', today,
      'visitors', max(visitors) filter (where day is null and path is null),
      'views', max(views) filter (where day is null and path is null),
      'daily', coalesce(jsonb_agg(jsonb_build_object('day',day,'visitors',visitors,'views',views)
        order by day) filter (where day is not null), '[]'::jsonb),
      'pages', coalesce(jsonb_agg(jsonb_build_object('path',path,'visitors',visitors,'views',views)
        order by visitors desc, views desc, path) filter (where path is not null), '[]'::jsonb)
    ) from counts
  );
end $$;
revoke all on function visitor_internal.summary(uuid,integer) from public,anon;
grant execute on function visitor_internal.summary(uuid,integer) to authenticated;

create function public.studio_visitor_summary(p_studio uuid, p_days integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select visitor_internal.summary(p_studio, p_days)
$$;
revoke all on function public.studio_visitor_summary(uuid,integer) from public,anon;
grant execute on function public.studio_visitor_summary(uuid,integer) to authenticated;
