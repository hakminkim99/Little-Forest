-- 업데이트 20-C: 숨바꼭질 보상
--
--  · hide_seek_daily       : 하루(한국 시간) 보상 받은 판 수 — 한도(서버가 넘기는 p_cap)까지만 보상
--  · hide_seek_events      : 판 보상 요청 id (같은 판·같은 사람은 한 번만)
--  · collection_rewards    : 특별 칭호 'hide_seek_dreamer' 자리 표시 행 한 줄 (need_count 999 + 항목 없음 → 도감으로는 받을 수 없다.
--                            collection_reward_claims 가 이 행을 참조해서 필요하다. 도감 보상 9개와 그 일치 테스트는 그대로)
--  · lf_hide_seek_reward   : 한도 확인 → 도토리 지급(lf_grant_reward) → 기록 → 처음 한 판이면 칭호를 한 트랜잭션에서.
--                            한도를 넘거나 같은 요청이면 아무것도 바뀌지 않는다.
--
-- 판의 진행(숨는 자리·찾기·타이머)은 서버 메모리에서만 하고, DB 는 판이 끝난 뒤 보상을 줄 때만 부른다.
-- 보상 금액은 게임 서버(shared 의 HIDE_REWARD)가 정하고, 여기서는 터무니없는 값만 거른다.
-- 운영 DB 는 이미 돌아가고 있다: 표를 더하고 한 줄을 넣을 뿐, 기존 함수의 입력·반환은 건드리지 않는다.
-- 서버(service_role)만 새 함수를 부르고, 브라우저 역할은 새 표를 읽지도 쓰지도 못한다.

create table public.hide_seek_daily (
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- 한국 시간 날짜 (lf_daily_today)
  day date not null,
  rewarded integer not null default 0 check (rewarded >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

create table public.hide_seek_events (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  day date not null,
  acorns integer not null check (acorns between 1 and 30),
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);

alter table public.hide_seek_daily enable row level security;
alter table public.hide_seek_events enable row level security;
revoke all on public.hide_seek_daily, public.hide_seek_events from public, anon, authenticated;
grant all on public.hide_seek_daily, public.hide_seek_events to service_role;

-- 특별 칭호 자리 표시 (도감으로는 받을 수 없다: 필요 개수 999 > 도감 전체 종 수)
insert into public.collection_rewards (reward_id, need_count, acorns, coins, sort_order)
values ('hide_seek_dreamer', 999, 0, 0, 10)
on conflict (reward_id) do nothing;

-- 반환: {ok, acorns, first, rewardedToday, progress} / {ok:true, duplicate:true, progress}
--       또는 {ok:false, code: bad_request | no_progress | full}
create function public.lf_hide_seek_reward(p_user uuid, p_request uuid, p_acorns integer, p_cap integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  today date := public.lf_daily_today();
  used integer;
  first_time boolean := false;
begin
  if p_user is null or p_request is null or p_acorns is null or p_acorns not between 1 and 30
     or p_cap is null or p_cap not between 1 and 20 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;

  -- 같은 사람의 보상은 진행도 행을 잠가 차례로 (동시에 두 판이 끝나도 한도를 넘지 않는다)
  perform 1 from public.player_progress where user_id = p_user for update;

  if exists (select 1 from public.hide_seek_events where user_id = p_user and request_id = p_request) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'progress', public.lf_progress_json(p_user));
  end if;

  select rewarded into used from public.hide_seek_daily where user_id = p_user and day = today;
  if coalesce(used, 0) >= p_cap then
    return jsonb_build_object('ok', false, 'code', 'full');
  end if;

  -- 여기부터는 모두 한 트랜잭션: 하나라도 실패하면 함께 취소된다
  perform public.lf_grant_reward(p_user, jsonb_build_object('items', '[]'::jsonb, 'currency', p_acorns));
  insert into public.hide_seek_daily (user_id, day, rewarded) values (p_user, today, 1)
  on conflict (user_id, day) do update set rewarded = public.hide_seek_daily.rewarded + 1, updated_at = now();
  insert into public.hide_seek_events (user_id, request_id, day, acorns) values (p_user, p_request, today, p_acorns);

  -- 처음 한 판: 칭호 "숨바꼭질 꿈나무" (달고 있는 칭호가 없을 때만 바로 달아 준다)
  if not exists (select 1 from public.collection_reward_claims where user_id = p_user and reward_id = 'hide_seek_dreamer') then
    insert into public.collection_reward_claims (user_id, reward_id) values (p_user, 'hide_seek_dreamer');
    update public.player_progress set active_title = 'hide_seek_dreamer', updated_at = now()
     where user_id = p_user and active_title is null;
    first_time := true;
  end if;

  return jsonb_build_object('ok', true, 'acorns', p_acorns, 'first', first_time,
                            'rewardedToday', coalesce(used, 0) + 1, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)만 ─────────────
revoke all on function public.lf_hide_seek_reward(uuid, uuid, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.lf_hide_seek_reward(uuid, uuid, integer, integer) to service_role;
