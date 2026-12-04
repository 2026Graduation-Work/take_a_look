begin;

create role decision_review_writer nologin nobypassrls;
grant decision_review_writer to current_user;
create schema decision_review_private;
revoke all on schema decision_review_private from public, anon, authenticated, service_role;
grant usage on schema decision_review_private to decision_review_writer;
grant usage, create on schema public to decision_review_writer;
create function decision_review_private.request_uid()
returns uuid language sql stable security definer set search_path = '' as $$
  select auth.uid();
$$;

create table public.decision_records (
  user_id text not null references public.users (id) on delete cascade,
  id uuid not null,
  deleted boolean not null default false,
  recorded_at timestamptz,
  stock_code text check (stock_code ~ '^[0-9A-Z]{6}$'),
  stock_name text,
  schema_version integer,
  checklist_version integer,
  expectation text,
  contrary text,
  recheck jsonb,
  checklist jsonb,
  evidence jsonb,
  price_snapshot jsonb,
  legacy_note_updated_at timestamptz,
  request_hash bytea check (octet_length(request_hash) = 32),
  response_version integer,
  payload_bytes integer check (payload_bytes > 0),
  primary key (user_id, id),
  check (
    (deleted and num_nonnulls(recorded_at, stock_code, stock_name, schema_version,
      checklist_version, expectation, contrary, recheck, checklist, evidence, price_snapshot,
      legacy_note_updated_at, request_hash, response_version, payload_bytes) = 0)
    or
    (not deleted and num_nulls(recorded_at, stock_code, stock_name, schema_version,
      checklist_version, expectation, recheck, checklist, price_snapshot,
      request_hash, response_version, payload_bytes) = 0)
  )
);

create unique index decision_records_legacy_version
  on public.decision_records (user_id, stock_code, legacy_note_updated_at)
  where not deleted and legacy_note_updated_at is not null;
create index decision_records_owner_recent
  on public.decision_records (user_id, recorded_at desc, id desc) where not deleted;

create table public.decision_reviews (
  user_id text not null,
  decision_id uuid not null,
  id uuid not null,
  ordinal integer not null check (ordinal > 0),
  kind text not null check (kind in ('review', 'source_correction')),
  reviewed_at timestamptz not null,
  current_thought text,
  checklist jsonb,
  learning text,
  next_check text,
  recheck_update text check (recheck_update in ('keep', 'clear', 'set')),
  recheck jsonb,
  evidence jsonb,
  price_result jsonb not null,
  corrects_id uuid check (corrects_id <> id),
  corrected_at timestamptz,
  correction_reason text,
  amends_target_kind text check (amends_target_kind in ('record', 'entry')),
  amends_id uuid,
  amend_reason text,
  request_hash bytea not null check (octet_length(request_hash) = 32),
  response_version integer not null,
  payload_bytes integer not null check (payload_bytes > 0),
  primary key (user_id, decision_id, id),
  unique (user_id, decision_id, ordinal),
  unique (user_id, decision_id, corrects_id),
  foreign key (user_id, decision_id)
    references public.decision_records (user_id, id) on delete cascade,
  foreign key (user_id, decision_id, corrects_id)
    references public.decision_reviews (user_id, decision_id, id),
  check (
    (kind = 'review'
      and num_nulls(current_thought, checklist, next_check, recheck_update) = 0
      and (recheck is not null) = (recheck_update = 'set')
      and num_nonnulls(corrects_id, corrected_at, correction_reason) = 0
      and num_nonnulls(amends_target_kind, amends_id, amend_reason) in (0, 3)
      and (amends_target_kind is distinct from 'record' or amends_id = decision_id)
      and (amends_target_kind is distinct from 'entry' or amends_id <> id))
    or
    (kind = 'source_correction'
      and num_nulls(corrects_id, corrected_at, correction_reason) = 0
      and (price_result->>'status') is not distinct from 'available'
      and num_nonnulls(current_thought, checklist, learning, next_check, recheck_update,
        recheck, evidence, amends_target_kind, amends_id, amend_reason) = 0)
  )
);

alter table public.decision_records enable row level security;
alter table public.decision_reviews enable row level security;

revoke all on public.decision_records, public.decision_reviews
  from public, anon, authenticated, service_role;
grant select (user_id, id, deleted, recorded_at, stock_code, stock_name, schema_version,
  checklist_version, expectation, contrary, recheck, checklist, evidence, price_snapshot,
  legacy_note_updated_at) on public.decision_records to authenticated;
grant select (decision_id, id, ordinal, kind, reviewed_at, current_thought, checklist,
  learning, next_check, recheck_update, recheck, evidence, price_result, corrects_id,
  corrected_at, correction_reason, amends_target_kind, amends_id, amend_reason)
  on public.decision_reviews to authenticated;

create policy decision_records_reader on public.decision_records for select to authenticated
  using (not deleted and exists (
    select 1 from public.users u where u.id = decision_records.user_id and u.auth_user_id = auth.uid()
  ));
create policy decision_reviews_reader on public.decision_reviews for select to authenticated
  using (exists (
    select 1 from public.decision_records d
    where d.user_id = decision_reviews.user_id and d.id = decision_reviews.decision_id
      and not d.deleted
  ));

grant select, insert on public.decision_records to decision_review_writer;
grant update (deleted, recorded_at, stock_code, stock_name, schema_version, checklist_version,
  expectation, contrary, recheck, checklist, evidence, price_snapshot, legacy_note_updated_at,
  request_hash, response_version, payload_bytes) on public.decision_records to decision_review_writer;
grant select, insert, delete on public.decision_reviews to decision_review_writer;

create policy decision_records_writer on public.decision_records to decision_review_writer
  using (exists (
    select 1 from public.users u where u.id = decision_records.user_id and u.auth_user_id = decision_review_private.request_uid()
  ));
create policy decision_reviews_writer on public.decision_reviews to decision_review_writer
  using (exists (
    select 1 from public.decision_records d
    where d.user_id = decision_reviews.user_id and d.id = decision_reviews.decision_id
      and not d.deleted
  ));

grant select (id, auth_user_id), update (auth_user_id) on public.users to decision_review_writer;
create policy decision_writer_user_read on public.users for select to decision_review_writer
  using (auth_user_id = decision_review_private.request_uid());
create policy decision_writer_user_lock on public.users for update to decision_review_writer
  using (auth_user_id = decision_review_private.request_uid()) with check (auth_user_id = decision_review_private.request_uid());

grant select (user_id, stock_code, note, updated_at) on public.stock_notes to decision_review_writer;
create policy decision_writer_legacy_note_read on public.stock_notes for select to decision_review_writer
  using (exists (
    select 1 from public.users u where u.id = stock_notes.user_id and u.auth_user_id = decision_review_private.request_uid()
  ));
grant select (code, name) on public.stocks to decision_review_writer;
create policy decision_writer_stock_read on public.stocks for select to decision_review_writer using (true);

grant select (id, as_of, release_h20, status, published_at, pack_id)
  on public.chart_batches to decision_review_writer;
grant select (batch_id, stock_code, horizon, payload, payload_sha256)
  on public.chart_signal_snapshots to decision_review_writer;
grant select (id, horizon, profile) on public.chart_releases to decision_review_writer;
create policy decision_writer_batch_read on public.chart_batches for select to decision_review_writer
  using (status = 'published');
create policy decision_writer_snapshot_read on public.chart_signal_snapshots for select to decision_review_writer
  using (horizon = 20 and exists (
    select 1 from public.chart_batches b where b.id = chart_signal_snapshots.batch_id and b.status = 'published'
  ));
create policy decision_writer_release_read on public.chart_releases for select to decision_review_writer
  using (exists (
    select 1 from public.chart_batches b where b.release_h20 = chart_releases.id and b.status = 'published'
  ));

create function decision_review_private.decision_review_limits()
returns table (writes_enabled boolean, active_records integer, entries_per_record integer,
  row_bytes integer, account_bytes integer, account_entries integer, page_size integer,
  total_record_ids integer)
language sql stable set search_path = '' as $$
  select false, null::integer, null::integer, null::integer, null::integer,
    null::integer, null::integer, null::integer;
$$;

create function decision_review_private.lock_user(p_expected_auth_uid uuid)
returns text language sql volatile set search_path = '' as $$
  select u.id from public.users u
  where u.auth_user_id = decision_review_private.request_uid() and u.auth_user_id = p_expected_auth_uid
  for update;
$$;

create function decision_review_private.has_keys(p_value jsonb, p_keys text[])
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_value) = 'object' then p_value - p_keys = '{}'::jsonb else false end;
$$;

create function decision_review_private.normalize(p_value jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case jsonb_typeof(p_value)
    when 'object' then coalesce((
      select jsonb_object_agg(key, decision_review_private.normalize(value)) from jsonb_each(p_value)
    ), '{}'::jsonb)
    when 'array' then coalesce((
      select jsonb_agg(decision_review_private.normalize(value) order by position)
      from jsonb_array_elements(p_value) with ordinality as items(value, position)
    ), '[]'::jsonb)
    when 'string' then to_jsonb(regexp_replace(p_value #>> '{}', '^[[:space:]]+|[[:space:]]+$', '', 'g'))
    else p_value
  end;
$$;

create function decision_review_private.request_digest(p_request jsonb)
returns bytea language sql immutable set search_path = '' as $$
  select sha256(convert_to(p_request::text, 'UTF8'));
$$;

create function decision_review_private.valid_text(p_value jsonb, p_required boolean)
returns boolean language sql immutable set search_path = '' as $$
  select case
    when p_value is null or p_value = 'null'::jsonb then not p_required
    when jsonb_typeof(p_value) <> 'string' then false
    when p_required then (p_value #>> '{}') <> ''
    else true
  end;
$$;

create function decision_review_private.valid_date(p_value text)
returns boolean language plpgsql immutable set search_path = '' as $$
begin
  return coalesce(p_value ~ '^\d{4}-\d{2}-\d{2}$' and p_value::date is not null, false);
exception when invalid_datetime_format or datetime_field_overflow then
  return false;
end;
$$;

create function decision_review_private.legacy_timestamp(p_value text)
returns timestamptz language plpgsql immutable set search_path = '' as $$
begin
  if (p_value ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$') is not true then
    return null;
  end if;
  return p_value::timestamptz;
exception when invalid_datetime_format or datetime_field_overflow or sqlstate '22009' then
  return null;
end;
$$;

create function decision_review_private.input_uuid(p_value text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  return p_value::uuid;
exception when invalid_text_representation then
  return null;
end;
$$;

create function decision_review_private.finite_price_number(p_value numeric)
returns boolean language plpgsql immutable set search_path = '' as $$
begin
  return p_value::double precision not in ('Infinity'::float8, '-Infinity'::float8, 'NaN'::float8);
exception when numeric_value_out_of_range then
  return false;
end;
$$;

create function decision_review_private.valid_recheck(p_value jsonb, p_allow_none boolean)
returns boolean language sql immutable set search_path = '' as $$
  select case p_value->>'kind'
    when 'none' then p_allow_none and decision_review_private.has_keys(p_value, array['kind'])
    when 'date' then decision_review_private.has_keys(p_value, array['kind', 'due_on'])
      and decision_review_private.valid_date(p_value->>'due_on')
    when 'manual' then decision_review_private.has_keys(p_value, array['kind', 'text'])
      and decision_review_private.valid_text(p_value->'text', true)
    else false
  end;
$$;

create function decision_review_private.valid_evidence(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select p_value is null or p_value = 'null'::jsonb or (
    decision_review_private.has_keys(p_value, array['origin', 'title', 'url', 'note'])
    and p_value->>'origin' = 'user'
    and decision_review_private.valid_text(p_value->'title', true)
    and decision_review_private.valid_text(p_value->'url', false)
    and decision_review_private.valid_text(p_value->'note', false)
    and (p_value->>'url' is null or p_value->>'url' ~ '^https?://[^[:space:]]+$')
  ) is true;
$$;

create function decision_review_private.price_options_valid(p_input jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select (not p_input ? 'skip_price' or jsonb_typeof(p_input->'skip_price') = 'boolean')
    and decision_review_private.valid_text(p_input->'expected_batch_id', false)
    and (p_input->'skip_price' is distinct from 'true'::jsonb or p_input->>'expected_batch_id' is null);
$$;

create function decision_review_private.checklist_v1()
returns jsonb language sql immutable set search_path = '' as $$
  select '[
    {"id":"purpose","question":"돈을 쓸 시기와 투자 기간을 생각했나요?"},
    {"id":"source","question":"회사에서 낸 자료를 직접 확인했나요?"},
    {"id":"contrary","question":"기대와 다른 자료도 찾아봤나요?"},
    {"id":"risk","question":"가격이 내려갈 때 감당할 범위를 정했나요?"},
    {"id":"recheck","question":"언제, 무엇을 다시 볼지 정했나요?"}
  ]'::jsonb;
$$;

create function decision_review_private.checklist_with_answers(p_questions jsonb, p_answers jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  result jsonb;
begin
  p_answers := coalesce(p_answers, '[]'::jsonb);
  if jsonb_typeof(p_answers) <> 'array' then
    return null;
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_answers) a
    where not decision_review_private.has_keys(a, array['id', 'answer'])
      or (a->>'answer' in ('checked', 'not_checked', 'not_applicable', 'not_answered')) is not true
      or not exists (select 1 from jsonb_array_elements(p_questions) q where q->>'id' = a->>'id')
  ) or exists (
    select 1 from jsonb_array_elements(p_answers) a group by a->>'id' having count(*) > 1
  ) then
    return null;
  end if;
  select jsonb_agg(
    jsonb_build_object('id', q->>'id', 'question', q->>'question', 'answer', coalesce(a->>'answer', 'not_answered'))
    order by position
  ) into result
  from jsonb_array_elements(p_questions) with ordinality as question(q, position)
  left join jsonb_array_elements(p_answers) a on a->>'id' = q->>'id';
  return result;
end;
$$;

create function decision_review_private.price_snapshot(
  p_stock_code text, p_read_at timestamptz, p_start_date date default null, p_end_date date default null
)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  source_row record;
  history jsonb;
  bar jsonb;
  bar_date date;
  first_date date;
  last_date date;
  end_date date;
  start_close numeric;
  end_close numeric;
  start_volume numeric;
  end_volume numeric;
  provenance jsonb;
  missing_reason text;
  close_price numeric;
  volume numeric;
begin
  select b.id, b.as_of, b.release_h20, b.pack_id, b.published_at,
    r.horizon, r.profile, s.payload, s.payload_sha256 into source_row
  from (
    select id, as_of, release_h20, pack_id, published_at from public.chart_batches
    where status = 'published' and published_at <= p_read_at
    order by as_of desc, published_at desc, id desc limit 1
  ) b
  left join public.chart_releases r on r.id = b.release_h20
  left join public.chart_signal_snapshots s
    on s.batch_id = b.id and s.stock_code = p_stock_code and s.horizon = 20;

  if not found then
    return '{"status":"missing","reason":"no_rows"}'::jsonb;
  end if;
  provenance := jsonb_build_object('batch_id', source_row.id);
  if source_row.as_of > (p_read_at at time zone 'Asia/Seoul')::date then
    return provenance || '{"status":"error","reason":"invalid_response"}'::jsonb;
  end if;
  if source_row.payload is null then
    return provenance || '{"status":"missing","reason":"no_rows"}'::jsonb;
  end if;

  history := source_row.payload #> '{prices,history}';
  if source_row.horizon is distinct from 20 or source_row.profile is distinct from 'stable'
    or (source_row.payload->>'contract') is distinct from 'chart_signal_detail_v2'
    or (source_row.payload->>'stock_code') is distinct from p_stock_code
    or (source_row.payload->>'batch_id') is distinct from source_row.id
    or (source_row.payload->>'release_id') is distinct from source_row.release_h20
    or (source_row.payload->>'pack_id') is distinct from source_row.pack_id
    or nullif(source_row.pack_id, '') is null
    or (source_row.payload->>'profile') is distinct from source_row.profile
    or (source_row.payload->'horizon') is distinct from '20'::jsonb
    or (source_row.payload->>'data_asof') is distinct from to_char(source_row.as_of, 'YYYY-MM-DD')
    or (source_row.payload #>> '{prices,basis}') is distinct from 'adjusted_close'
    or not decision_review_private.valid_text(source_row.payload #> '{prices,source}', true)
    or jsonb_typeof(history) is distinct from 'array'
  then
    return provenance || '{"status":"error","reason":"invalid_response"}'::jsonb;
  end if;
  if jsonb_array_length(history) = 0 then
    return provenance || '{"status":"missing","reason":"no_rows"}'::jsonb;
  end if;
  if jsonb_array_length(history) > 60 then
    return provenance || '{"status":"error","reason":"invalid_response"}'::jsonb;
  end if;

  for bar in select value from jsonb_array_elements(history) loop
    if not decision_review_private.valid_date(bar->>'date')
      or jsonb_typeof(bar->'close') is distinct from 'number'
      or jsonb_typeof(bar->'volume') is distinct from 'number' then
      return provenance || '{"status":"error","reason":"invalid_response"}'::jsonb;
    end if;
    bar_date := (bar->>'date')::date;
    close_price := (bar->>'close')::numeric;
    volume := (bar->>'volume')::numeric;
    if bar_date > source_row.as_of or bar_date <= last_date
      or close_price <= 0 or volume < 0
      or not decision_review_private.finite_price_number(close_price)
      or not decision_review_private.finite_price_number(volume) then
      return provenance || '{"status":"error","reason":"invalid_response"}'::jsonb;
    end if;
    first_date := coalesce(first_date, bar_date);
    last_date := bar_date;
    if bar_date = p_start_date then
      start_close := close_price;
      start_volume := volume;
    end if;
    if p_end_date is null or bar_date = p_end_date then
      end_close := close_price;
      end_volume := volume;
    end if;
  end loop;

  end_date := coalesce(p_end_date, last_date);
  missing_reason := case
    when p_start_date = end_date then 'no_new_observation'
    when p_start_date > end_date then 'invalid_range'
    when p_start_date < first_date then 'outside_coverage'
    when end_close is null or (p_start_date is not null and start_close is null) then 'missing_observation'
    when start_volume = 0 or end_volume = 0 then 'no_trade_observation'
  end;
  if missing_reason is not null then
    return provenance || jsonb_build_object('status', 'missing', 'reason', missing_reason);
  end if;

  provenance := provenance || jsonb_build_object(
    'status', 'available', 'unit', 'KRW', 'source', 'chart_signal_snapshots',
    'provider', source_row.payload #>> '{prices,source}', 'basis', 'adjusted_close',
    'release_id', source_row.release_h20, 'pack_id', source_row.pack_id,
    'payload_sha256', source_row.payload_sha256, 'published_at', source_row.published_at, 'read_at', p_read_at
  );
  if p_start_date is null then
    return provenance || jsonb_build_object('trade_date', end_date, 'close', end_close);
  end if;
  return provenance || jsonb_build_object(
    'start_date', p_start_date, 'end_date', end_date, 'start_close', start_close, 'end_close', end_close,
    'change_percent', (end_close / start_close - 1) * 100, 'formula_version', 'price-change-v1',
    'benchmark', '{"status":"missing","reason":"benchmark_contract_pending"}'::jsonb,
    'correction_status', 'unknown'
  );
end;
$$;

create function decision_review_private.payload_bytes(p_row jsonb)
returns integer language sql immutable set search_path = '' as $$
  select octet_length(convert_to((p_row - array[
    'user_id', 'id', 'decision_id', 'deleted', 'ordinal', 'recorded_at', 'reviewed_at',
    'request_hash', 'response_version', 'payload_bytes'
  ])::text, 'UTF8'));
$$;

create function decision_review_private.account_usage(p_user_id text)
returns table (total_records bigint, active_records bigint, account_entries bigint, account_bytes bigint)
language sql stable set search_path = '' as $$
  select records.total_count, records.active_count, entries.total_count, records.total_bytes + entries.total_bytes
  from (
    select count(*) as total_count, count(*) filter (where not deleted) as active_count,
      coalesce(sum(payload_bytes), 0) as total_bytes
    from public.decision_records where user_id = p_user_id
  ) records
  cross join (
    select count(*) as total_count, coalesce(sum(payload_bytes), 0) as total_bytes
    from public.decision_reviews where user_id = p_user_id
  ) entries;
$$;

create function public.preview_decision_price(p_stock_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if decision_review_private.request_uid() is null then
    return '{"status":"unauthorized"}'::jsonb;
  end if;
  if (p_stock_code ~ '^[0-9A-Z]{6}$') is not true then
    return '{"status":"invalid_input"}'::jsonb;
  end if;
  return decision_review_private.price_snapshot(p_stock_code, statement_timestamp());
end;
$$;

create function public.create_decision_record(p_expected_auth_uid uuid, p_id uuid, p_input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id text;
  saved public.decision_records%rowtype;
  candidate public.decision_records%rowtype;
  limits record;
  usage record;
  legacy jsonb;
  expected_updated_at timestamptz;
  now_at timestamptz := statement_timestamp();
begin
  owner_id := decision_review_private.lock_user(p_expected_auth_uid);
  if owner_id is null then
    return '{"status":"unauthorized"}'::jsonb;
  end if;
  if p_id is null or jsonb_typeof(p_input) is distinct from 'object' then
    return '{"status":"invalid_input"}'::jsonb;
  end if;
  select * into saved from public.decision_records d
  where d.user_id = owner_id and d.id = p_id for update;
  if saved.deleted then
    return '{"status":"record_deleted"}'::jsonb;
  end if;
  p_input := decision_review_private.normalize(p_input);
  candidate.request_hash := decision_review_private.request_digest(jsonb_build_array('record', p_id, p_input));
  if saved.id is not null then
    if saved.request_hash <> candidate.request_hash then
      return '{"status":"command_conflict"}'::jsonb;
    end if;
    return jsonb_build_object('status', 'saved', 'id', saved.id, 'version', saved.response_version);
  end if;

  select * into limits from decision_review_private.decision_review_limits();
  if not limits.writes_enabled then
    return '{"status":"not_enabled"}'::jsonb;
  end if;
  if p_input->'schema_version' is distinct from '1'::jsonb
    or p_input->'checklist_version' is distinct from '1'::jsonb then
    return '{"status":"unsupported_version"}'::jsonb;
  end if;
  legacy := nullif(p_input->'legacy_source', 'null'::jsonb);
  candidate.stock_code := p_input->>'stock_code';
  candidate.recheck := coalesce(nullif(p_input->'recheck', 'null'::jsonb), '{"kind":"none"}'::jsonb);
  candidate.checklist := decision_review_private.checklist_with_answers(
    decision_review_private.checklist_v1(), p_input->'self_report'
  );
  if not decision_review_private.has_keys(p_input, array[
      'stock_code', 'schema_version', 'checklist_version', 'expectation', 'contrary', 'recheck',
      'self_report', 'evidence', 'expected_batch_id', 'skip_price', 'legacy_source'
    ])
    or not decision_review_private.valid_text(p_input->'stock_code', true)
    or candidate.stock_code !~ '^[0-9A-Z]{6}$'
    or (legacy is not null and p_input->>'expectation' is not null)
    or not decision_review_private.valid_text(p_input->'expectation', legacy is null)
    or not decision_review_private.valid_text(p_input->'contrary', false)
    or not decision_review_private.valid_recheck(candidate.recheck, true)
    or not decision_review_private.valid_evidence(p_input->'evidence')
    or not decision_review_private.price_options_valid(p_input)
    or candidate.checklist is null
  then
    return '{"status":"invalid_input"}'::jsonb;
  end if;

  select name into candidate.stock_name from public.stocks s where s.code = candidate.stock_code;
  if not found then
    return '{"status":"stock_not_found"}'::jsonb;
  end if;

  candidate.expectation := p_input->>'expectation';
  if legacy is not null then
    expected_updated_at := decision_review_private.legacy_timestamp(legacy->>'expected_updated_at');
    if not decision_review_private.has_keys(legacy, array['stock_code', 'expected_updated_at'])
      or (legacy->>'stock_code') is distinct from candidate.stock_code
      or expected_updated_at is null
    then
      return '{"status":"invalid_input"}'::jsonb;
    end if;
    select n.note, n.updated_at into candidate.expectation, candidate.legacy_note_updated_at
    from public.stock_notes n where n.user_id = owner_id and n.stock_code = candidate.stock_code;
    if not found then
      return '{"status":"legacy_source_missing"}'::jsonb;
    end if;
    if candidate.legacy_note_updated_at <> expected_updated_at then
      return '{"status":"legacy_source_changed"}'::jsonb;
    end if;
    if exists (
      select 1 from public.decision_records d where d.user_id = owner_id and not d.deleted
        and d.stock_code = candidate.stock_code and d.legacy_note_updated_at = expected_updated_at
    ) then
      return '{"status":"legacy_source_duplicate"}'::jsonb;
    end if;
  end if;

  if p_input->'skip_price' = 'true'::jsonb then
    candidate.price_snapshot := '{"status":"missing","reason":"user_skipped"}'::jsonb;
  else
    candidate.price_snapshot := decision_review_private.price_snapshot(candidate.stock_code, now_at);
    if (p_input->>'expected_batch_id') is distinct from (candidate.price_snapshot->>'batch_id') then
      return jsonb_build_object('status', 'source_changed', 'source', candidate.price_snapshot);
    end if;
  end if;

  candidate.user_id := owner_id;
  candidate.id := p_id;
  candidate.deleted := false;
  candidate.recorded_at := now_at;
  candidate.schema_version := 1;
  candidate.checklist_version := 1;
  candidate.contrary := nullif(p_input->>'contrary', '');
  candidate.evidence := nullif(p_input->'evidence', 'null'::jsonb);
  candidate.response_version := 1;
  candidate.payload_bytes := decision_review_private.payload_bytes(to_jsonb(candidate));

  select * into usage from decision_review_private.account_usage(owner_id);
  if (usage.total_records < limits.total_record_ids) is not true then
    return '{"status":"lifetime_id_limit"}'::jsonb;
  end if;
  if (usage.active_records < limits.active_records
    and candidate.payload_bytes <= limits.row_bytes
    and usage.account_bytes + candidate.payload_bytes <= limits.account_bytes) is not true
  then
    return '{"status":"quota_exceeded"}'::jsonb;
  end if;

  insert into public.decision_records select (candidate).*;
  return jsonb_build_object('status', 'saved', 'id', candidate.id, 'version', candidate.response_version);
end;
$$;

create function decision_review_private.store_entry(
  p_expected_auth_uid uuid, p_decision_id uuid, p_id uuid, p_expected_latest_id uuid,
  p_input jsonb, p_kind text
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  owner_id text;
  parent public.decision_records%rowtype;
  saved public.decision_reviews%rowtype;
  candidate public.decision_reviews%rowtype;
  latest_id uuid;
  latest_ordinal integer;
  limits record;
  usage record;
  baseline date;
  target_price jsonb;
  chart_source jsonb;
  now_at timestamptz := statement_timestamp();
begin
  owner_id := decision_review_private.lock_user(p_expected_auth_uid);
  if owner_id is null then
    return '{"status":"unauthorized"}'::jsonb;
  end if;

  select * into parent from public.decision_records d
  where d.user_id = owner_id and d.id = p_decision_id for update;
  if not found then
    return '{"status":"record_not_found"}'::jsonb;
  end if;
  if parent.deleted then
    return '{"status":"record_deleted"}'::jsonb;
  end if;
  if p_id is null or jsonb_typeof(p_input) is distinct from 'object' then
    return '{"status":"invalid_input"}'::jsonb;
  end if;

  p_input := decision_review_private.normalize(p_input);
  candidate.request_hash := decision_review_private.request_digest(
    jsonb_build_array('entry', p_kind, p_decision_id, p_id, p_expected_latest_id, p_input)
  );
  select * into saved from public.decision_reviews r
  where r.user_id = owner_id and r.decision_id = p_decision_id and r.id = p_id;
  if found then
    if saved.request_hash <> candidate.request_hash then
      return '{"status":"command_conflict"}'::jsonb;
    end if;
    return jsonb_build_object('status', 'saved', 'id', saved.id, 'version', saved.response_version);
  end if;

  select * into limits from decision_review_private.decision_review_limits();
  if not limits.writes_enabled then
    return '{"status":"not_enabled"}'::jsonb;
  end if;
  select r.id, r.ordinal into latest_id, latest_ordinal
  from public.decision_reviews r
  where r.user_id = owner_id and r.decision_id = p_decision_id
  order by r.ordinal desc limit 1;
  if latest_id is distinct from p_expected_latest_id then
    return '{"status":"entry_conflict"}'::jsonb;
  end if;

  candidate.user_id := owner_id;
  candidate.decision_id := p_decision_id;
  candidate.id := p_id;
  candidate.kind := p_kind;
  candidate.ordinal := coalesce(latest_ordinal, 0) + 1;
  candidate.reviewed_at := now_at;
  candidate.response_version := 1;

  if p_kind = 'review' then
    if parent.schema_version <> 1 or parent.checklist_version <> 1
      or p_input->'checklist_version' is distinct from to_jsonb(parent.checklist_version) then
      return '{"status":"unsupported_version"}'::jsonb;
    end if;
    candidate.checklist := decision_review_private.checklist_with_answers(parent.checklist, p_input->'self_report');
    candidate.recheck_update := p_input->>'recheck_update';
    candidate.recheck := nullif(p_input->'recheck', 'null'::jsonb);
    if not decision_review_private.has_keys(p_input, array[
        'checklist_version', 'current_thought', 'self_report', 'learning', 'next_check',
        'recheck_update', 'recheck', 'evidence', 'expected_batch_id', 'skip_price',
        'amends_target_kind', 'amends_id', 'amend_reason'
      ])
      or not decision_review_private.valid_text(p_input->'current_thought', true)
      or not decision_review_private.valid_text(p_input->'learning', false)
      or not decision_review_private.valid_text(p_input->'next_check', true)
      or not decision_review_private.valid_evidence(p_input->'evidence')
      or not decision_review_private.price_options_valid(p_input)
      or candidate.checklist is null
      or (candidate.recheck_update in ('keep', 'clear', 'set')) is not true
      or (candidate.recheck_update = 'set' and not decision_review_private.valid_recheck(candidate.recheck, false))
      or (candidate.recheck_update <> 'set' and candidate.recheck is not null)
    then
      return '{"status":"invalid_input"}'::jsonb;
    end if;
    candidate.current_thought := p_input->>'current_thought';
    candidate.learning := nullif(p_input->>'learning', '');
    candidate.next_check := p_input->>'next_check';
    candidate.evidence := nullif(p_input->'evidence', 'null'::jsonb);
    if num_nonnulls(p_input->>'amends_target_kind', p_input->>'amends_id', p_input->>'amend_reason') > 0 then
      candidate.amends_target_kind := p_input->>'amends_target_kind';
      candidate.amend_reason := p_input->>'amend_reason';
      candidate.amends_id := decision_review_private.input_uuid(p_input->>'amends_id');
      if (candidate.amends_target_kind in ('record', 'entry')) is not true
        or not decision_review_private.valid_text(p_input->'amend_reason', true)
        or candidate.amends_id is null
      then
        return '{"status":"invalid_input"}'::jsonb;
      end if;
      if (candidate.amends_target_kind = 'record' and candidate.amends_id <> p_decision_id)
        or (candidate.amends_target_kind = 'entry' and not exists (
          select 1 from public.decision_reviews r where r.user_id = owner_id and r.decision_id = p_decision_id
            and r.id = candidate.amends_id and r.kind = 'review' and r.ordinal < candidate.ordinal
        ))
      then
        return '{"status":"invalid_input"}'::jsonb;
      end if;
    end if;

    if p_input->'skip_price' = 'true'::jsonb then
      candidate.price_result := '{"status":"missing","reason":"user_skipped"}'::jsonb;
    else
      baseline := (parent.price_snapshot->>'trade_date')::date;
      chart_source := decision_review_private.price_snapshot(parent.stock_code, now_at, baseline);
      if (p_input->>'expected_batch_id') is distinct from (chart_source->>'batch_id') then
        return jsonb_build_object('status', 'source_changed', 'source', chart_source);
      end if;
      candidate.price_result := case when baseline is null
        then '{"status":"missing","reason":"baseline_unavailable"}'::jsonb
        else chart_source
      end;
    end if;
  else
    candidate.corrects_id := decision_review_private.input_uuid(p_input->>'corrects_id');
    if not decision_review_private.has_keys(p_input, array['corrects_id', 'correction_reason', 'expected_batch_id'])
      or not decision_review_private.valid_text(p_input->'correction_reason', true)
      or not decision_review_private.valid_text(p_input->'expected_batch_id', false)
      or candidate.corrects_id is null
    then
      return '{"status":"invalid_input"}'::jsonb;
    end if;
    candidate.corrected_at := now_at;
    candidate.correction_reason := p_input->>'correction_reason';
    select r.price_result into target_price from public.decision_reviews r
    where r.user_id = owner_id and r.decision_id = p_decision_id
      and r.id = candidate.corrects_id and r.ordinal < candidate.ordinal;
    if (target_price->>'status') is distinct from 'available' then
      return '{"status":"correction_unavailable"}'::jsonb;
    end if;
    if exists (
      select 1 from public.decision_reviews r where r.user_id = owner_id and r.decision_id = p_decision_id
        and r.corrects_id = candidate.corrects_id
    ) then
      return '{"status":"entry_conflict"}'::jsonb;
    end if;
    chart_source := decision_review_private.price_snapshot(
      parent.stock_code, now_at, (target_price->>'start_date')::date, (target_price->>'end_date')::date
    );
    if (p_input->>'expected_batch_id') is distinct from (chart_source->>'batch_id') then
      return jsonb_build_object('status', 'source_changed', 'source', chart_source);
    end if;
    if (chart_source->>'status') is distinct from 'available' then
      return '{"status":"correction_unavailable"}'::jsonb;
    end if;
    if chart_source->>'batch_id' = target_price->>'batch_id' then
      return jsonb_build_object('status', 'no_change', 'price_result', target_price);
    end if;
    if (chart_source->>'published_at')::timestamptz <= (target_price->>'published_at')::timestamptz then
      return '{"status":"correction_unavailable"}'::jsonb;
    end if;
    candidate.price_result := chart_source;
  end if;

  candidate.payload_bytes := decision_review_private.payload_bytes(to_jsonb(candidate));
  select * into usage from decision_review_private.account_usage(owner_id);
  if (candidate.ordinal <= limits.entries_per_record and usage.account_entries < limits.account_entries
    and candidate.payload_bytes <= limits.row_bytes
    and usage.account_bytes + candidate.payload_bytes <= limits.account_bytes) is not true
  then
    return '{"status":"quota_exceeded"}'::jsonb;
  end if;
  insert into public.decision_reviews select (candidate).*;
  return jsonb_build_object('status', 'saved', 'id', candidate.id, 'version', candidate.response_version);
end;
$$;

create function public.add_decision_review(
  p_expected_auth_uid uuid, p_decision_id uuid, p_id uuid, p_expected_latest_id uuid, p_input jsonb
)
returns jsonb language sql security definer set search_path = '' as $$
  select decision_review_private.store_entry(
    p_expected_auth_uid, p_decision_id, p_id, p_expected_latest_id, p_input, 'review'
  );
$$;

create function public.correct_decision_price(
  p_expected_auth_uid uuid, p_decision_id uuid, p_id uuid, p_expected_latest_id uuid, p_input jsonb
)
returns jsonb language sql security definer set search_path = '' as $$
  select decision_review_private.store_entry(
    p_expected_auth_uid, p_decision_id, p_id, p_expected_latest_id, p_input, 'source_correction'
  );
$$;

create function public.delete_decision_record(
  p_expected_auth_uid uuid, p_decision_id uuid, p_expected_latest_id uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id text;
  parent_deleted boolean;
  latest_id uuid;
begin
  owner_id := decision_review_private.lock_user(p_expected_auth_uid);
  if owner_id is null then
    return '{"status":"unauthorized"}'::jsonb;
  end if;

  select d.deleted into parent_deleted from public.decision_records d
  where d.user_id = owner_id and d.id = p_decision_id for update;
  if not found then
    return '{"status":"record_not_found"}'::jsonb;
  end if;
  if parent_deleted then
    return jsonb_build_object('status', 'deleted', 'id', p_decision_id, 'version', 1);
  end if;

  select r.id into latest_id from public.decision_reviews r
  where r.user_id = owner_id and r.decision_id = p_decision_id
  order by r.ordinal desc limit 1;
  if latest_id is distinct from p_expected_latest_id then
    return '{"status":"entry_conflict"}'::jsonb;
  end if;
  delete from public.decision_reviews where user_id = owner_id and decision_id = p_decision_id;
  update public.decision_records set deleted = true, recorded_at = null, stock_code = null, stock_name = null,
    schema_version = null, checklist_version = null, expectation = null, contrary = null, recheck = null,
    checklist = null, evidence = null, price_snapshot = null, legacy_note_updated_at = null, request_hash = null,
    response_version = null, payload_bytes = null
  where user_id = owner_id and id = p_decision_id;
  return jsonb_build_object('status', 'deleted', 'id', p_decision_id, 'version', 1);
end;
$$;

revoke all on all functions in schema decision_review_private from public, anon, authenticated, service_role;
grant execute on all functions in schema decision_review_private to decision_review_writer;

revoke all on function public.preview_decision_price(text), public.create_decision_record(uuid, uuid, jsonb),
  public.add_decision_review(uuid, uuid, uuid, uuid, jsonb), public.correct_decision_price(uuid, uuid, uuid, uuid, jsonb),
  public.delete_decision_record(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.preview_decision_price(text), public.create_decision_record(uuid, uuid, jsonb),
  public.add_decision_review(uuid, uuid, uuid, uuid, jsonb), public.correct_decision_price(uuid, uuid, uuid, uuid, jsonb),
  public.delete_decision_record(uuid, uuid, uuid) to authenticated;

alter function public.preview_decision_price(text) owner to decision_review_writer;
alter function public.create_decision_record(uuid, uuid, jsonb) owner to decision_review_writer;
alter function public.add_decision_review(uuid, uuid, uuid, uuid, jsonb) owner to decision_review_writer;
alter function public.correct_decision_price(uuid, uuid, uuid, uuid, jsonb) owner to decision_review_writer;
alter function public.delete_decision_record(uuid, uuid, uuid) owner to decision_review_writer;
revoke create on schema public from decision_review_writer;
revoke decision_review_writer from current_user;

commit;
