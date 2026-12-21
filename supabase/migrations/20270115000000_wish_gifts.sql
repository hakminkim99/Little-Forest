-- 업데이트 24-C: 분수 선물 (다이아 5% · 아무 아이템 45% · 꽝 50%) · 쿨타임 1분
--
--   · wish_gift_items : "아무 아이템" 표 (shared/src/data/wish.ts 의 WISH_GIFT_ITEMS 와 같아야 한다 — 테스트로 확인).
--       item_id 'acorn' = 도토리 묶음 (화폐로 지급).
--   · wish_events : gift_kind 에 'item'·'diamond' 를 더하고, 지급한 보상(reward jsonb)을 남긴다 (기존 행·기존 함수는 그대로 유효).
--   · lf_throw_coin2 : 은색 동전 1개 차감 + 선물 지급을 한 트랜잭션으로. 선물은 게임 서버가 굴려서 넘기고, 여기서는
--       표 안인지·개수가 범위 안인지·다이아는 1개만인지 다시 확인한다. 같은 사건 id 는 한 번만.
--       서버를 다시 켜도 분당 한 번이 지켜지도록 최근 58초 안에 던진 기록이 있으면 'cooldown' 으로 거절한다
--       (게임 서버는 정확히 60초를 지키고, 서버·DB 시계 차이를 감안해 DB 는 2초 짧게 — shared WISH.dbCooldownMs).
--   · lf_throw_coin2_tracked : lf_throw_coin_tracked 처럼, 진짜로 던졌을 때만 같은 트랜잭션에서 퀘스트('wish')를 센다.
--
-- 기존 함수 lf_throw_coin · lf_throw_coin_tracked 의 입력·반환은 바꾸지 않는다 (DB 에 그대로 남는다). forward-only.
-- 같은 스크립트를 두 번 실행해도 결과가 같다.

-- ───────────── 선물 표 ─────────────
create table if not exists public.wish_gift_items (
  item_id text primary key,
  min_qty integer not null check (min_qty between 1 and 99),
  max_qty integer not null check (max_qty between 1 and 99),
  check (min_qty <= max_qty)
);
alter table public.wish_gift_items enable row level security;
revoke all on public.wish_gift_items from public, anon, authenticated;
grant all on public.wish_gift_items to service_role;

insert into public.wish_gift_items (item_id, min_qty, max_qty) values
  ('apple', 1, 3),
  ('raspberry', 1, 3),
  ('peach', 1, 2),
  ('lemon', 1, 2),
  ('mushroom', 1, 3),
  ('branch', 1, 3),
  ('pinecone', 1, 2),
  ('shell', 1, 2),
  ('clover', 1, 1),
  ('minnow', 1, 2),
  ('crucian', 1, 1),
  ('ladybug', 1, 1),
  ('caterpillar', 1, 1),
  ('stone', 1, 3),
  ('coal', 1, 3),
  ('copper_ore', 1, 2),
  ('iron_ore', 1, 2),
  ('acorn', 3, 8)
on conflict (item_id) do update set min_qty = excluded.min_qty, max_qty = excluded.max_qty;

-- ───────────── 던지기 기록 넓히기 ─────────────
-- (기존 열 제한은 Postgres 가 붙인 기본 이름 <표>_<열>_check)
alter table public.wish_events drop constraint if exists wish_events_gift_kind_check;
alter table public.wish_events add constraint wish_events_gift_kind_check
  check (gift_kind in ('none', 'acorn', 'clover', 'item', 'diamond'));
alter table public.wish_events add column if not exists reward jsonb;
-- 쿨타임 확인용 (이 사람의 최근 기록)
create index if not exists wish_events_user_created_idx on public.wish_events (user_id, created_at desc);

-- ───────────── 동전 던지기 2 ─────────────
-- p_reward: {items:[{itemId, quantity}], currency} — 꽝은 null 또는 빈 보상
-- 반환: {ok, gift:{kind}, reward, newEntries, progress} / {ok:false, code: bad_request|not_member|cooldown|no_coin (+retryInMs)}
create or replace function public.lf_throw_coin2(p_user uuid, p_village uuid, p_event uuid, p_reward jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  items jsonb := coalesce(p_reward -> 'items', '[]'::jsonb);
  cur integer;
  n_items integer;
  item text;
  qty integer;
  kind text;
  rule public.wish_gift_items;
  reward jsonb;
  have integer;
  prev public.wish_events;
  last_at timestamptz;
  fresh jsonb := '[]'::jsonb;
begin
  if p_user is null or p_village is null or p_event is null
     or (p_reward is not null and jsonb_typeof(p_reward) <> 'object')
     or jsonb_typeof(items) <> 'array' then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  begin
    cur := coalesce((p_reward ->> 'currency')::integer, 0);
  exception when others then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end;
  n_items := jsonb_array_length(items);

  -- 선물 종류 확인 (꽝 · 다이아 1개 · 표 안 아이템 1종 · 도토리 묶음 중 하나만)
  if n_items = 0 and cur = 0 then
    kind := 'none';
    reward := null;
  elsif n_items = 0 then
    select * into rule from public.wish_gift_items where item_id = 'acorn';
    if rule.item_id is null or cur not between rule.min_qty and rule.max_qty then
      return jsonb_build_object('ok', false, 'code', 'bad_request');
    end if;
    kind := 'acorn';
    reward := jsonb_build_object('items', '[]'::jsonb, 'currency', cur);
  elsif n_items = 1 and cur = 0 then
    item := items -> 0 ->> 'itemId';
    begin
      qty := (items -> 0 ->> 'quantity')::integer;
    exception when others then
      return jsonb_build_object('ok', false, 'code', 'bad_request');
    end;
    if item is null or qty is null then
      return jsonb_build_object('ok', false, 'code', 'bad_request');
    end if;
    if item = 'diamond' then
      if qty <> 1 then
        return jsonb_build_object('ok', false, 'code', 'bad_request');
      end if;
      kind := 'diamond';
    else
      select * into rule from public.wish_gift_items where item_id = item and item_id <> 'acorn';
      if rule.item_id is null or qty not between rule.min_qty and rule.max_qty then
        return jsonb_build_object('ok', false, 'code', 'bad_request');
      end if;
      kind := 'item';
    end if;
    reward := jsonb_build_object('items', jsonb_build_array(jsonb_build_object('itemId', item, 'quantity', qty)), 'currency', 0);
  else
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;

  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;

  -- 같은 사건은 한 번만: 이미 처리한 사건이면 다시 차감·지급하지 않고 앞 결과와 지금 진행 상태만 돌려준다
  select * into prev from public.wish_events where user_id = p_user and event_id = p_event;
  if prev.event_id is not null then
    return jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'gift', jsonb_build_object('kind', prev.gift_kind, 'amount', prev.gift_acorns),
      'reward', prev.reward,
      'newEntries', '[]'::jsonb,
      'progress', public.lf_progress_json(p_user)
    );
  end if;

  -- 동전 줄을 잠가 같은 사람의 던지기를 줄 세운다 (동시에 두 번 → 둘째는 앞 기록을 보고 cooldown)
  select quantity into have from public.inventory_items where user_id = p_user and item_id = 'silver_coin' for update;

  -- 쿨타임: 최근 58초 안에 던진 기록 (예전 함수 기록 포함)
  select max(created_at) into last_at from public.wish_events where user_id = p_user;
  if last_at is not null and last_at > now() - interval '58 seconds' then
    return jsonb_build_object(
      'ok', false,
      'code', 'cooldown',
      'retryInMs', greatest(1, ceil(extract(epoch from (last_at + interval '58 seconds' - now())) * 1000)::integer)
    );
  end if;

  if coalesce(have, 0) < 1 then
    return jsonb_build_object('ok', false, 'code', 'no_coin');
  end if;

  insert into public.wish_events (user_id, event_id, village_id, gift_kind, gift_acorns, reward)
  values (p_user, p_event, p_village, kind, case when kind = 'acorn' then cur else 0 end, reward)
  on conflict (user_id, event_id) do nothing;
  if not found then
    -- 같은 사건을 다른 트랜잭션이 막 처리했다 (드문 경우) — 아무것도 바꾸지 않는다
    return jsonb_build_object('ok', true, 'duplicate', true, 'gift', jsonb_build_object('kind', kind, 'amount', 0), 'reward', reward,
      'newEntries', '[]'::jsonb, 'progress', public.lf_progress_json(p_user));
  end if;

  if have = 1 then
    delete from public.inventory_items where user_id = p_user and item_id = 'silver_coin';
  else
    update public.inventory_items set quantity = quantity - 1 where user_id = p_user and item_id = 'silver_coin';
  end if;
  if reward is not null then
    fresh := public.lf_grant_reward(p_user, reward);
  end if;

  -- 중복·쿨타임 확인은 길어야 1분이라 하루 지난 기록은 정리한다 (이 사람 것만)
  delete from public.wish_events where user_id = p_user and created_at < now() - interval '1 day';
  return jsonb_build_object(
    'ok', true,
    'gift', jsonb_build_object('kind', kind, 'amount', case when kind = 'acorn' then cur else 0 end),
    'reward', reward,
    'newEntries', fresh,
    'progress', public.lf_progress_json(p_user)
  );
end;
$$;

-- ───────────── 동전 던지기 2 + 퀘스트 기록 (한 트랜잭션) ─────────────
-- 실제로 동전이 줄어든 던지기만 센다 (duplicate 는 세지 않음). 사건 id = 던지기 사건 id
create or replace function public.lf_throw_coin2_tracked(p_user uuid, p_village uuid, p_event uuid, p_reward jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  q jsonb;
begin
  r := public.lf_throw_coin2(p_user, p_village, p_event, p_reward);
  if coalesce((r ->> 'ok')::boolean, false) and not coalesce((r ->> 'duplicate')::boolean, false) then
    q := public.lf_quest_record(p_user, p_event, 'wish', jsonb_build_array(jsonb_build_object('itemId', 'silver_coin', 'quantity', 1)));
    if q is not null then
      r := r || jsonb_build_object('quest', q);
    end if;
  end if;
  return r;
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)만. 브라우저는 부를 수 없다 ─────────────
revoke all on function
  public.lf_throw_coin2(uuid, uuid, uuid, jsonb),
  public.lf_throw_coin2_tracked(uuid, uuid, uuid, jsonb)
from public, anon, authenticated;
grant execute on function
  public.lf_throw_coin2(uuid, uuid, uuid, jsonb),
  public.lf_throw_coin2_tracked(uuid, uuid, uuid, jsonb)
to service_role;
