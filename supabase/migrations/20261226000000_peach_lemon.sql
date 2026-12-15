-- 업데이트 8-4: 복숭아 🍑 와 레몬 🍋 — 포근이 잡화점(은색 동전)과 먹기
--
--   · coin_shop_products : 은색 동전으로 사는 물건 (shared/src/data/shop.ts 의 COIN_SHOP_PRICES 와 같아야 한다 — 테스트로 확인).
--       도토리 상품표(shop_products)와 섞지 않는다.
--   · coin_shop_trades : 잡화 구매 기록 (같은 요청 id 는 한 번만). 도토리 거래 기록(shop_trades)과 따로.
--   · lf_coin_shop_buy : 상품·수량 확인 → silver_coin 잠금·확인 → 차감 → 가방에 넣기 → 기록 (한 트랜잭션)
--       퀘스트 진행도(lf_quest_record)는 부르지 않는다 → 가구 구매 퀘스트("새로운 가구 들이기")와 섞이지 않는다.
--   · consumable_uses + lf_use_consumable : 복숭아·레몬 1개 먹기 (같은 요청 id 는 한 번만).
--       회복량(HP 40 / MP 25)과 "이미 가득" 확인은 게임 서버가 한다 — HP·MP 는 DB 에 저장하지 않는다.
--
-- 텃밭은 DB 를 바꾸지 않는다: lf_garden_plant(…, p_seed, p_flower) 가 이미 씨앗·작물 id 를 받는다.
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only). 기존 함수의 입력·반환 형식도 바꾸지 않는다.

-- ───────────── 잡화 상품표 ─────────────
create table public.coin_shop_products (
  product_id text primary key check (product_id ~ '^[a-z0-9_]{1,40}$'),
  unit_price integer not null check (unit_price between 1 and 9999)
);

alter table public.coin_shop_products enable row level security;
revoke all on public.coin_shop_products from public, anon, authenticated;
grant all on public.coin_shop_products to service_role;

insert into public.coin_shop_products (product_id, unit_price) values
  ('peach', 3),
  ('lemon', 3),
  ('peach_seed', 2),
  ('lemon_seed', 2)
on conflict (product_id) do update set unit_price = excluded.unit_price;

-- ───────────── 잡화 구매 기록 ─────────────
create table public.coin_shop_trades (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  village_id uuid not null references public.villages (id) on delete cascade,
  product_id text not null check (product_id ~ '^[a-z0-9_]{1,40}$'),
  quantity integer not null check (quantity between 1 and 10),
  unit_price integer not null check (unit_price between 1 and 9999),
  total integer not null check (total between 1 and 99990),
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);

alter table public.coin_shop_trades enable row level security;
revoke all on public.coin_shop_trades from public, anon, authenticated;
grant all on public.coin_shop_trades to service_role;

-- ───────────── 먹기 기록 ─────────────
create table public.consumable_uses (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  item_id text not null check (item_id in ('peach', 'lemon')),
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);

alter table public.consumable_uses enable row level security;
revoke all on public.consumable_uses from public, anon, authenticated;
grant all on public.consumable_uses to service_role;

-- ───────────── 함수 ─────────────

create function public.lf_coin_shop_trade_json(t public.coin_shop_trades, p_duplicate boolean) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'requestId', t.request_id,
    'type', 'coin',
    'productId', t.product_id,
    'quantity', t.quantity,
    'unitPrice', t.unit_price,
    'total', t.total,
    'duplicate', p_duplicate
  );
$$;

-- 반환: {ok, trade: {requestId, type:'coin', productId, quantity, unitPrice, total, duplicate}, newEntries, progress}
--   또는 {ok:false, code: bad_request | not_member | no_progress | request_conflict | not_for_sale | bad_quantity | not_enough_coins | bag_full}
create function public.lf_coin_shop_buy(
  p_user uuid, p_village uuid, p_request uuid, p_item text, p_quantity integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.coin_shop_trades;
  price integer;
  cost integer;
  coins integer;
  owned integer;
  fresh jsonb;
  t public.coin_shop_trades;
begin
  if p_user is null or p_village is null or p_request is null or p_item is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;

  -- 같은 사람의 잡화 구매는 진행도 행을 잠가 차례로 (같은 요청이 동시에 와도 한 번만)
  perform 1 from public.player_progress where user_id = p_user for update;

  -- 같은 요청이면 앞 결과 (다른 내용이면 거절)
  select * into prev from public.coin_shop_trades where user_id = p_user and request_id = p_request;
  if found then
    if prev.product_id <> p_item or prev.quantity <> p_quantity then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'trade', public.lf_coin_shop_trade_json(prev, true),
      'newEntries', '[]'::jsonb, 'progress', public.lf_progress_json(p_user));
  end if;

  select unit_price into price from public.coin_shop_products where product_id = p_item;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_for_sale');
  end if;
  if p_quantity is null or p_quantity not between 1 and 10 then
    return jsonb_build_object('ok', false, 'code', 'bad_quantity');
  end if;
  cost := price * p_quantity;

  -- 동전을 잠그고 확인
  select quantity into coins from public.inventory_items where user_id = p_user and item_id = 'silver_coin' for update;
  if coalesce(coins, 0) < cost then
    return jsonb_build_object('ok', false, 'code', 'not_enough_coins');
  end if;
  -- 가방 한도(종류마다 9999)를 넘으면 통째로 거절 (잘라서 없애지 않는다)
  select quantity into owned from public.inventory_items where user_id = p_user and item_id = p_item for update;
  if coalesce(owned, 0) + p_quantity > 9999 then
    return jsonb_build_object('ok', false, 'code', 'bag_full');
  end if;

  -- 차감 (0 이 되면 가방에서 지운다) → 가방·도감에 넣기 → 기록
  if coins > cost then
    update public.inventory_items set quantity = quantity - cost where user_id = p_user and item_id = 'silver_coin';
  else
    delete from public.inventory_items where user_id = p_user and item_id = 'silver_coin';
  end if;
  fresh := public.lf_grant_reward(p_user, jsonb_build_object('items', jsonb_build_array(jsonb_build_object('itemId', p_item, 'quantity', p_quantity)), 'currency', 0));
  insert into public.coin_shop_trades (user_id, request_id, village_id, product_id, quantity, unit_price, total)
  values (p_user, p_request, p_village, p_item, p_quantity, price, cost)
  returning * into t;

  return jsonb_build_object('ok', true, 'trade', public.lf_coin_shop_trade_json(t, false),
    'newEntries', fresh, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- 반환: {ok, duplicate?, itemId, progress} 또는 {ok:false, code: bad_request | not_consumable | request_conflict | no_item}
create function public.lf_use_consumable(p_user uuid, p_request uuid, p_item text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.consumable_uses;
  have integer;
begin
  if p_user is null or p_request is null or p_item is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if p_item not in ('peach', 'lemon') then
    return jsonb_build_object('ok', false, 'code', 'not_consumable');
  end if;

  -- 가방 행을 잠근다 (같은 사람이 같은 과일을 동시에 먹어도 차례로)
  select quantity into have from public.inventory_items where user_id = p_user and item_id = p_item for update;

  select * into prev from public.consumable_uses where user_id = p_user and request_id = p_request;
  if found then
    if prev.item_id <> p_item then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'itemId', prev.item_id, 'progress', public.lf_progress_json(p_user));
  end if;

  if coalesce(have, 0) < 1 then
    return jsonb_build_object('ok', false, 'code', 'no_item');
  end if;
  if have > 1 then
    update public.inventory_items set quantity = quantity - 1 where user_id = p_user and item_id = p_item;
  else
    delete from public.inventory_items where user_id = p_user and item_id = p_item;
  end if;
  insert into public.consumable_uses (user_id, request_id, item_id) values (p_user, p_request, p_item);

  return jsonb_build_object('ok', true, 'itemId', p_item, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- 실행 권한: 게임 서버(service_role)는 사기·먹기 두 함수만. 도우미는 아무도 직접 부를 수 없다 (브라우저 역할은 전부 불가)
revoke all on function
  public.lf_coin_shop_trade_json(public.coin_shop_trades, boolean),
  public.lf_coin_shop_buy(uuid, uuid, uuid, text, integer),
  public.lf_use_consumable(uuid, uuid, text)
from public, anon, authenticated, service_role;
grant execute on function public.lf_coin_shop_buy(uuid, uuid, uuid, text, integer) to service_role;
grant execute on function public.lf_use_consumable(uuid, uuid, text) to service_role;
