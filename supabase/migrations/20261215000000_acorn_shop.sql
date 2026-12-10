-- LITTLE FOREST Stage 5-3: 포근이의 도토리 상점 (채집물 판매 · 개인 집 가구 구매)
--
--  · shop_products : 상품표 (상품 id → 거래 종류·개당 가격). shared/src/data/shop.ts 와 같아야 한다 (테스트로 확인).
--                    가격은 이 표에서만 읽는다 — 게임 서버도 클라이언트도 가격을 넘기지 않는다.
--  · shop_trades   : 성공한 거래 기록 (사용자별 요청 id 로 한 번만). 같은 요청 id 가 다시 오면 기록된 결과만 돌려주고
--                    도토리·아이템·보관함은 두 번째로 바꾸지 않는다. Stage 5-4 퀘스트가 읽을 "실제로 성공한 거래" 기록이기도 하다.
--  · lf_shop_sell  : 채집물 판매 — 아이템 잠금·확인 → 차감 → 도토리 증가 → 기록 (한 트랜잭션, 실패하면 전부 취소)
--  · lf_shop_buy   : 가구 구매 — 도토리 잠금·확인 → 보관함(owned_furniture, 최대 999) 증가 → 차감 → 기록 (한 트랜잭션)
--
-- 기존 도토리(player_progress.currency)·가방(inventory_items)·가구 보관함(owned_furniture)을 그대로 쓴다. 새 잔액 표는 없다.
-- p_user 는 게임 서버가 JWT 로 검증한 사용자 id 만 넣는다. 함수는 게임 서버(service_role)만 부를 수 있다.
-- 기존 마이그레이션 파일은 고치지 않는다 (forward-only).

-- ───────────── 상품표 ─────────────

create table public.shop_products (
  product_id text primary key check (product_id ~ '^[A-Za-z0-9_]{1,40}$'),
  trade_type text not null check (trade_type in ('sell', 'buy')),
  unit_price integer not null check (unit_price between 1 and 1000)
);

insert into public.shop_products (product_id, trade_type, unit_price) values
  -- 포근이가 사 주는 채집물
  ('wildflower', 'sell', 3),
  ('mushroom', 'sell', 5),
  ('branch', 'sell', 2),
  -- 개인 집 가구 (owned_furniture.kind 와 같은 이름)
  ('rug', 'buy', 25),
  ('plant', 'buy', 30),
  ('floorLamp', 'buy', 35),
  ('nightstand', 'buy', 40),
  ('chair', 'buy', 45),
  ('coffeeTable', 'buy', 55),
  ('bookshelf', 'buy', 70),
  ('desk', 'buy', 70),
  ('diningTable', 'buy', 75),
  ('kitchenShelf', 'buy', 85),
  ('wardrobe', 'buy', 95),
  ('sofa', 'buy', 100),
  ('bed', 'buy', 120);

-- ───────────── 거래 기록 ─────────────

create table public.shop_trades (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  village_id uuid not null references public.villages (id) on delete cascade,
  trade_type text not null check (trade_type in ('sell', 'buy')),
  product_id text not null references public.shop_products (product_id),
  quantity integer not null check (quantity between 1 and 99),
  unit_price integer not null check (unit_price between 1 and 1000),
  total integer not null check (total = unit_price * quantity),
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);
create index shop_trades_user_time_idx on public.shop_trades (user_id, created_at);

-- 브라우저(anon·authenticated)는 상품표·거래 기록을 읽지도 쓰지도 못한다. 게임 서버만.
alter table public.shop_products enable row level security;
alter table public.shop_trades enable row level security;
revoke all on public.shop_products, public.shop_trades from public, anon, authenticated;
grant all on public.shop_products, public.shop_trades to service_role;

-- ───────────── 도우미 (직접 부를 수 없음) ─────────────

create function public.lf_shop_trade_json(t public.shop_trades, p_duplicate boolean) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'requestId', t.request_id,
    'type', t.trade_type,
    'productId', t.product_id,
    'quantity', t.quantity,
    'unitPrice', t.unit_price,
    'total', t.total,
    'duplicate', p_duplicate
  );
$$;

-- 이미 기록된 요청: 같은 내용이면 그 결과를 그대로 (아무것도 바꾸지 않음), 다른 내용이면 거절
create function public.lf_shop_replay(
  p_user uuid, p_request uuid, p_type text, p_product text, p_quantity integer
) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  t public.shop_trades;
begin
  select * into t from public.shop_trades where user_id = p_user and request_id = p_request;
  if not found then
    return null;
  end if;
  if t.trade_type is distinct from p_type or t.product_id is distinct from p_product or t.quantity is distinct from p_quantity then
    return jsonb_build_object('ok', false, 'code', 'request_conflict');
  end if;
  return jsonb_build_object('ok', true, 'trade', public.lf_shop_trade_json(t, true), 'progress', public.lf_progress_json(p_user))
         || case when t.trade_type = 'buy' then jsonb_build_object('storage', public.lf_home_storage_json(p_user)) else '{}'::jsonb end;
end;
$$;

-- 공통 입력 검사 (통과하면 null, 아니면 실패 결과)
create function public.lf_shop_check(p_user uuid, p_village uuid, p_request uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  if p_user is null or p_village is null or p_request is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;
  return null;
end;
$$;

-- ───────────── 게임 서버용: 채집물 판매 ─────────────

create function public.lf_shop_sell(
  p_user uuid, p_village uuid, p_request uuid, p_item text, p_quantity integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  bad jsonb;
  price integer;
  have integer;
  t public.shop_trades;
begin
  bad := public.lf_shop_check(p_user, p_village, p_request);
  if bad is not null then
    return bad;
  end if;
  -- 이미 처리된 요청 id 면 기록된 결과만 (두 번째로 바꾸지 않는다)
  bad := public.lf_shop_replay(p_user, p_request, 'sell', p_item, p_quantity);
  if bad is not null then
    return bad;
  end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 99 then
    return jsonb_build_object('ok', false, 'code', 'bad_quantity');
  end if;
  select unit_price into price from public.shop_products where product_id = p_item and trade_type = 'sell';
  if price is null then
    return jsonb_build_object('ok', false, 'code', 'not_for_sale');
  end if;

  -- 아래는 한 덩어리: 하나라도 실패하면 이 블록의 변경(기록·아이템·도토리)이 모두 취소된다
  begin
    -- 요청 id 를 먼저 차지한다. 같은 요청이 동시에 오면 뒤의 것은 앞의 것이 끝날 때까지 기다렸다가 "이미 있음"이 된다
    insert into public.shop_trades (user_id, request_id, village_id, trade_type, product_id, quantity, unit_price, total)
    values (p_user, p_request, p_village, 'sell', p_item, p_quantity, price, price * p_quantity)
    on conflict (user_id, request_id) do nothing;
    if not found then
      return public.lf_shop_replay(p_user, p_request, 'sell', p_item, p_quantity);
    end if;

    select quantity into have from public.inventory_items where user_id = p_user and item_id = p_item for update;
    if coalesce(have, 0) < p_quantity then
      raise exception using errcode = 'P0001', message = 'not_enough_items';
    end if;
    if have = p_quantity then
      delete from public.inventory_items where user_id = p_user and item_id = p_item;
    else
      update public.inventory_items set quantity = quantity - p_quantity where user_id = p_user and item_id = p_item;
    end if;
    update public.player_progress set currency = currency + price * p_quantity, updated_at = now() where user_id = p_user;
  exception
    when sqlstate 'P0001' then
      return jsonb_build_object('ok', false, 'code', sqlerrm);
    when check_violation then
      return jsonb_build_object('ok', false, 'code', 'currency_full');
  end;

  select * into t from public.shop_trades where user_id = p_user and request_id = p_request;
  return jsonb_build_object('ok', true, 'trade', public.lf_shop_trade_json(t, false), 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 게임 서버용: 가구 구매 ─────────────

create function public.lf_shop_buy(
  p_user uuid, p_village uuid, p_request uuid, p_kind text, p_quantity integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  bad jsonb;
  price integer;
  balance integer;
  owned integer;
  t public.shop_trades;
begin
  bad := public.lf_shop_check(p_user, p_village, p_request);
  if bad is not null then
    return bad;
  end if;
  bad := public.lf_shop_replay(p_user, p_request, 'buy', p_kind, p_quantity);
  if bad is not null then
    return bad;
  end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 10 then
    return jsonb_build_object('ok', false, 'code', 'bad_quantity');
  end if;
  select unit_price into price from public.shop_products where product_id = p_kind and trade_type = 'buy';
  if price is null then
    return jsonb_build_object('ok', false, 'code', 'not_for_sale');
  end if;

  begin
    insert into public.shop_trades (user_id, request_id, village_id, trade_type, product_id, quantity, unit_price, total)
    values (p_user, p_request, p_village, 'buy', p_kind, p_quantity, price, price * p_quantity)
    on conflict (user_id, request_id) do nothing;
    if not found then
      return public.lf_shop_replay(p_user, p_request, 'buy', p_kind, p_quantity);
    end if;

    -- 도토리를 먼저 잠근다 (같은 사람의 다른 거래·채집 보상과 순서대로)
    select currency into balance from public.player_progress where user_id = p_user for update;
    if balance < price * p_quantity then
      raise exception using errcode = 'P0001', message = 'not_enough_currency';
    end if;
    select quantity into owned from public.owned_furniture where user_id = p_user and kind = p_kind for update;
    if coalesce(owned, 0) + p_quantity > 999 then
      raise exception using errcode = 'P0001', message = 'storage_full';
    end if;
    insert into public.owned_furniture (user_id, kind, quantity) values (p_user, p_kind, p_quantity)
    on conflict (user_id, kind) do update
      set quantity = public.owned_furniture.quantity + excluded.quantity, updated_at = now();
    update public.player_progress set currency = currency - price * p_quantity, updated_at = now() where user_id = p_user;
  exception
    when sqlstate 'P0001' then
      return jsonb_build_object('ok', false, 'code', sqlerrm);
    when check_violation then
      return jsonb_build_object('ok', false, 'code', 'storage_full');
  end;

  select * into t from public.shop_trades where user_id = p_user and request_id = p_request;
  return jsonb_build_object(
    'ok', true,
    'trade', public.lf_shop_trade_json(t, false),
    'progress', public.lf_progress_json(p_user),
    'storage', public.lf_home_storage_json(p_user)
  );
end;
$$;

-- ───────────── 실행 권한 ─────────────
-- 게임 서버(service_role)는 판매·구매 두 함수만. 도우미는 아무도 직접 부를 수 없다 (브라우저 역할은 전부 불가)
revoke all on function
  public.lf_shop_trade_json(public.shop_trades, boolean),
  public.lf_shop_replay(uuid, uuid, text, text, integer),
  public.lf_shop_check(uuid, uuid, uuid),
  public.lf_shop_sell(uuid, uuid, uuid, text, integer),
  public.lf_shop_buy(uuid, uuid, uuid, text, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_shop_sell(uuid, uuid, uuid, text, integer),
  public.lf_shop_buy(uuid, uuid, uuid, text, integer)
to service_role;
