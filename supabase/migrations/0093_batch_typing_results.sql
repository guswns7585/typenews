begin;

create or replace function public.record_typing_results(p_results jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_result jsonb;
  v_month text := to_char(now() at time zone 'Asia/Seoul', 'YYYYMM');
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if jsonb_typeof(p_results) is distinct from 'array' then
    raise exception 'Invalid typing result batch';
  end if;
  if jsonb_array_length(p_results) not between 1 and 8 then
    raise exception 'Invalid typing result batch size';
  end if;

  for v_result in select value from jsonb_array_elements(p_results)
  loop
    if (v_result ->> 'p_month_id') is distinct from v_month then
      continue;
    end if;
    if v_result ->> 'p_submission_key' is null then
      raise exception 'Submission key is required';
    end if;
    perform public.record_typing_result(
      v_month,
      v_result ->> 'p_mode',
      (v_result ->> 'p_accuracy')::integer,
      (v_result ->> 'p_cpm')::integer,
      (v_result ->> 'p_score')::integer,
      (v_result ->> 'p_elapsed_ms')::integer,
      (v_result ->> 'p_items')::integer,
      (v_result ->> 'p_sentence_id')::bigint,
      nullif(v_result -> 'p_options', 'null'::jsonb),
      (v_result ->> 'p_submission_key')::uuid
    );
  end loop;
end;
$$;

revoke all on function public.record_typing_results(jsonb) from public, anon;
grant execute on function public.record_typing_results(jsonb) to authenticated;
notify pgrst, 'reload schema';

commit;
