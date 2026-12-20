-- 업데이트 23-C: 수정 동굴 · 수정 골렘왕
--
--   · 새 몬스터 종류(crystalsnail·glowbat·bluegolem·crystalturtle)와 보스(crystalking)는 id 가 기존 규칙
--     (^[a-z]{1,20}$)에 맞아서 monster_kills·boss_rewards·boss_defeats 표와 check 는 그대로 쓴다.
--     보스 하루 한 번도 boss_kind 로 나뉘어 고목왕과 따로 센다.
--   · 그런데 동굴 보상은 기존 함수의 한도보다 크다 (수정거북 은색 동전 12~20 > 10, 골렘왕 동전 40~70 > 30·도토리 400 > 300).
--     → 기존 함수(lf_monster_reward · lf_boss_reward)는 그대로 두고 한도만 넓힌 새 함수 두 개를 더한다:
--       lf_monster_reward2 : 같은 입력·반환, 아이템 8가지 이하·개수 1~30
--       lf_boss_reward2    : 같은 규칙 + 아이템 10가지 이하·개수 1~99·도토리 0~600 + 처음 잡으면 특별 칭호(p_title)
--   · 특별 칭호 'cave_conqueror'(동굴 정복자) 자리 표시 행 한 줄 (need_count 999 → 도감으로는 받을 수 없다).
--
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only). 기존 함수의 입력·반환 형식도 바꾸지 않는다.

-- ───────────── 특별 칭호 자리 표시 ─────────────
insert into public.collection_rewards (reward_id, need_count, acorns, coins, sort_order)
values ('cave_conqueror', 999, 0, 0, 91)
on conflict (reward_id) do nothing;

-- ───────────── 몬스터 보상 (한도만 넓힘) ─────────────
-- p_reward = {items: [{itemId, quantity}], currency: 0}
-- 반환: {ok, duplicate?, newEntries, progress, quest?} 또는 {ok:false, code: bad_request | not_member}
create function public.lf_monster_reward2(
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
  -- 동굴 몬스터까지: 은색 동전 최대 20 + 재료 몇 개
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

  -- 같은 사건은 한 번만 (lf_monster_reward 와 같은 표를 쓴다)
  insert into public.monster_kills (user_id, event_id, village_id, monster_kind)
  values (p_user, p_event, p_village, p_kind)
  on conflict (user_id, event_id) do nothing;
  if not found then
    return jsonb_build_object('ok', true, 'duplicate', true, 'newEntries', '[]'::jsonb, 'progress', public.lf_progress_json(p_user));
  end if;

  fresh := public.lf_grant_reward(p_user, jsonb_build_object('items', p_reward -> 'items', 'currency', 0));
  q := public.lf_quest_record(p_user, p_event, 'hunt', jsonb_build_array(jsonb_build_object('itemId', p_kind, 'quantity', 1)));

  delete from public.monster_kills where user_id = p_user and created_at < now() - interval '1 day';
  r := jsonb_build_object('ok', true, 'newEntries', fresh, 'progress', public.lf_progress_json(p_user));
  if q is not null then
    r := r || jsonb_build_object('quest', q);
  end if;
  return r;
end;
$$;

-- ───────────── 보스 보상 (한도 넓힘 + 처음 잡으면 칭호) ─────────────
-- p_reward = {items: [{itemId, quantity}], currency}
-- p_title  = 처음 잡았을 때 줄 특별 칭호 id (null = 없음). 자리 표시 행(need_count 999)만 줄 수 있다.
-- 반환: {ok, already?, title?, newEntries, progress, quest?} 또는 {ok:false, code: bad_request | not_member}
--       title = 이번에 처음 받은 칭호 id
create function public.lf_boss_reward2(
  p_user uuid, p_village uuid, p_day date, p_event uuid, p_kind text, p_reward jsonb, p_together boolean, p_title text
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
  got_title text := null;
begin
  if p_user is null or p_village is null or p_day is null or p_event is null
     or p_kind is null or p_kind !~ '^[a-z]{1,20}$'
     or p_day not between today - 1 and today + 1
     or p_reward is null or jsonb_typeof(p_reward -> 'items') is distinct from 'array' then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  cur := coalesce((p_reward ->> 'currency')::integer, 0);
  if cur not between 0 and 600 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  for it in select * from jsonb_array_elements(p_reward -> 'items') loop
    n := n + 1;
    if (it ->> 'itemId') is null or (it ->> 'itemId') !~ '^[A-Za-z0-9_]{1,40}$'
       or coalesce((it ->> 'quantity')::integer, 0) not between 1 and 99 or n > 10 then
      return jsonb_build_object('ok', false, 'code', 'bad_request');
    end if;
  end loop;
  -- 칭호는 특별 칭호 자리 표시 행만 (도감 보상 칭호를 이 길로 줄 수 없다)
  if p_title is not null and not exists (
    select 1 from public.collection_rewards where reward_id = p_title and need_count = 999
  ) then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;

  insert into public.boss_defeats (village_id, boss_kind, boss_day)
  values (p_village, p_kind, p_day)
  on conflict do nothing;

  -- 한 사람 × 보스 × 하루 = 한 번 (lf_boss_reward 와 같은 표 — 보스끼리는 따로)
  insert into public.boss_rewards (user_id, boss_kind, boss_day, village_id, together)
  values (p_user, p_kind, p_day, p_village, coalesce(p_together, false))
  on conflict (user_id, boss_kind, boss_day) do nothing;
  if not found then
    return jsonb_build_object('ok', true, 'already', true, 'newEntries', '[]'::jsonb, 'progress', public.lf_progress_json(p_user));
  end if;

  fresh := public.lf_grant_reward(p_user, jsonb_build_object('items', p_reward -> 'items', 'currency', cur));
  q := public.lf_quest_record(p_user, p_event, 'hunt', jsonb_build_array(jsonb_build_object('itemId', p_kind, 'quantity', 1)));

  -- 처음 잡았을 때만 칭호 (달고 있는 칭호가 없으면 바로 달아 준다)
  if p_title is not null and not exists (
    select 1 from public.collection_reward_claims where user_id = p_user and reward_id = p_title
  ) then
    insert into public.collection_reward_claims (user_id, reward_id) values (p_user, p_title);
    update public.player_progress set active_title = p_title, updated_at = now()
     where user_id = p_user and active_title is null;
    got_title := p_title;
  end if;

  r := jsonb_build_object('ok', true, 'newEntries', fresh, 'progress', public.lf_progress_json(p_user));
  if got_title is not null then
    r := r || jsonb_build_object('title', got_title);
  end if;
  if q is not null then
    r := r || jsonb_build_object('quest', q);
  end if;
  return r;
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)만 ─────────────
revoke all on function public.lf_monster_reward2(uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.lf_monster_reward2(uuid, uuid, uuid, text, jsonb) to service_role;
revoke all on function public.lf_boss_reward2(uuid, uuid, date, uuid, text, jsonb, boolean, text) from public, anon, authenticated;
grant execute on function public.lf_boss_reward2(uuid, uuid, date, uuid, text, jsonb, boolean, text) to service_role;
