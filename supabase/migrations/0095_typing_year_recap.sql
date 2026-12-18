begin;

create or replace function public.get_my_typing_year_recap()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with bounds as (
    select public.current_profile_id() as me,
      least((now() at time zone 'Asia/Seoul')::date, date '2026-12-31') as until,
      (now() at time zone 'Asia/Seoul')::date as today
    where auth.uid() is not null
  ), year_source as (
    select m.profile_id, m.month_id, m.active_days, m.typed_chars, m.completions
    from public.user_monthly_typing_analytics m cross join bounds b
    where b.me is not null and m.month_id between 202601 and 202612
    union all
    select d.profile_id, extract(year from d.day)::int * 100 + extract(month from d.day)::int,
      1, d.typed_chars, d.completions
    from public.user_daily_typing_analytics d cross join bounds b
    where b.me is not null and d.day between date '2026-01-01' and b.until
      and (d.starts > 0 or d.completions > 0)
    union all
    select r.profile_id, extract(year from r.day)::int * 100 + extract(month from r.day)::int,
      1, sum(r.typed_chars), sum(r.completions)
    from public.typing_analytics_buckets r cross join bounds b
    where b.me is not null and r.day between date '2026-01-01' and b.until
    group by r.profile_id, r.day
    having sum(r.starts) > 0 or sum(r.completions) > 0
  ), month_totals as (
    select profile_id, month_id, sum(active_days) as days, sum(typed_chars) as chars, sum(completions) as done
    from year_source group by profile_id, month_id
  ), account_totals as (
    select profile_id, sum(days) as days, sum(chars) as chars, sum(done) as done
    from month_totals group by profile_id
  ), my_months as (
    select m.* from month_totals m join bounds b on b.me = m.profile_id
  ), comparison as (
    select count(*) filter (where a.done >= 20) as peers,
      count(*) filter (where a.done >= 20 and a.days < mine.days) as fewer_days,
      count(*) filter (where a.done >= 20 and a.chars < mine.chars) as fewer_chars,
      count(*) filter (where a.done >= 20 and a.chars * mine.days < mine.chars * a.days) as lower_daily_volume,
      mine.done as my_done
    from bounds b join account_totals mine on mine.profile_id = b.me
    cross join account_totals a
    group by mine.done
  ), personal_modes as (
    select m.month_id, split_part(e.key, ':', 1) as lang, split_part(e.key, ':', 2) as mode,
      (e.value ->> 1)::bigint as done, (e.value ->> 5)::bigint as cpm_sum,
      (e.value ->> 6)::bigint as accuracy_sum
    from public.user_monthly_typing_analytics m join bounds b on b.me = m.profile_id
    cross join lateral jsonb_each(m.mode_breakdown) e
    where m.month_id between 202601 and 202612
    union all
    select extract(year from d.day)::int * 100 + extract(month from d.day)::int,
      split_part(e.key, ':', 1), split_part(e.key, ':', 2), (e.value ->> 1)::bigint,
      (e.value ->> 5)::bigint, (e.value ->> 6)::bigint
    from public.user_daily_typing_analytics d join bounds b on b.me = d.profile_id
    cross join lateral jsonb_each(d.mode_breakdown) e
    where d.day between date '2026-01-01' and b.until
    union all
    select extract(year from r.day)::int * 100 + extract(month from r.day)::int,
      r.language, r.mode, r.completions, r.cpm_sum, r.accuracy_sum
    from public.typing_analytics_buckets r join bounds b on b.me = r.profile_id
    where r.day between date '2026-01-01' and b.until
  ), modes as (
    select month_id, lang, mode, sum(done) as done, sum(cpm_sum) as cpm_sum, sum(accuracy_sum) as accuracy_sum
    from personal_modes group by month_id, lang, mode having sum(done) > 0
  ), daily as (
    select d.day, d.starts, d.completions, d.typed_chars
    from public.user_daily_typing_analytics d join bounds b on b.me = d.profile_id
    where d.day between greatest(date '2026-01-01', b.today - 89) and b.until
    union all
    select r.day, r.starts, r.completions, r.typed_chars
    from public.typing_analytics_buckets r join bounds b on b.me = r.profile_id
    where r.day between greatest(date '2026-01-01', b.today - 89) and b.until
  ), days as (
    select day, sum(starts) as started, sum(completions) as done, sum(typed_chars) as chars
    from daily group by day having sum(starts) > 0 or sum(completions) > 0
  ), hours_source as (
    select e.key::int as hour, e.value::bigint as starts
    from public.user_daily_typing_analytics d join bounds b on b.me = d.profile_id
    cross join lateral jsonb_each_text(d.hour_counts) e
    where d.day between greatest(date '2026-01-01', b.today - 89) and b.until
    union all
    select r.activity_hour, r.starts
    from public.typing_analytics_buckets r join bounds b on b.me = r.profile_id
    where r.day between greatest(date '2026-01-01', b.today - 89) and b.until
  ), hours as (
    select hour, sum(starts) as started from hours_source group by hour having sum(starts) > 0
  ), keys as (
    select e.key, sum(e.value::bigint) as hits
    from public.user_daily_key_usage k join bounds b on b.me = k.profile_id
    cross join lateral jsonb_each_text(k.key_counts) e
    where k.day between greatest(date '2026-01-01', b.today - 89) and b.until
    group by e.key having sum(e.value::bigint) > 0
  )
  select jsonb_build_object(
    'asOf', b.until,
    'recentFrom', greatest(date '2026-01-01', b.today - 89),
    'collectionFrom', (select min(month_id) from month_totals),
    'months', coalesce((select jsonb_agg(jsonb_build_array(month_id, days, chars, done) order by month_id) from my_months), '[]'),
    'modes', coalesce((select jsonb_agg(jsonb_build_array(month_id, lang, mode, done, cpm_sum, accuracy_sum) order by month_id, lang, mode) from modes), '[]'),
    'days', coalesce((select jsonb_agg(jsonb_build_array(day, started, done, chars) order by day) from days), '[]'),
    'hours', coalesce((select jsonb_agg(jsonb_build_array(hour, started) order by hour) from hours), '[]'),
    'keys', coalesce((select jsonb_agg(jsonb_build_array(key, hits) order by hits desc, key) from keys), '[]'),
    'peers', (select jsonb_build_array(peers, fewer_days, fewer_chars, lower_daily_volume) from comparison where my_done >= 20 and peers >= 20)
  )
  from bounds b where b.me is not null;
$$;

revoke all on function public.get_my_typing_year_recap() from public, anon;
grant execute on function public.get_my_typing_year_recap() to authenticated;
notify pgrst, 'reload schema';
commit;
