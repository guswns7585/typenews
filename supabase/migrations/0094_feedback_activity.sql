begin;

alter table public.feedback_submissions
  add column if not exists public_updated_at timestamptz;

create index if not exists feedback_submissions_public_update_idx
on public.feedback_submissions (profile_id, public_updated_at desc)
where public_updated_at is not null;

create or replace function public.touch_feedback_public_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.public_updated_at := clock_timestamp();
  return new;
end;
$$;

revoke all on function public.touch_feedback_public_update() from public, anon, authenticated;

drop trigger if exists feedback_touch_public_update on public.feedback_submissions;
create trigger feedback_touch_public_update
before update of status, public_reply on public.feedback_submissions
for each row
when (old.status is distinct from new.status or old.public_reply is distinct from new.public_reply)
execute function public.touch_feedback_public_update();

create or replace function public.get_my_feedback_activity(p_include_items boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with viewer as (
    select public.current_profile_id() as profile_id
    where auth.uid() is not null
  )
  select jsonb_build_object(
    'has_feedback', exists (
      select 1 from public.feedback_submissions f where f.profile_id = v.profile_id
    ),
    'latest_update_at', (
      select f.public_updated_at
      from public.feedback_submissions f
      where f.profile_id = v.profile_id and f.public_updated_at is not null
      order by f.public_updated_at desc
      limit 1
    ),
    'items', case when p_include_items then coalesce((
      select jsonb_agg(to_jsonb(item) order by coalesce(item.public_updated_at, item.created_at) desc, item.feedback_id desc)
      from (
        select f.id as feedback_id, f.category, f.title, f.body, f.status,
          f.public_reply, f.created_at, f.public_updated_at
        from public.feedback_submissions f
        where f.profile_id = v.profile_id
        order by coalesce(f.public_updated_at, f.created_at) desc, f.id desc
        limit 100
      ) item
    ), '[]'::jsonb) end
  )
  from viewer v;
$$;

revoke all on function public.get_my_feedback_activity(boolean) from public, anon;
grant execute on function public.get_my_feedback_activity(boolean) to authenticated;
notify pgrst, 'reload schema';

commit;
