-- 업데이트 26-B: 주민 친밀도 (이야기·선물·부탁으로 오르는 ♥1~5, 단계 보상)
--
-- 바뀌는 것
--   · villager_friendship 에 points(점수) · talk_day(이야기 점수를 받은 날) · gift_day(선물한 날) 추가.
--     이미 이야기하던 사람은 만난 횟수 3번마다 1점, 최대 10점을 여기서 한 번만 받는다 (♥2 는 15점부터).
--   · villager_favorites       : 주민이 좋아하는 것 (= shared/src/data/villagerFriendship.ts 의 VILLAGER_FAVORITES)
--   · villager_friend_events   : 점수를 준 선물·부탁 기록. (사용자, 사건 이름) 이 기본 키 → 같은 일은 한 번만 센다
--   · villager_friend_rewards  : 받은 단계 보상. (사용자, 주민, 단계) → 마을이 여럿이어도 계정마다 한 번
--   · collection_rewards 에 ♥5 칭호 자리 표시 12줄 (need_count 999 → 도감으로는 받을 수 없다)
--   · 새 함수
--       lf_villager_friend_state : 이 마을 주민들과의 친밀도 읽기
--       lf_villager_friend_talk  : 오늘 첫 이야기 +2
--       lf_villager_friend_gift  : 선물 1개 차감 + 점수 (좋아하는 것 +5, 보통 +2. 주민마다 하루 1번, 같은 요청 id 는 한 번만)
--       lf_villager_friend_quest : 끝낸 오늘의 부탁 +4 / 이야기 퀘스트 +10 (정말 끝냈는지 여기서 다시 확인)
--       lf_villager_friend_claim : 단계 보상 받기 (점수 확인 + 한 번만)
--
-- 기존 함수(lf_talk_villager·lf_quest_claim·lf_daily_claim 등)는 바꾸지 않는다. 하루 = lf_daily_today().
-- 잠그는 순서는 lf_talk_villager 와 같다: villager_friendship 행 → 가방·도토리.
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only). 한 번만 실행할 것 (check_migrations.sql 로 확인).

-- ───────────── 점수 ─────────────
alter table public.villager_friendship
  add column points integer not null default 0 check (points between 0 and 100000),
  add column talk_day date,
  add column gift_day date;

update public.villager_friendship set points = least(10, visits / 3) where visits >= 3;

-- ───────────── 표 ─────────────
create table public.villager_favorites (
  villager_id text not null check (villager_id ~ '^[a-z0-9_]{1,20}$'),
  item_id text not null check (item_id ~ '^[a-z0-9_]{1,40}$'),
  primary key (villager_id, item_id)
);
insert into public.villager_favorites (villager_id, item_id) values
  ('momo', 'carrot'), ('momo', 'tulip'), ('momo', 'sunflower'), ('momo', 'berry_cake'),
  ('gomdol', 'raspberry_jam'), ('gomdol', 'pumpkin_porridge'), ('gomdol', 'sunflower'), ('gomdol', 'apple_bread'),
  ('yeoul', 'koi'), ('yeoul', 'minnow'), ('yeoul', 'grilled_fish'), ('yeoul', 'apple'),
  ('naru', 'crucian'), ('naru', 'sweetfish'), ('naru', 'fish_soup'), ('naru', 'cosmos'),
  ('bori', 'pinecone'), ('bori', 'mushroom'), ('bori', 'wildflower'), ('bori', 'maple_leaf'),
  ('pogeun', 'peach'), ('pogeun', 'lemon'), ('pogeun', 'apple_bread'), ('pogeun', 'daisy'),
  ('hodu', 'copper_ore'), ('hodu', 'gold_ore'), ('hodu', 'rice_ball'), ('hodu', 'tomato_soup'),
  ('coco', 'clover'), ('coco', 'peach'), ('coco', 'cosmos'), ('coco', 'pumpkin_porridge'),
  ('lulu', 'wildflower'), ('lulu', 'lemonade'), ('lulu', 'carrot'), ('lulu', 'yellow_butterfly'),
  ('mango', 'apple'), ('mango', 'raspberry'), ('mango', 'peach'), ('mango', 'fruit_punch'),
  ('ttukttak', 'branch'), ('ttukttak', 'iron_ore'), ('ttukttak', 'coal'), ('ttukttak', 'mushroom_saute'),
  ('duri', 'berry_cake'), ('duri', 'raspberry'), ('duri', 'cricket'), ('duri', 'firefly');

create table public.villager_friend_events (
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- 'gift:<요청 id>' · 'daily:<날짜>:<주민>' · 'quest:<퀘스트 id>'
  event_key text not null check (char_length(event_key) between 1 and 80),
  village_id uuid not null references public.villages (id) on delete cascade,
  villager_id text not null check (villager_id ~ '^[a-z0-9_]{1,20}$'),
  -- 선물한 물건 (부탁이면 null)
  item_id text check (item_id is null or item_id ~ '^[a-z0-9_]{1,40}$'),
  gain integer not null check (gain between 0 and 100),
  created_at timestamptz not null default now(),
  primary key (user_id, event_key)
);
create index villager_friend_events_gift_idx on public.villager_friend_events (user_id, villager_id, item_id) where item_id is not null;

create table public.villager_friend_rewards (
  user_id uuid not null references public.profiles (id) on delete cascade,
  villager_id text not null check (villager_id ~ '^[a-z0-9_]{1,20}$'),
  level smallint not null check (level between 2 and 5),
  claimed_at timestamptz not null default now(),
  primary key (user_id, villager_id, level)
);

-- 브라우저(anon/authenticated)는 새 표를 읽지도 쓰지도 못한다. 게임 서버(service_role)만
alter table public.villager_favorites enable row level security;
alter table public.villager_friend_events enable row level security;
alter table public.villager_friend_rewards enable row level security;
revoke all on public.villager_favorites, public.villager_friend_events, public.villager_friend_rewards from public, anon, authenticated;
grant all on public.villager_favorites, public.villager_friend_events, public.villager_friend_rewards to service_role;

-- ♥5 칭호 자리 표시 (lf_villager_friend_claim 만 준다)
insert into public.collection_rewards (reward_id, need_count, acorns, coins, sort_order) values
  ('friend_momo', 999, 0, 0, 100), ('friend_gomdol', 999, 0, 0, 100), ('friend_yeoul', 999, 0, 0, 100),
  ('friend_naru', 999, 0, 0, 100), ('friend_bori', 999, 0, 0, 100), ('friend_pogeun', 999, 0, 0, 100),
  ('friend_hodu', 999, 0, 0, 100), ('friend_coco', 999, 0, 0, 100), ('friend_lulu', 999, 0, 0, 100),
  ('friend_mango', 999, 0, 0, 100), ('friend_ttukttak', 999, 0, 0, 100), ('friend_duri', 999, 0, 0, 100)
on conflict (reward_id) do nothing;

-- ───────────── 도우미 (다른 함수 안에서만) ─────────────

-- 점수 → 단계 (= shared 의 FRIEND_LEVELS)
create function public.lf_villager_friend_level(p_points integer) returns integer
language sql immutable set search_path = '' as $$
  select case when p_points >= 200 then 5 when p_points >= 100 then 4 when p_points >= 45 then 3 when p_points >= 15 then 2 else 1 end;
$$;

create function public.lf_villager_friend_json(f public.villager_friendship) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'villagerId', f.villager_id,
    'points', f.points,
    'talkDay', to_char(f.talk_day, 'YYYY-MM-DD'),
    'giftDay', to_char(f.gift_day, 'YYYY-MM-DD'),
    'found', coalesce((
      select jsonb_agg(v.item_id order by v.item_id) from public.villager_favorites v
      where v.villager_id = f.villager_id and exists (
        select 1 from public.villager_friend_events e
        where e.user_id = f.user_id and e.villager_id = f.villager_id and e.item_id = v.item_id)
    ), '[]'::jsonb),
    'claimed', coalesce((
      select jsonb_agg(r.level order by r.level) from public.villager_friend_rewards r
      where r.user_id = f.user_id and r.villager_id = f.villager_id
    ), '[]'::jsonb)
  );
$$;

-- 구성원·주민 확인 후 친밀도 행을 만들고 잠근다. 문제가 있으면 코드, 없으면 null
create function public.lf_villager_friend_lock(p_user uuid, p_village uuid, p_villager text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_village is null or p_villager is null
     or not exists (select 1 from public.villager_favorites where villager_id = p_villager) then
    return 'bad_request';
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return 'not_member';
  end if;
  insert into public.villager_friendship (user_id, village_id, villager_id) values (p_user, p_village, p_villager)
  on conflict do nothing;
  perform 1 from public.villager_friendship
  where user_id = p_user and village_id = p_village and villager_id = p_villager for update;
  return null;
end;
$$;

-- ───────────── 서버가 부르는 함수 ─────────────

create function public.lf_villager_friend_state(p_user uuid, p_village uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(public.lf_villager_friend_json(f) order by f.villager_id), '[]'::jsonb)
  from public.villager_friendship f where f.user_id = p_user and f.village_id = p_village;
$$;

-- 오늘 이 주민과 처음 이야기했으면 +2. 이미 받았으면 gain 0 (오류가 아님)
create function public.lf_villager_friend_talk(p_user uuid, p_village uuid, p_villager text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  why text;
  today date := public.lf_daily_today();
  f public.villager_friendship;
  got integer := 0;
begin
  why := public.lf_villager_friend_lock(p_user, p_village, p_villager);
  if why is not null then
    return jsonb_build_object('ok', false, 'code', why);
  end if;
  update public.villager_friendship set points = least(100000, points + 2), talk_day = today
  where user_id = p_user and village_id = p_village and villager_id = p_villager and (talk_day is null or talk_day < today);
  if found then got := 2; end if;
  select * into f from public.villager_friendship where user_id = p_user and village_id = p_village and villager_id = p_villager;
  return jsonb_build_object('ok', true, 'gain', got, 'friend', public.lf_villager_friend_json(f));
end;
$$;

-- 선물 1개. 반환: {ok, gain, love, duplicate?, friend, progress}
--   또는 {ok:false, code: bad_request | not_giftable | not_member | request_conflict | already_today | no_item}
create function public.lf_villager_friend_gift(p_user uuid, p_village uuid, p_request uuid, p_villager text, p_item text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  why text;
  today date := public.lf_daily_today();
  prev public.villager_friend_events;
  f public.villager_friendship;
  have integer;
  love boolean;
  got integer;
begin
  if p_request is null or p_item is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  -- 돈처럼 쓰거나 아주 귀한 것 (= shared 의 VILLAGER_GIFT_BLOCKED)
  if p_item in ('silver_coin', 'diamond') then
    return jsonb_build_object('ok', false, 'code', 'not_giftable');
  end if;
  why := public.lf_villager_friend_lock(p_user, p_village, p_villager);
  if why is not null then
    return jsonb_build_object('ok', false, 'code', why);
  end if;
  love := exists (select 1 from public.villager_favorites where villager_id = p_villager and item_id = p_item);

  select * into prev from public.villager_friend_events where user_id = p_user and event_key = 'gift:' || p_request::text;
  if found then
    if prev.village_id <> p_village or prev.villager_id <> p_villager or prev.item_id is distinct from p_item then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    select * into f from public.villager_friendship where user_id = p_user and village_id = p_village and villager_id = p_villager;
    return jsonb_build_object('ok', true, 'duplicate', true, 'gain', prev.gain, 'love', love,
                              'friend', public.lf_villager_friend_json(f), 'progress', public.lf_progress_json(p_user));
  end if;

  select * into f from public.villager_friendship where user_id = p_user and village_id = p_village and villager_id = p_villager;
  if f.gift_day is not null and f.gift_day >= today then
    return jsonb_build_object('ok', false, 'code', 'already_today');
  end if;
  select quantity into have from public.inventory_items where user_id = p_user and item_id = p_item for update;
  if coalesce(have, 0) < 1 then
    return jsonb_build_object('ok', false, 'code', 'no_item');
  end if;

  -- 여기부터는 모두 한 트랜잭션: 하나라도 실패하면 함께 취소된다
  if have > 1 then
    update public.inventory_items set quantity = quantity - 1 where user_id = p_user and item_id = p_item;
  else
    delete from public.inventory_items where user_id = p_user and item_id = p_item;
  end if;
  got := case when love then 5 else 2 end;
  insert into public.villager_friend_events (user_id, event_key, village_id, villager_id, item_id, gain)
  values (p_user, 'gift:' || p_request::text, p_village, p_villager, p_item, got);
  update public.villager_friendship set points = least(100000, points + got), gift_day = today
  where user_id = p_user and village_id = p_village and villager_id = p_villager
  returning * into f;
  return jsonb_build_object('ok', true, 'gain', got, 'love', love,
                            'friend', public.lf_villager_friend_json(f), 'progress', public.lf_progress_json(p_user));
end;
$$;

-- 끝낸 부탁 점수. p_quest(이야기 퀘스트 id) 또는 p_day(오늘의 부탁 날짜) 중 하나만 넣는다.
-- 보상까지 받은 부탁인지 여기서 다시 확인한다. 이미 센 부탁이면 gain 0
create function public.lf_villager_friend_quest(p_user uuid, p_village uuid, p_villager text, p_quest text, p_day date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  why text;
  f public.villager_friendship;
  key text;
  got integer;
  done boolean;
begin
  if (p_quest is null) = (p_day is null) then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  why := public.lf_villager_friend_lock(p_user, p_village, p_villager);
  if why is not null then
    return jsonb_build_object('ok', false, 'code', why);
  end if;
  if p_quest is not null then
    key := 'quest:' || p_quest;
    got := 10;
    done := exists (
      select 1 from public.player_quests q join public.quest_defs d on d.quest_id = q.quest_id
      where q.user_id = p_user and q.quest_id = p_quest and q.status = 'completed' and d.giver = p_villager);
  else
    key := 'daily:' || to_char(p_day, 'YYYY-MM-DD') || ':' || p_villager;
    got := 4;
    done := exists (
      select 1 from public.player_daily_quests
      where user_id = p_user and day = p_day and villager_id = p_villager and status = 'completed');
  end if;
  if not done then
    return jsonb_build_object('ok', false, 'code', 'not_completed');
  end if;
  insert into public.villager_friend_events (user_id, event_key, village_id, villager_id, item_id, gain)
  values (p_user, key, p_village, p_villager, null, got)
  on conflict do nothing;
  if found then
    update public.villager_friendship set points = least(100000, points + got)
    where user_id = p_user and village_id = p_village and villager_id = p_villager;
  else
    got := 0;
  end if;
  select * into f from public.villager_friendship where user_id = p_user and village_id = p_village and villager_id = p_villager;
  return jsonb_build_object('ok', true, 'gain', got, 'friend', public.lf_villager_friend_json(f));
end;
$$;

-- 단계 보상 받기. p_reward = {items, currency} 또는 null, p_title = ♥5 칭호 id 또는 null (무엇을 줄지는 서버가 정한다)
-- 반환: {ok, friend, progress} 또는 {ok:false, code: bad_request | not_member | no_progress | not_reached | already}
create function public.lf_villager_friend_claim(
  p_user uuid, p_village uuid, p_villager text, p_level integer, p_reward jsonb, p_title text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  why text;
  f public.villager_friendship;
begin
  if p_level is null or p_level not between 2 and 5
     or coalesce((p_reward ->> 'currency')::integer, 0) not between 0 and 50
     or jsonb_array_length(coalesce(p_reward -> 'items', '[]'::jsonb)) > 3
     or exists (
       select 1 from jsonb_array_elements(coalesce(p_reward -> 'items', '[]'::jsonb)) it
       where coalesce((it ->> 'quantity')::integer, 0) not between 1 and 9 or coalesce(it ->> 'itemId', '') !~ '^[a-z0-9_]{1,40}$')
     or (p_title is not null and (p_level <> 5 or p_title <> 'friend_' || p_villager)) then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  why := public.lf_villager_friend_lock(p_user, p_village, p_villager);
  if why is not null then
    return jsonb_build_object('ok', false, 'code', why);
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;
  select * into f from public.villager_friendship where user_id = p_user and village_id = p_village and villager_id = p_villager;
  if public.lf_villager_friend_level(f.points) < p_level then
    return jsonb_build_object('ok', false, 'code', 'not_reached');
  end if;
  insert into public.villager_friend_rewards (user_id, villager_id, level) values (p_user, p_villager, p_level)
  on conflict do nothing;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'already');
  end if;
  if p_reward is not null then
    perform public.lf_grant_reward(p_user, p_reward);
  end if;
  if p_title is not null then
    insert into public.collection_reward_claims (user_id, reward_id) values (p_user, p_title) on conflict do nothing;
    -- 칭호를 달지 않은 사람은 바로 단다 (다른 칭호와 같음)
    update public.player_progress set active_title = p_title, updated_at = now()
    where user_id = p_user and active_title is null;
  end if;
  return jsonb_build_object('ok', true, 'friend', public.lf_villager_friend_json(f), 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 실행 권한: 게임 서버만 ─────────────
revoke all on function public.lf_villager_friend_level(integer) from public, anon, authenticated;
revoke all on function public.lf_villager_friend_json(public.villager_friendship) from public, anon, authenticated;
revoke all on function public.lf_villager_friend_lock(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.lf_villager_friend_state(uuid, uuid) from public, anon, authenticated;
revoke all on function public.lf_villager_friend_talk(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.lf_villager_friend_gift(uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.lf_villager_friend_quest(uuid, uuid, text, text, date) from public, anon, authenticated;
revoke all on function public.lf_villager_friend_claim(uuid, uuid, text, integer, jsonb, text) from public, anon, authenticated;
grant execute on function public.lf_villager_friend_state(uuid, uuid) to service_role;
grant execute on function public.lf_villager_friend_talk(uuid, uuid, text) to service_role;
grant execute on function public.lf_villager_friend_gift(uuid, uuid, uuid, text, text) to service_role;
grant execute on function public.lf_villager_friend_quest(uuid, uuid, text, text, date) to service_role;
grant execute on function public.lf_villager_friend_claim(uuid, uuid, text, integer, jsonb, text) to service_role;
