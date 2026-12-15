-- 업데이트 8-3B: 모험의 숲 전투 — 몬스터를 잡으면 받는 보상
--
--   · monster_kills : 몬스터 보상 한 번(게임 서버가 만든 사건 id = 몬스터 1마리 × 사람 1명)의 기록.
--       같은 사건 id 가 다시 와도 보상은 한 번만 들어간다.
--   · lf_monster_reward : 보상(은색 동전 silver_coin + 재료)을 가방에 넣고, 같은 트랜잭션에서 퀘스트 사건 'hunt' 로 센다.
--       보상 내용은 게임 서버가 shared/src/data/monsters.ts 의 monsterReward 로 정해 넘기고, 여기서는 범위만 다시 확인한다.
--       (지금은 'hunt' 목표가 있는 퀘스트가 없어 진행도는 바뀌지 않는다 — 업데이트 2 오늘의 부탁이 이걸로 센다)
--   · 퀘스트 사건 종류에 'hunt' 를 더한다.
--   · 플레이어 HP·MP 는 DB 에 저장하지 않는다 (방 상태에만 있고, 다시 접속하면 가득 찬다).
--
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only). 기존 함수의 입력·반환 형식도 바꾸지 않는다.

-- ───────────── 사건 종류 넓히기 ─────────────
alter table public.quest_objectives drop constraint if exists quest_objectives_event_type_check;
alter table public.quest_objectives add constraint quest_objectives_event_type_check
  check (event_type in ('gather', 'sell', 'buy', 'fish', 'wish', 'hunt'));
alter table public.quest_events drop constraint if exists quest_events_event_type_check;
alter table public.quest_events add constraint quest_events_event_type_check
  check (event_type in ('gather', 'sell', 'buy', 'fish', 'wish', 'hunt'));

-- ───────────── 몬스터 보상 기록 ─────────────
create table public.monster_kills (
  user_id uuid not null references public.profiles (id) on delete cascade,
  event_id uuid not null,
  village_id uuid not null references public.villages (id) on delete cascade,
  monster_kind text not null check (monster_kind ~ '^[a-z]{1,20}$'),
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

-- 브라우저(anon/authenticated)는 아무것도 못 읽고 못 쓴다. 게임 서버(service_role)만
alter table public.monster_kills enable row level security;
revoke all on public.monster_kills from public, anon, authenticated;
grant all on public.monster_kills to service_role;

-- p_reward = {items: [{itemId, quantity}], currency: 0}
-- 반환: {ok, duplicate?, newEntries, progress, quest?} 또는 {ok:false, code: bad_request | not_member}
create function public.lf_monster_reward(
  p_user uuid, p_village uuid, p_event uuid, p_kind text, p_reward jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  it jsonb;
  n integer := 0;
  fresh jsonb;
  q jsonb;
  r jsonb;
begin
  if p_user is null or p_village is null or p_event is null or p_kind is null or p_kind !~ '^[a-z]{1,20}$'
     or p_reward is null or jsonb_typeof(p_reward -> 'items') is distinct from 'array'
     or coalesce((p_reward ->> 'currency')::integer, 0) <> 0 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  -- 몬스터 한 마리 보상은 몇 가지뿐이고 개수도 적다 (은색 동전 최대 5 + 재료 몇 개)
  for it in select * from jsonb_array_elements(p_reward -> 'items') loop
    n := n + 1;
    if (it ->> 'itemId') is null or (it ->> 'itemId') !~ '^[A-Za-z0-9_]{1,40}$'
       or coalesce((it ->> 'quantity')::integer, 0) not between 1 and 10 or n > 6 then
      return jsonb_build_object('ok', false, 'code', 'bad_request');
    end if;
  end loop;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;

  -- 같은 사건은 한 번만. 같은 사건을 처리 중인 트랜잭션이 있으면 여기서 그 결과를 기다린다
  insert into public.monster_kills (user_id, event_id, village_id, monster_kind)
  values (p_user, p_event, p_village, p_kind)
  on conflict (user_id, event_id) do nothing;
  if not found then
    return jsonb_build_object('ok', true, 'duplicate', true, 'newEntries', '[]'::jsonb, 'progress', public.lf_progress_json(p_user));
  end if;

  fresh := public.lf_grant_reward(p_user, jsonb_build_object('items', p_reward -> 'items', 'currency', 0));
  q := public.lf_quest_record(p_user, p_event, 'hunt', jsonb_build_array(jsonb_build_object('itemId', p_kind, 'quantity', 1)));

  -- 중복 확인은 몇 초 안에 끝나므로 하루 지난 기록은 정리한다 (이 사람 것만)
  delete from public.monster_kills where user_id = p_user and created_at < now() - interval '1 day';
  r := jsonb_build_object('ok', true, 'newEntries', fresh, 'progress', public.lf_progress_json(p_user));
  if q is not null then
    r := r || jsonb_build_object('quest', q);
  end if;
  return r;
end;
$$;

-- 실행 권한: 게임 서버(service_role)만. 브라우저는 부를 수 없다
revoke all on function public.lf_monster_reward(uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.lf_monster_reward(uuid, uuid, uuid, text, jsonb) to service_role;
