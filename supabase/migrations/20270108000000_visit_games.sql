-- 업데이트 21-C: 친구 방문 활동 (가위바위보 · 주사위) 보상.
--
--  · visit_game_daily  : 사용자 × 한국 날짜별로 놀이 보상을 받은 판 수
--  · visit_game_events : 이미 처리한 요청 id (같은 판의 보상을 두 번 주지 않는다)
--  · lf_visit_game_reward : 한도 확인 → 도토리 지급(lf_grant_reward) → 기록을 한 트랜잭션에서.
--                           한도를 넘거나 같은 요청이면 아무것도 바뀌지 않는다.
--
-- 판의 진행(신청·선택·판정·주사위)은 서버 메모리에서만 하고, DB 는 판이 끝까지 진행된 뒤 보상을 줄 때만 부른다.
-- 보상 금액·한도는 게임 서버(shared 의 VISIT_GAME_REWARD·VISIT_GAME_REWARD_DAILY_MAX)가 정하고, 여기서는 터무니없는 값만 거른다.
-- 운영 DB 는 이미 돌아가고 있다: 표를 더하고 함수 하나를 더할 뿐, 기존 함수의 입력·반환은 건드리지 않는다.
-- 서버(service_role)만 새 함수를 부르고, 브라우저 역할은 새 표를 읽지도 쓰지도 못한다.

create table public.visit_game_daily (
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- 한국 시간 날짜 (lf_daily_today)
  day date not null,
  rewarded integer not null default 0 check (rewarded >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

create table public.visit_game_events (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  day date not null,
  acorns integer not null check (acorns between 1 and 10),
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);

alter table public.visit_game_daily enable row level security;
alter table public.visit_game_events enable row level security;
revoke all on public.visit_game_daily, public.visit_game_events from public, anon, authenticated;
grant all on public.visit_game_daily, public.visit_game_events to service_role;

-- 반환: {ok, acorns, rewardedToday, progress} / {ok:true, duplicate:true, progress}
--       또는 {ok:false, code: bad_request | no_progress | full}
create function public.lf_visit_game_reward(p_user uuid, p_request uuid, p_acorns integer, p_cap integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  today date := public.lf_daily_today();
  used integer;
begin
  if p_user is null or p_request is null or p_acorns is null or p_acorns not between 1 and 10
     or p_cap is null or p_cap not between 1 and 20 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;

  -- 같은 사람의 보상은 진행도 행을 잠가 차례로 (동시에 두 판이 끝나도 한도를 넘지 않는다)
  perform 1 from public.player_progress where user_id = p_user for update;

  if exists (select 1 from public.visit_game_events where user_id = p_user and request_id = p_request) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'progress', public.lf_progress_json(p_user));
  end if;

  select rewarded into used from public.visit_game_daily where user_id = p_user and day = today;
  if coalesce(used, 0) >= p_cap then
    return jsonb_build_object('ok', false, 'code', 'full');
  end if;

  -- 여기부터는 모두 한 트랜잭션: 하나라도 실패하면 함께 취소된다
  perform public.lf_grant_reward(p_user, jsonb_build_object('items', '[]'::jsonb, 'currency', p_acorns));
  insert into public.visit_game_daily (user_id, day, rewarded) values (p_user, today, 1)
  on conflict (user_id, day) do update set rewarded = public.visit_game_daily.rewarded + 1, updated_at = now();
  insert into public.visit_game_events (user_id, request_id, day, acorns) values (p_user, p_request, today, p_acorns);

  return jsonb_build_object('ok', true, 'acorns', p_acorns,
                            'rewardedToday', coalesce(used, 0) + 1, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)만 ─────────────
revoke all on function public.lf_visit_game_reward(uuid, uuid, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.lf_visit_game_reward(uuid, uuid, integer, integer) to service_role;
