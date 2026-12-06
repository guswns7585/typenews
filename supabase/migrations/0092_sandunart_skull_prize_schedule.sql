-- Switch the Sandun Art and Funkeys prizes starting in December.
-- Keep the original prizes eligible for November draws and redraws.
begin;

alter table public.event_prizes
  add column available_from_month text check (available_from_month ~ '^[0-9]{4}(0[1-9]|1[0-2])$'),
  add column available_through_month text check (available_through_month ~ '^[0-9]{4}(0[1-9]|1[0-2])$'),
  add constraint event_prizes_availability_order check (available_from_month <= available_through_month);

select pg_advisory_xact_lock(hashtextextended('typenews:prize-draw:202612', 0));

do $$
declare
  v_old_id bigint;
  v_new_id bigint;
  v_keypiece_id bigint;
  v_skull_id bigint;
begin
  if exists (select 1 from public.prize_winners where month_id >= '202612') then
    raise exception 'Review existing December or later draw records before changing the prize';
  end if;

  update public.event_prizes
  set available_through_month = '202611'
  where sponsor = '샌던아트' and name = '포피즈' and enabled
  returning id into strict v_old_id;

  insert into public.event_prizes (
    name, full_name, sponsor, image_url, link_url, sort_order, enabled, available_from_month
  )
  select '맥스매드 스컬', '맥스매드 스컬', sponsor, '/maxmade-skull.png', link_url, sort_order, true, '202612'
  from public.event_prizes where id = v_old_id
  returning id into v_new_id;
  v_skull_id := v_new_id;

  update public.monthly_prize_plan
  set prize_id = v_new_id
  where prize_id = v_old_id and month_id >= '202612';

  update public.event_prizes
  set available_through_month = '202611'
  where sponsor = '펀키스' and name = 'ATK R1 SE+ 블랙 마우스' and enabled
  returning id into strict v_old_id;

  insert into public.event_prizes (
    name, full_name, sponsor, image_url, link_url, sort_order, enabled, available_from_month
  )
  select '80Retros OGAME VOL.2 아티산 키캡 (4개입)',
    '80Retros OGAME VOL.2 세계 최초 PEI 게임 버튼 아티산 기계식 키보드 포인트 키캡 (4개입)',
    sponsor, '/80retros-ogame-vol2.webp', link_url, sort_order, true, '202612'
  from public.event_prizes where id = v_old_id
  returning id into v_new_id;

  update public.monthly_prize_plan
  set prize_id = v_new_id
  where prize_id = v_old_id and month_id >= '202612';

  select id into strict v_keypiece_id
  from public.event_prizes
  where sponsor = '키피스룸' and name = '햄찌 키캡 (랜덤)' and enabled;

  insert into public.monthly_prize_plan (month_id, prize_id, winner_count)
  values ('202612', v_skull_id, 1), ('202612', v_keypiece_id, 1), ('202612', v_new_id, 1)
  on conflict (month_id, prize_id) do nothing;
end;
$$;

-- Keep older clients from displaying the scheduled prize early.
drop policy if exists "event_prizes_read_enabled" on public.event_prizes;
create policy "event_prizes_read_enabled" on public.event_prizes
for select to anon, authenticated
using (
  enabled
  and (available_from_month is null or available_from_month <= to_char(now() at time zone 'Asia/Seoul', 'YYYYMM'))
  and (available_through_month is null or available_through_month >= to_char(now() at time zone 'Asia/Seoul', 'YYYYMM'))
);

-- An explicit month filter also applies when the caller is an admin.
create function public.get_current_event_prizes()
returns table (name text, full_name text, image_url text, link_url text)
language sql
stable
set search_path = public
as $$
  select p.name, p.full_name, p.image_url, p.link_url
  from public.event_prizes p
  cross join (select to_char(now() at time zone 'Asia/Seoul', 'YYYYMM') as month_id) current_month
  where p.enabled
    and (p.available_from_month is null or p.available_from_month <= current_month.month_id)
    and (p.available_through_month is null or p.available_through_month >= current_month.month_id)
  order by p.sort_order, p.id
$$;

revoke all on function public.get_current_event_prizes() from public;
grant execute on function public.get_current_event_prizes() to anon, authenticated;

-- Same draw and ticket rules as 0066, with availability evaluated for the
-- selected draw month, including when drawing November winners in December.
create or replace function public.get_monthly_prize_plan(p_month_id text)
returns table (
  prize_id bigint,
  prize_name text,
  prize_sponsor text,
  winner_count integer,
  drawn_count integer,
  remaining_count integer
)
language sql
stable
security definer
set search_path = public
as $$
  with plan_exists as (
    select exists (
      select 1 from public.monthly_prize_plan mp
      where mp.month_id = p_month_id
    ) as configured
  )
  select p.id, p.name, p.sponsor,
    coalesce(mp.winner_count, 1), won.drawn,
    greatest(coalesce(mp.winner_count, 1) - won.drawn, 0)
  from public.event_prizes p
  cross join plan_exists pe
  left join public.monthly_prize_plan mp
    on mp.prize_id = p.id and mp.month_id = p_month_id
  cross join lateral (
    select count(*)::integer as drawn
    from public.prize_winners w
    where w.month_id = p_month_id and w.prize_id = p.id
      and w.status in ('pending', 'confirmed')
  ) won
  where public.is_admin() and p.enabled
    and (p.available_from_month is null or p.available_from_month <= p_month_id)
    and (p.available_through_month is null or p.available_through_month >= p_month_id)
    and (not pe.configured or mp.prize_id is not null)
  order by p.sort_order, p.id
$$;

-- 0031 renamed the audited implementation to run_monthly_draw_unchecked.
-- Keep its public gate, ticket weights and snapshot format unchanged.
create or replace function public.run_monthly_draw_unchecked(
  p_month_id text,
  p_note text default null
)
returns table (
  winner_id bigint,
  profile_id uuid,
  prize_name text,
  rank_at_draw integer,
  tickets_at_draw integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_round integer;
  v_draw_id bigint;
  v_candidates integer;
  v_total integer;
  v_available_total integer;
  v_has_plan boolean;
  v_prize record;
  v_pick record;
  v_winner_id bigint;
  v_pick_order integer := 0;
  v_deadline timestamptz;
begin
  if p_month_id !~ '^[0-9]{6}$' then
    raise exception '잘못된 month_id입니다';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('typenews:prize-draw:' || p_month_id, 0)
  );

  select exists (
    select 1 from public.monthly_prize_plan mp where mp.month_id = p_month_id
  ) into v_has_plan;

  v_deadline := (
    date_trunc('day', now() at time zone 'Asia/Seoul')
    + interval '2 days' + interval '23 hours 50 minutes'
  ) at time zone 'Asia/Seoul';

  if not exists (
    select 1
    from public.event_prizes p
    left join public.monthly_prize_plan mp
      on mp.prize_id = p.id and mp.month_id = p_month_id
    where p.enabled
      and (p.available_from_month is null or p.available_from_month <= p_month_id)
      and (p.available_through_month is null or p.available_through_month >= p_month_id)
      and (not v_has_plan or mp.prize_id is not null)
      and coalesce(mp.winner_count, 1) > (
        select count(*) from public.prize_winners w
        where w.month_id = p_month_id and w.prize_id = p.id
          and w.status in ('pending', 'confirmed')
      )
  ) then
    return;
  end if;

  select coalesce(max(d.round), 0) + 1 into v_round
  from public.prize_draws d where d.month_id = p_month_id;

  insert into public.prize_draws (
    month_id, candidate_count, total_tickets, round, note
  ) values (p_month_id, 0, 0, v_round, p_note)
  returning id into v_draw_id;

  with ranked as (
    select ms.profile_id,
      coalesce(nullif(ms.nickname, ''), nullif(p.display_name, ''), '익명') as display_name,
      ms.score,
      row_number() over (
        order by ms.score desc, ms.updated_at desc, p.created_at asc, ms.profile_id
      )::integer as rank
    from public.monthly_stats ms
    join public.profiles p on p.id = ms.profile_id
    where ms.month_id = p_month_id and ms.score > 0
  ), pooled as (
    select r.*,
      case when r.rank = 1 then 8
           when r.rank = 2 then 5
           when r.rank = 3 then 3
           when r.rank between 4 and 10 then 2
           when r.rank between 11 and 50 then 1
           else 0 end as tickets,
      exists (
        select 1 from public.prize_winners w
        where w.month_id = p_month_id and w.profile_id = r.profile_id
      ) as already_won
    from ranked r where r.rank <= 50
  )
  insert into public.prize_draw_pool_entries (
    draw_id, rank_at_draw, profile_id, display_name_at_draw,
    score_at_draw, tickets_at_draw, eligible_at_draw, exclusion_reason
  )
  select v_draw_id, p.rank, p.profile_id, p.display_name, p.score, p.tickets,
    not p.already_won, case when p.already_won then 'already_won' end
  from pooled p;

  select count(*) filter (where e.eligible_at_draw)::integer,
    coalesce(sum(e.tickets_at_draw) filter (where e.eligible_at_draw), 0)::integer
  into v_candidates, v_total
  from public.prize_draw_pool_entries e where e.draw_id = v_draw_id;

  if v_candidates = 0 then
    raise exception '추첨할 후보가 없습니다 (month_id=%)', p_month_id;
  end if;

  update public.prize_draws
  set candidate_count = v_candidates, total_tickets = v_total
  where id = v_draw_id;

  for v_prize in
    select p.id, p.name, p.sponsor
    from public.event_prizes p
    left join public.monthly_prize_plan mp
      on mp.prize_id = p.id and mp.month_id = p_month_id
    cross join lateral generate_series(
      1,
      greatest(coalesce(mp.winner_count, 1) - (
        select count(*)::integer from public.prize_winners w
        where w.month_id = p_month_id and w.prize_id = p.id
          and w.status in ('pending', 'confirmed')
      ), 0)
    ) as slot_number
    where p.enabled
      and (p.available_from_month is null or p.available_from_month <= p_month_id)
      and (p.available_through_month is null or p.available_through_month >= p_month_id)
      and (not v_has_plan or mp.prize_id is not null)
    order by p.sort_order, p.id, slot_number
  loop
    select coalesce(sum(e.tickets_at_draw), 0)::integer
    into v_available_total
    from public.prize_draw_pool_entries e
    where e.draw_id = v_draw_id and e.eligible_at_draw
      and e.selected_order is null;

    v_pick := null;
    select e.profile_id, e.score_at_draw as score,
      e.rank_at_draw as rank, e.tickets_at_draw as tickets
    into v_pick
    from public.prize_draw_pool_entries e
    where e.draw_id = v_draw_id and e.eligible_at_draw
      and e.selected_order is null and e.profile_id is not null
    order by -ln(1 - random()) / e.tickets_at_draw
    limit 1;

    exit when v_pick is null;
    v_pick_order := v_pick_order + 1;

    insert into public.prize_winners (
      draw_id, month_id, profile_id, prize_id, prize_name, prize_sponsor,
      score_at_draw, rank_at_draw, tickets_at_draw, total_tickets_at_draw, respond_by
    ) values (
      v_draw_id, p_month_id, v_pick.profile_id, v_prize.id, v_prize.name, v_prize.sponsor,
      v_pick.score, v_pick.rank, v_pick.tickets, v_available_total, v_deadline
    ) returning id into v_winner_id;

    update public.prize_draw_pool_entries e
    set selected_order = v_pick_order,
      tickets_available_at_pick = v_available_total,
      selected_prize_id = v_prize.id,
      selected_prize_name = v_prize.name,
      winner_id = v_winner_id
    where e.draw_id = v_draw_id and e.profile_id = v_pick.profile_id;

    winner_id := v_winner_id;
    profile_id := v_pick.profile_id;
    prize_name := v_prize.name;
    rank_at_draw := v_pick.rank;
    tickets_at_draw := v_pick.tickets;
    return next;
  end loop;
end;
$$;

notify pgrst, 'reload schema';
commit;
