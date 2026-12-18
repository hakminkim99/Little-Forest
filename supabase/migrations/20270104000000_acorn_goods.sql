-- 업데이트 20-B: 도토리 실용품 (물약·숫돌·주먹밥·비료·꽃씨 꾸러미·요리 재료) · 새 요리 3종 · 비료
--
--  · acorn_goods          : 도토리로 사는 실용품 상품표 (shared/src/data/shop.ts 의 ACORN_GOODS 와 같아야 한다 — 테스트로 확인).
--                           grant_item / grant_qty = 한 개를 사면 가방에 들어오는 것 (꽃씨 꾸러미 = 꽃씨 3개)
--  · acorn_goods_daily    : 하루 한도 기록 (한국 날짜 lf_daily_today())
--  · acorn_goods_trades   : 구매 기록 (같은 요청 id 는 한 번만)
--  · lf_shop_buy_goods    : 상품표·수량·하루 한도·도토리 확인 → 차감 → 가방·도감에 지급 → 기록 (한 트랜잭션, 모자라거나 한도를 넘으면 아무것도 안 바뀐다)
--  · lf_goods_today       : 오늘 산 개수 (하루 한도가 있는 상품만)
--  · home_plots.fertilized + lf_home_plot_fertilize : 비료 1개 차감 + 남은 성장 시간을 절반으로 (칸마다 한 번)
--  · 새 요리 3종 (소금구이 버섯·사과 빵·산딸기 케이크): 요리법·먹기·판매·도감 보상 표에 더한다 (기존 요리 8종은 그대로)
--  · 숫돌(whetstone)은 먹을 수 있는 아이템 표(consumable_items)에 더한다 — 효과(공격 ×1.15, 10분)는 게임 서버가 메모리로 정한다
--
-- 기존 함수의 입력·반환 형식은 바꾸지 않는다 (home_plot_json 에 fertilized 키만 더한다). 기존 마이그레이션은 바꾸지 않는다 (forward-only).
-- 운영 DB 순서: 이 파일을 먼저 실행한 뒤 코드를 배포한다. 두 번 실행하면 create table 에서 멈춘다 — 한 번만 실행할 것.

-- ───────────── 실용품 상품표 ─────────────
create table public.acorn_goods (
  item_id text primary key check (item_id ~ '^[a-z0-9_]{1,40}$'),
  price integer not null check (price between 1 and 9999),
  daily_max integer check (daily_max is null or daily_max between 1 and 99),
  grant_item text not null check (grant_item ~ '^[a-z0-9_]{1,40}$'),
  grant_qty integer not null default 1 check (grant_qty between 1 and 10)
);

alter table public.acorn_goods enable row level security;
revoke all on public.acorn_goods from public, anon, authenticated;
grant all on public.acorn_goods to service_role;

insert into public.acorn_goods (item_id, price, daily_max, grant_item, grant_qty) values
  ('potion_hp', 15, null, 'potion_hp', 1),
  ('potion_mp', 15, null, 'potion_mp', 1),
  ('rice_ball', 25, null, 'rice_ball', 1),
  ('whetstone', 40, 3, 'whetstone', 1),
  ('fertilizer', 12, null, 'fertilizer', 1),
  ('flower_seed_pack', 9, null, 'flower_seed', 3),
  ('salt', 4, null, 'salt', 1),
  ('flour', 5, null, 'flour', 1),
  ('sugar', 6, null, 'sugar', 1);

create table public.acorn_goods_daily (
  user_id uuid not null references public.profiles (id) on delete cascade,
  item_id text not null references public.acorn_goods (item_id),
  day date not null,
  bought integer not null check (bought >= 0),
  primary key (user_id, item_id, day)
);

create table public.acorn_goods_trades (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  village_id uuid not null references public.villages (id) on delete cascade,
  item_id text not null references public.acorn_goods (item_id),
  quantity integer not null check (quantity between 1 and 10),
  unit_price integer not null check (unit_price between 1 and 9999),
  total integer not null check (total between 1 and 99990),
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);

alter table public.acorn_goods_daily enable row level security;
alter table public.acorn_goods_trades enable row level security;
revoke all on public.acorn_goods_daily, public.acorn_goods_trades from public, anon, authenticated;
grant all on public.acorn_goods_daily, public.acorn_goods_trades to service_role;

-- ───────────── 새 요리 3종 ─────────────
insert into public.cook_recipes (recipe_id, sort_order) values
  ('salt_mushroom', 9),
  ('apple_bread', 10),
  ('berry_cake', 11);

insert into public.cook_ingredients (recipe_id, item_id, quantity) values
  ('salt_mushroom', 'mushroom', 2),
  ('salt_mushroom', 'salt', 1),
  ('salt_mushroom', 'branch', 1),
  ('apple_bread', 'apple', 2),
  ('apple_bread', 'flour', 1),
  ('apple_bread', 'branch', 1),
  ('berry_cake', 'raspberry', 3),
  ('berry_cake', 'flour', 1),
  ('berry_cake', 'sugar', 1);

-- 먹을 수 있는 아이템: 물약·주먹밥·숫돌(힘 세지기) + 새 요리 3종
insert into public.consumable_items (item_id) values
  ('potion_hp'), ('potion_mp'), ('rice_ball'), ('whetstone'),
  ('salt_mushroom'), ('apple_bread'), ('berry_cake');

-- 새 요리 판매가 (재료값 합보다 낮다 — 사서 만들어 팔아도 도토리가 늘지 않는다)
insert into public.shop_products (product_id, trade_type, unit_price) values
  ('salt_mushroom', 'sell', 14),
  ('apple_bread', 'sell', 14),
  ('berry_cake', 'sell', 16)
on conflict (product_id) do update set trade_type = excluded.trade_type, unit_price = excluded.unit_price;

-- 도감 보상: 요리 셰프(요리 11종)와 전설(도감 전부)에 새 아이템을 더한다.
-- 이미 받은 사람의 칭호(collection_reward_claims)는 그대로 — 아직 못 받은 사람만 새 조건을 본다.
insert into public.collection_reward_items (reward_id, item_id) values
  ('forest_chef', 'salt_mushroom'), ('forest_chef', 'apple_bread'), ('forest_chef', 'berry_cake'),
  ('forest_legend', 'potion_hp'), ('forest_legend', 'potion_mp'), ('forest_legend', 'rice_ball'), ('forest_legend', 'whetstone'),
  ('forest_legend', 'fertilizer'), ('forest_legend', 'salt'), ('forest_legend', 'flour'), ('forest_legend', 'sugar'),
  ('forest_legend', 'salt_mushroom'), ('forest_legend', 'apple_bread'), ('forest_legend', 'berry_cake');
update public.collection_rewards set need_count = 11 where reward_id = 'forest_chef';
update public.collection_rewards set need_count = 47 where reward_id = 'forest_legend';

-- ───────────── 구매 ─────────────

create function public.lf_goods_trade_json(t public.acorn_goods_trades, p_duplicate boolean, p_bought integer) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'requestId', t.request_id,
    'type', 'goods',
    'productId', t.item_id,
    'quantity', t.quantity,
    'unitPrice', t.unit_price,
    'total', t.total,
    'duplicate', p_duplicate,
    'boughtToday', p_bought
  );
$$;

-- 오늘 산 개수 {상품 id: 개수} (하루 한도가 있는 상품만)
create function public.lf_goods_today(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(d.item_id, d.bought), '{}'::jsonb)
    from public.acorn_goods_daily d
   where d.user_id = p_user and d.day = public.lf_daily_today();
$$;

-- 반환: {ok, trade: {requestId, type:'goods', productId, quantity, unitPrice, total, duplicate, boughtToday}, newEntries, progress}
--   또는 {ok:false, code: bad_request | not_member | no_progress | request_conflict | not_for_sale | bad_quantity
--                       | daily_limit | not_enough_currency | bag_full}
create function public.lf_shop_buy_goods(
  p_user uuid, p_village uuid, p_request uuid, p_item text, p_quantity integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.acorn_goods_trades;
  g public.acorn_goods;
  today date := public.lf_daily_today();
  done_today integer;
  cost integer;
  have integer;
  owned integer;
  fresh jsonb;
  t public.acorn_goods_trades;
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

  -- 같은 사람의 구매는 진행도 행을 잠가 차례로 (같은 요청이 동시에 와도, 하루 한도를 동시에 넘기려 해도 한 번에 하나)
  perform 1 from public.player_progress where user_id = p_user for update;

  select * into prev from public.acorn_goods_trades where user_id = p_user and request_id = p_request;
  if found then
    if prev.item_id <> p_item or prev.quantity <> p_quantity then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    select coalesce(bought, 0) into done_today from public.acorn_goods_daily where user_id = p_user and item_id = prev.item_id and day = today;
    return jsonb_build_object('ok', true, 'trade', public.lf_goods_trade_json(prev, true, coalesce(done_today, 0)),
      'newEntries', '[]'::jsonb, 'progress', public.lf_progress_json(p_user));
  end if;

  select * into g from public.acorn_goods where item_id = p_item;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_for_sale');
  end if;
  if p_quantity is null or p_quantity not between 1 and 10 then
    return jsonb_build_object('ok', false, 'code', 'bad_quantity');
  end if;

  -- 하루 한도 (넘으면 통째로 거절 — 일부만 팔지 않는다)
  select coalesce(bought, 0) into done_today from public.acorn_goods_daily where user_id = p_user and item_id = p_item and day = today;
  done_today := coalesce(done_today, 0);
  if g.daily_max is not null and done_today + p_quantity > g.daily_max then
    return jsonb_build_object('ok', false, 'code', 'daily_limit');
  end if;

  cost := g.price * p_quantity;
  select currency into have from public.player_progress where user_id = p_user;
  if have < cost then
    return jsonb_build_object('ok', false, 'code', 'not_enough_currency');
  end if;
  -- 가방 한도(종류마다 9999)를 넘으면 통째로 거절
  select quantity into owned from public.inventory_items where user_id = p_user and item_id = g.grant_item for update;
  if coalesce(owned, 0) + g.grant_qty * p_quantity > 9999 then
    return jsonb_build_object('ok', false, 'code', 'bag_full');
  end if;

  update public.player_progress set currency = currency - cost, updated_at = now() where user_id = p_user;
  fresh := public.lf_grant_reward(p_user, jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('itemId', g.grant_item, 'quantity', g.grant_qty * p_quantity)), 'currency', 0));
  if g.daily_max is not null then
    insert into public.acorn_goods_daily (user_id, item_id, day, bought) values (p_user, p_item, today, p_quantity)
    on conflict (user_id, item_id, day) do update set bought = public.acorn_goods_daily.bought + excluded.bought;
    done_today := done_today + p_quantity;
  end if;
  insert into public.acorn_goods_trades (user_id, request_id, village_id, item_id, quantity, unit_price, total)
  values (p_user, p_request, p_village, p_item, p_quantity, g.price, cost)
  returning * into t;

  return jsonb_build_object('ok', true, 'trade', public.lf_goods_trade_json(t, false, done_today),
    'newEntries', fresh, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 비료 ─────────────

alter table public.home_plots add column fertilized boolean not null default false;

alter table public.home_farm_events drop constraint home_farm_events_kind_check;
alter table public.home_farm_events add constraint home_farm_events_kind_check
  check (kind in ('build', 'plant', 'water', 'harvest', 'fertilize'));

-- 칸 JSON 에 fertilized 키만 더한다 (옛 코드가 읽어도 괜찮다)
create or replace function public.lf_home_plot_json(p public.home_plots) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'plotId', p.plot_id,
    'seedId', p.seed_id,
    'cropId', p.crop_id,
    'waterCount', p.water_count,
    'wateredAgoMs', case when p.watered_at is null then null
                         else greatest(0, floor(extract(epoch from (now() - p.watered_at)) * 1000))::bigint end,
    'fertilized', p.fertilized
  );
$$;

-- 반환: {ok, plot, progress, duplicate?} 또는 {ok:false, code: bad_request | no_home | request_conflict | empty
--                                               | not_growing | already_fertilized | no_fertilizer}
-- 물을 준 뒤 아직 자라는 중인 칸에만, 칸마다 한 번. 남은 시간(p_grow_ms 기준)의 절반만큼 물 준 시각을 앞당긴다.
create function public.lf_home_plot_fertilize(p_user uuid, p_request uuid, p_plot text, p_grow_ms integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  plot public.home_plots;
  bag public.inventory_items;
  remain_ms bigint;
begin
  if p_user is null or p_request is null or coalesce(p_plot, '') !~ '^hp-[0-5]$' or p_grow_ms is null or p_grow_ms not between 1000 and 86400000 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  select * into home from public.personal_homes where owner_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_home');
  end if;
  select * into prev from public.home_farm_events where user_id = p_user and request_id = p_request;
  if found then
    if prev.kind <> 'fertilize' or prev.plot_id <> p_plot then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'plot', prev.result, 'progress', public.lf_progress_json(p_user));
  end if;
  select * into plot from public.home_plots where home_id = home.id and plot_id = p_plot for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'empty');
  end if;
  if plot.fertilized then
    return jsonb_build_object('ok', false, 'code', 'already_fertilized');
  end if;
  -- 물을 안 줬거나(씨앗), 이미 다 자랐으면(시간이 지났으면) 줄 수 없다 (DB 시각)
  if plot.water_count = 0 or plot.watered_at is null then
    return jsonb_build_object('ok', false, 'code', 'not_growing');
  end if;
  remain_ms := floor(extract(epoch from (plot.watered_at + make_interval(secs => p_grow_ms / 1000.0) - now())) * 1000)::bigint;
  if remain_ms <= 0 then
    return jsonb_build_object('ok', false, 'code', 'not_growing');
  end if;
  select * into bag from public.inventory_items where user_id = p_user and item_id = 'fertilizer' for update;
  if not found or bag.quantity < 1 then
    return jsonb_build_object('ok', false, 'code', 'no_fertilizer');
  end if;
  if bag.quantity <= 1 then
    delete from public.inventory_items where user_id = p_user and item_id = 'fertilizer';
  else
    update public.inventory_items set quantity = quantity - 1 where user_id = p_user and item_id = 'fertilizer';
  end if;
  update public.home_plots
     set fertilized = true, watered_at = watered_at - make_interval(secs => (remain_ms / 2) / 1000.0)
   where home_id = home.id and plot_id = p_plot
  returning * into plot;
  insert into public.home_farm_events (user_id, request_id, kind, plot_id, result)
  values (p_user, p_request, 'fertilize', p_plot, public.lf_home_plot_json(plot));
  return jsonb_build_object('ok', true, 'plot', public.lf_home_plot_json(plot), 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)만 ─────────────

revoke all on function
  public.lf_goods_trade_json(public.acorn_goods_trades, boolean, integer),
  public.lf_goods_today(uuid),
  public.lf_shop_buy_goods(uuid, uuid, uuid, text, integer),
  public.lf_home_plot_json(public.home_plots),
  public.lf_home_plot_fertilize(uuid, uuid, text, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_goods_today(uuid),
  public.lf_shop_buy_goods(uuid, uuid, uuid, text, integer),
  public.lf_home_plot_fertilize(uuid, uuid, text, integer)
to service_role;
