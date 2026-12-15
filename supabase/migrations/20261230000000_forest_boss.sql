-- 업데이트 17: 모험의 숲 보스 "숲지기 고목왕" — 하루 한 번, 함께 잡으면 보너스
--
--   · boss_rewards  : 보스 보상 기록. 한 사람은 같은 보스의 보상을 **하루(한국 날짜)에 한 번만** 받는다.
--   · boss_defeats  : 마을의 보스가 그날 잡혔는지. 게임 서버가 다시 켜져도 같은 날 보스가 다시 나오지 않게 한다.
--   · lf_boss_reward   : 보상(은색 동전·도토리·재료)을 가방에 넣고, 같은 트랜잭션에서 위 두 기록과 퀘스트 사건 'hunt' 를 남긴다.
--       보상 내용은 게임 서버가 shared/src/data/boss.ts 의 bossReward 로 정해 넘기고, 여기서는 범위만 다시 확인한다.
--   · lf_boss_defeated : 그날 잡혔는지 (게임 서버가 켜질 때 한 번 부른다).
--   · 하루 = 한국 시간(KST). 게임 서버가 넘긴 날짜가 DB 시계로 본 오늘(KST) 앞뒤 하루 안인지 확인한다.
--
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only). 기존 함수의 입력·반환 형식도 바꾸지 않는다.

-- ───────────── 보스 보상 기록 (한 사람 × 보스 × 하루 = 한 번) ─────────────
create table public.boss_rewards (
  user_id uuid not null references public.profiles (id) on delete cascade,
  boss_kind text not null check (boss_kind ~ '^[a-z]{1,20}$'),
  boss_day date not null,
  village_id uuid not null references public.villages (id) on delete cascade,
  together boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (user_id, boss_kind, boss_day)
);

-- ───────────── 마을 보스가 그날 잡혔는지 ─────────────
create table public.boss_defeats (
  village_id uuid not null references public.villages (id) on delete cascade,
  boss_kind text not null check (boss_kind ~ '^[a-z]{1,20}$'),
  boss_day date not null,
  created_at timestamptz not null default now(),
  primary key (village_id, boss_kind, boss_day)
);

-- 브라우저(anon/authenticated)는 아무것도 못 읽고 못 쓴다. 게임 서버(service_role)만
alter table public.boss_rewards enable row level security;
alter table public.boss_defeats enable row level security;
revoke all on public.boss_rewards from public, anon, authenticated;
revoke all on public.boss_defeats from public, anon, authenticated;
grant all on public.boss_rewards to service_role;
grant all on public.boss_defeats to service_role;

-- p_reward = {items: [{itemId, quantity}], currency}
-- 반환: {ok, already?, newEntries, progress, quest?} 또는 {ok:false, code: bad_request | not_member}
create function public.lf_boss_reward(
  p_user uuid, p_village uuid, p_day date, p_event uuid, p_kind text, p_reward jsonb, p_together boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  it jsonb;
  n integer := 0;
  cur integer;
  -- 한국 시간 = UTC + 9시간 (서머타임 없음)
  today date := ((now() at time zone 'UTC') + interval '9 hours')::date;
  fresh jsonb;
  q jsonb;
  r jsonb;
begin
  if p_user is null or p_village is null or p_day is null or p_event is null
     or p_kind is null or p_kind !~ '^[a-z]{1,20}$'
     or p_day not between today - 1 and today + 1
     or p_reward is null or jsonb_typeof(p_reward -> 'items') is distinct from 'array' then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  -- 보스 보상: 도토리 0~300, 아이템 8가지 이하, 개수 1~30
  cur := coalesce((p_reward ->> 'currency')::integer, 0);
  if cur not between 0 and 300 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  for it in select * from jsonb_array_elements(p_reward -> 'items') loop
    n := n + 1;
    if (it ->> 'itemId') is null or (it ->> 'itemId') !~ '^[A-Za-z0-9_]{1,40}$'
       or coalesce((it ->> 'quantity')::integer, 0) not between 1 and 30 or n > 8 then
      return jsonb_build_object('ok', false, 'code', 'bad_request');
    end if;
  end loop;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;

  -- 마을 보스는 오늘 잡혔다 (이 사람이 오늘 이미 보상을 받았어도 기록한다)
  insert into public.boss_defeats (village_id, boss_kind, boss_day)
  values (p_village, p_kind, p_day)
  on conflict do nothing;

  -- 한 사람은 하루에 한 번만. 같은 사람을 처리 중인 트랜잭션이 있으면 여기서 그 결과를 기다린다
  insert into public.boss_rewards (user_id, boss_kind, boss_day, village_id, together)
  values (p_user, p_kind, p_day, p_village, coalesce(p_together, false))
  on conflict (user_id, boss_kind, boss_day) do nothing;
  if not found then
    return jsonb_build_object('ok', true, 'already', true, 'newEntries', '[]'::jsonb, 'progress', public.lf_progress_json(p_user));
  end if;

  fresh := public.lf_grant_reward(p_user, jsonb_build_object('items', p_reward -> 'items', 'currency', cur));
  q := public.lf_quest_record(p_user, p_event, 'hunt', jsonb_build_array(jsonb_build_object('itemId', p_kind, 'quantity', 1)));

  r := jsonb_build_object('ok', true, 'newEntries', fresh, 'progress', public.lf_progress_json(p_user));
  if q is not null then
    r := r || jsonb_build_object('quest', q);
  end if;
  return r;
end;
$$;

-- 그날(한국 날짜) 이 마을의 보스가 잡혔는지
create function public.lf_boss_defeated(p_village uuid, p_day date, p_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.boss_defeats
    where village_id = p_village and boss_kind = p_kind and boss_day = p_day
  );
$$;

-- 실행 권한: 게임 서버(service_role)만. 브라우저는 부를 수 없다
revoke all on function public.lf_boss_reward(uuid, uuid, date, uuid, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.lf_boss_reward(uuid, uuid, date, uuid, text, jsonb, boolean) to service_role;
revoke all on function public.lf_boss_defeated(uuid, date, text) from public, anon, authenticated;
grant execute on function public.lf_boss_defeated(uuid, date, text) to service_role;
