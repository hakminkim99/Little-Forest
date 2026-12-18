-- 업데이트 21-B: 마을 이벤트 (주말 낚시 대회 · 꽃 축제 …)
--
--  · event_progress           : 사람·이벤트·회차(period)마다 모은 점수, 오늘 올린 점수, 받은 단계
--  · event_claims             : 단계 보상 요청 id (같은 요청은 한 번만)
--  · lf_event_progress_get    : 입장할 때 내 진행을 읽는다
--  · lf_event_progress_save   : 서버 메모리의 점수를 저장한다 (점수·오늘 점수는 줄어들지 않는다)
--  · lf_event_reward          : 단계 보상 — 도토리(lf_grant_reward 재사용) + (3단계) 한정 장식을 한 트랜잭션에서.
--                               이미 그 장식이 있거나(가방) 내가 마을에 놓았으면 장식 대신 도토리를 더 준다.
--
-- 이벤트가 열리는 때·점수표·보상 금액은 게임 서버(shared 의 EVENTS)가 정하고, 여기서는 터무니없는 값만 거른다.
-- 점수는 서버 메모리에서 쌓이고 60초마다·단계가 오를 때·접속을 끊을 때만 저장한다 (DB 쓰기를 아낀다).
-- 운영 DB 는 이미 돌아가고 있다: 표와 함수를 더할 뿐, 기존 함수의 입력·반환은 건드리지 않는다.
-- 서버(service_role)만 새 함수를 부르고, 브라우저 역할은 새 표를 읽지도 쓰지도 못한다.

create table public.event_progress (
  user_id uuid not null references public.profiles (id) on delete cascade,
  event_id text not null check (event_id ~ '^[a-z0-9_]{1,40}$'),
  -- 이번 회차 키 (예: 주말 낚시 대회 = 그 주 토요일 날짜, 꽃 축제 = 'YYYY-MM')
  period text not null check (period ~ '^[0-9A-Za-z-]{1,20}$'),
  points integer not null default 0 check (points between 0 and 100000),
  -- 마지막으로 점수를 올린 한국 시간 날짜와 그날 올린 점수 (하루 한도)
  day date,
  day_points integer not null default 0 check (day_points between 0 and 1000),
  claimed_stage smallint not null default 0 check (claimed_stage between 0 and 3),
  updated_at timestamptz not null default now(),
  primary key (user_id, event_id, period)
);

create table public.event_claims (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  event_id text not null,
  period text not null,
  stage smallint not null check (stage between 1 and 3),
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);

alter table public.event_progress enable row level security;
alter table public.event_claims enable row level security;
revoke all on public.event_progress, public.event_claims from public, anon, authenticated;
grant all on public.event_progress, public.event_claims to service_role;

-- 내 진행 읽기. 반환: {points, day, dayPoints, claimedStage} (행이 없으면 0)
create function public.lf_event_progress_get(p_user uuid, p_event text, p_period text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('points', e.points, 'day', e.day, 'dayPoints', e.day_points, 'claimedStage', e.claimed_stage)
       from public.event_progress e where e.user_id = p_user and e.event_id = p_event and e.period = p_period),
    jsonb_build_object('points', 0, 'day', null, 'dayPoints', 0, 'claimedStage', 0));
$$;

-- 점수 저장 (줄어들지 않게). 오늘 점수는 같은 날이면 큰 값, 날짜가 바뀌었으면 새 값. 반환: {ok}
create function public.lf_event_progress_save(
  p_user uuid, p_event text, p_period text, p_points integer, p_day date, p_day_points integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_event is null or p_event !~ '^[a-z0-9_]{1,40}$'
     or p_period is null or p_period !~ '^[0-9A-Za-z-]{1,20}$'
     or p_points is null or p_points not between 0 and 100000
     or p_day is null or p_day_points is null or p_day_points not between 0 and 1000 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not exists (select 1 from public.profiles where id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_user');
  end if;
  insert into public.event_progress as e (user_id, event_id, period, points, day, day_points)
  values (p_user, p_event, p_period, p_points, p_day, p_day_points)
  on conflict (user_id, event_id, period) do update set
    points = greatest(e.points, excluded.points),
    day_points = case
      when e.day is null or excluded.day > e.day then excluded.day_points
      when excluded.day = e.day then greatest(e.day_points, excluded.day_points)
      else e.day_points end,
    day = case when e.day is null or excluded.day > e.day then excluded.day else e.day end,
    updated_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

-- 단계 보상 받기.
--   p_points : 서버 메모리에 있는 점수 (저장된 점수와 비교해 큰 값을 쓴다)
--   p_need   : 그 단계에 필요한 점수 (서버가 shared 표에서)
--   p_acorns : 그 단계 도토리, p_decoration : 3단계 한정 장식(없으면 null), p_dup_acorns : 이미 가졌을 때 더 주는 도토리
-- 반환: {ok, stage, acorns, decoration:'given'|'dup'|null, progress} / {ok:true, duplicate:true, progress}
--       또는 {ok:false, code: bad_request | no_progress | already_claimed | wrong_stage | not_enough_points}
-- 실패하면(ok:false) 아무것도 바뀌지 않는다.
create function public.lf_event_reward(
  p_user uuid, p_request uuid, p_event text, p_period text, p_stage integer,
  p_points integer, p_need integer, p_acorns integer, p_decoration text, p_dup_acorns integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  claimed integer;
  stored integer;
  eff integer;
  total_acorns integer := p_acorns;
  deco_result text := null;
  has_deco boolean;
begin
  if p_user is null or p_request is null or p_event is null or p_event !~ '^[a-z0-9_]{1,40}$'
     or p_period is null or p_period !~ '^[0-9A-Za-z-]{1,20}$'
     or p_stage is null or p_stage not between 1 and 3
     or p_points is null or p_points not between 0 and 100000
     or p_need is null or p_need not between 1 and 100000
     or p_acorns is null or p_acorns not between 1 and 200
     or p_dup_acorns is null or p_dup_acorns not between 0 and 200
     or (p_decoration is not null and p_decoration !~ '^[a-z0-9_]{1,40}$') then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;

  -- 같은 사람의 보상은 진행도 행을 잠가 차례로 (동시에 두 번 눌러도 한 번만)
  perform 1 from public.player_progress where user_id = p_user for update;

  if exists (select 1 from public.event_claims where user_id = p_user and request_id = p_request) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'progress', public.lf_progress_json(p_user));
  end if;

  select e.claimed_stage, e.points into claimed, stored
    from public.event_progress e where e.user_id = p_user and e.event_id = p_event and e.period = p_period;
  claimed := coalesce(claimed, 0);
  eff := greatest(coalesce(stored, 0), p_points);

  if p_stage <= claimed then
    return jsonb_build_object('ok', false, 'code', 'already_claimed');
  end if;
  if p_stage <> claimed + 1 then
    return jsonb_build_object('ok', false, 'code', 'wrong_stage');
  end if;
  if eff < p_need then
    return jsonb_build_object('ok', false, 'code', 'not_enough_points');
  end if;

  -- 여기부터는 모두 한 트랜잭션: 하나라도 실패하면 함께 취소된다
  if p_decoration is not null then
    select (exists (select 1 from public.owned_decorations where user_id = p_user and item_id = p_decoration and quantity > 0)
            or exists (select 1 from public.placed_decorations where placed_by = p_user and item_id = p_decoration))
      into has_deco;
    if has_deco then
      total_acorns := p_acorns + p_dup_acorns;
      deco_result := 'dup';
    else
      insert into public.owned_decorations (user_id, item_id, quantity) values (p_user, p_decoration, 1)
      on conflict (user_id, item_id) do update set quantity = least(public.owned_decorations.quantity + 1, 999);
      deco_result := 'given';
    end if;
  end if;

  perform public.lf_grant_reward(p_user, jsonb_build_object('items', '[]'::jsonb, 'currency', total_acorns));

  insert into public.event_progress as e (user_id, event_id, period, points, claimed_stage)
  values (p_user, p_event, p_period, eff, p_stage)
  on conflict (user_id, event_id, period) do update set
    points = greatest(e.points, excluded.points), claimed_stage = excluded.claimed_stage, updated_at = now();
  insert into public.event_claims (user_id, request_id, event_id, period, stage)
  values (p_user, p_request, p_event, p_period, p_stage);

  return jsonb_build_object('ok', true, 'stage', p_stage, 'acorns', total_acorns, 'decoration', deco_result,
                            'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)만 ─────────────
revoke all on function public.lf_event_progress_get(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.lf_event_progress_save(uuid, text, text, integer, date, integer) from public, anon, authenticated, service_role;
revoke all on function public.lf_event_reward(uuid, uuid, text, text, integer, integer, integer, integer, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.lf_event_progress_get(uuid, text, text) to service_role;
grant execute on function public.lf_event_progress_save(uuid, text, text, integer, date, integer) to service_role;
grant execute on function public.lf_event_reward(uuid, uuid, text, text, integer, integer, integer, integer, text, integer) to service_role;
