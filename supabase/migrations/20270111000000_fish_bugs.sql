-- 업데이트 22-C: 계절 물고기 · 곤충 도감
--
--  · 물고기: 연못·강·바다에서 계절·시간·날씨에 따라 다른 물고기 (어떤 물고기인지는 게임 서버가 서버 시각으로 정한다).
--            저장은 지금처럼 lf_grant_catch_tracked — 이 파일은 낚시 함수를 바꾸지 않는다. 물고기는 예전처럼 팔지 않는다.
--  · bug_kinds        : 잡을 수 있는 곤충 10종 (shared/src/data/bugs.ts 의 BUG_DEFS 와 같다 — 테스트로 확인)
--  · bug_catch_events : 곤충 잡기 사건 기록 (사건 id 는 게임 서버가 만든다 — 같은 사건이 다시 와도 한 번만 준다)
--  · lf_bug_catch     : 구성원·곤충 확인 → 사건 한 번만 → 곤충 1마리를 가방·도감에 (한 트랜잭션)
--  · 표 데이터: 곤충 판매가(shop_products) · 도감 보상 곤충 친구(bug_friend)·바다 낚시꾼(sea_angler) ·
--              전설(forest_legend) 79종. 연못의 친구(pond_friend)는 처음 3종 그대로, 이미 받은 칭호(collection_reward_claims)도 그대로.
--
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only). 운영 DB 순서: 이 파일을 먼저 실행한 뒤 코드를 배포한다.
-- 두 번 실행하면 create table 에서 멈춘다 — 한 번만 실행할 것.

-- ───────────── 표 ─────────────

create table public.bug_kinds (
  bug_id text primary key check (bug_id ~ '^[a-z0-9_]{1,40}$')
);

create table public.bug_catch_events (
  event_id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  bug_id text not null references public.bug_kinds (bug_id),
  caught_at timestamptz not null default now()
);
create index bug_catch_events_user_idx on public.bug_catch_events (user_id, caught_at);

alter table public.bug_kinds enable row level security;
alter table public.bug_catch_events enable row level security;
revoke all on public.bug_kinds, public.bug_catch_events from public, anon, authenticated;
grant all on public.bug_kinds, public.bug_catch_events to service_role;

insert into public.bug_kinds (bug_id) values
  ('yellow_butterfly'), ('ladybug'), ('honeybee'), ('caterpillar'), ('cicada'),
  ('rhino_beetle'), ('firefly'), ('dragonfly'), ('cricket'), ('snow_moth');

-- ───────────── 곤충 잡기 ─────────────

-- 반환: { ok, newEntries, progress } · 같은 사건 다시 → { ok, duplicate: true, newEntries: [], progress } (아무것도 안 바뀜)
-- 실패: not_member · unknown_bug · bad_request
create or replace function public.lf_bug_catch(p_user uuid, p_village uuid, p_event uuid, p_bug text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  fresh jsonb;
begin
  if p_user is null or p_event is null or p_bug is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  if not exists (select 1 from public.bug_kinds where bug_id = p_bug) then
    return jsonb_build_object('ok', false, 'code', 'unknown_bug');
  end if;
  insert into public.bug_catch_events (event_id, user_id, bug_id) values (p_event, p_user, p_bug)
  on conflict (event_id) do nothing;
  if not found then
    return jsonb_build_object('ok', true, 'duplicate', true, 'newEntries', '[]'::jsonb, 'progress', public.lf_progress_json(p_user));
  end if;
  fresh := public.lf_grant_reward(p_user, jsonb_build_object('currency', 0, 'items', jsonb_build_array(jsonb_build_object('itemId', p_bug, 'quantity', 1))));
  return jsonb_build_object('ok', true, 'newEntries', fresh, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 표 데이터 ─────────────

-- 곤충 판매가 (SELL_PRICES 와 같다. 드물수록 비싸게)
insert into public.shop_products (product_id, trade_type, unit_price) values
  ('yellow_butterfly', 'sell', 5),
  ('ladybug', 'sell', 5),
  ('honeybee', 'sell', 6),
  ('caterpillar', 'sell', 5),
  ('cicada', 'sell', 8),
  ('rhino_beetle', 'sell', 25),
  ('firefly', 'sell', 15),
  ('dragonfly', 'sell', 8),
  ('cricket', 'sell', 6),
  ('snow_moth', 'sell', 18)
on conflict (product_id) do update set trade_type = excluded.trade_type, unit_price = excluded.unit_price;

-- 도감 보상 순서 정리 (정렬 값만 바꾼다): …forest_chef(8) → bug_friend(9) → sea_angler(10) → forest_legend(11) → 특별 칭호(90)
update public.collection_rewards set sort_order = 90 where reward_id = 'hide_seek_dreamer';
update public.collection_rewards set sort_order = 11 where reward_id = 'forest_legend';

insert into public.collection_rewards (reward_id, need_count, acorns, coins, sort_order) values
  ('bug_friend', 10, 100, 5, 9),
  ('sea_angler', 5, 80, 3, 10);

insert into public.collection_reward_items (reward_id, item_id) values
  ('bug_friend', 'yellow_butterfly'), ('bug_friend', 'ladybug'), ('bug_friend', 'honeybee'), ('bug_friend', 'caterpillar'), ('bug_friend', 'cicada'),
  ('bug_friend', 'rhino_beetle'), ('bug_friend', 'firefly'), ('bug_friend', 'dragonfly'), ('bug_friend', 'cricket'), ('bug_friend', 'snow_moth'),
  ('sea_angler', 'mackerel'), ('sea_angler', 'horse_mackerel'), ('sea_angler', 'pufferfish'), ('sea_angler', 'squid'), ('sea_angler', 'rainbow_fish'),
  -- 전설: 도감 전부 (물고기 11 · 곤충 10 더해 79종). 이미 받은 사람의 칭호는 그대로
  ('forest_legend', 'freshwater_shrimp'), ('forest_legend', 'goldfish'), ('forest_legend', 'pale_chub'), ('forest_legend', 'mandarin_fish'),
  ('forest_legend', 'sweetfish'), ('forest_legend', 'smelt'), ('forest_legend', 'mackerel'), ('forest_legend', 'horse_mackerel'),
  ('forest_legend', 'pufferfish'), ('forest_legend', 'squid'), ('forest_legend', 'rainbow_fish'),
  ('forest_legend', 'yellow_butterfly'), ('forest_legend', 'ladybug'), ('forest_legend', 'honeybee'), ('forest_legend', 'caterpillar'), ('forest_legend', 'cicada'),
  ('forest_legend', 'rhino_beetle'), ('forest_legend', 'firefly'), ('forest_legend', 'dragonfly'), ('forest_legend', 'cricket'), ('forest_legend', 'snow_moth');
update public.collection_rewards set need_count = 79 where reward_id = 'forest_legend';

-- ───────────── 실행 권한: 게임 서버(service_role)만 ─────────────

revoke all on function public.lf_bug_catch(uuid, uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.lf_bug_catch(uuid, uuid, uuid, text) to service_role;
