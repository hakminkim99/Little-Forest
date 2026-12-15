-- 업데이트 10: 모닥불 부엌 요리 · 요리 먹기·팔기 · 도감 보상과 칭호
--
--   요리
--   · cook_recipes / cook_ingredients : 만드는 법 (shared/src/data/cooking.ts 의 COOK_RECIPES 와 같아야 한다 — 테스트로 확인).
--   · cook_trades : 요리 기록 (같은 요청 id 는 한 번만).
--   · lf_cook : 진행도 행 잠금 → 같은 요청이면 앞 결과 → 요리법 확인 → 재료 잠금·확인 → 모두 차감 → 요리를 가방·도감에 → 기록.
--       재료가 하나라도 모자라면 아무것도 바뀌지 않는다.
--   · consumable_items : 먹을 수 있는 아이템 (shared/src/data/consumables.ts 의 CONSUMABLES 와 같아야 한다 — 테스트로 확인).
--       lf_use_consumable 을 같은 입력·반환으로 바꿔 이 표를 보게 한다 (복숭아·레몬 + 요리 8종).
--   · shop_products : 요리 8종 판매 상품 (shared/src/data/shop.ts 의 SELL_PRICES 와 같아야 한다).
--
--   도감 보상·칭호
--   · collection_rewards / collection_reward_items : 보상 정의 (shared/src/data/collectionRewards.ts 와 같아야 한다 — 테스트로 확인).
--       묶음(items)이 없으면 "아무 종류나 need_count 가지", 있으면 "그 묶음에서 need_count 가지".
--   · collection_reward_claims : 받은 보상 (= 가진 칭호). 사람마다 보상 하나에 한 번만 (기본 키).
--   · player_progress.active_title : 이름표에 단 칭호 (받은 것만 — 함수가 확인).
--   · lf_collection_state / lf_collection_claim / lf_set_title : 게임 서버(service_role)만 부른다.
--
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only). 기존 함수의 입력·반환 형식도 바꾸지 않는다.
-- 두 번 실행하면 create table 에서 멈춘다 — 한 번만 실행할 것 (check_migrations.sql 로 확인).

-- ───────────── 요리: 만드는 법 ─────────────
create table public.cook_recipes (
  recipe_id text primary key check (recipe_id ~ '^[a-z0-9_]{1,40}$'),
  sort_order smallint not null check (sort_order between 1 and 100)
);

create table public.cook_ingredients (
  recipe_id text not null references public.cook_recipes (recipe_id) on delete cascade,
  item_id text not null check (item_id ~ '^[a-z0-9_]{1,40}$'),
  quantity integer not null check (quantity between 1 and 99),
  primary key (recipe_id, item_id)
);

alter table public.cook_recipes enable row level security;
alter table public.cook_ingredients enable row level security;
revoke all on public.cook_recipes, public.cook_ingredients from public, anon, authenticated;
grant all on public.cook_recipes, public.cook_ingredients to service_role;

insert into public.cook_recipes (recipe_id, sort_order) values
  ('mushroom_saute', 1),
  ('grilled_fish', 2),
  ('fish_soup', 3),
  ('apple_pie', 4),
  ('raspberry_jam', 5),
  ('lemonade', 6),
  ('fruit_punch', 7),
  ('forest_bento', 8);

insert into public.cook_ingredients (recipe_id, item_id, quantity) values
  ('mushroom_saute', 'mushroom', 3),
  ('mushroom_saute', 'branch', 1),
  ('grilled_fish', 'crucian', 1),
  ('grilled_fish', 'branch', 2),
  ('fish_soup', 'minnow', 2),
  ('fish_soup', 'mushroom', 1),
  ('fish_soup', 'branch', 1),
  ('apple_pie', 'apple', 3),
  ('apple_pie', 'branch', 1),
  ('raspberry_jam', 'raspberry', 4),
  ('raspberry_jam', 'branch', 1),
  ('lemonade', 'lemon', 2),
  ('fruit_punch', 'peach', 1),
  ('fruit_punch', 'lemon', 1),
  ('fruit_punch', 'raspberry', 2),
  ('forest_bento', 'crucian', 1),
  ('forest_bento', 'mushroom', 2),
  ('forest_bento', 'apple', 2),
  ('forest_bento', 'branch', 2);

-- ───────────── 요리: 기록 ─────────────
create table public.cook_trades (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  village_id uuid not null references public.villages (id) on delete cascade,
  recipe_id text not null references public.cook_recipes (recipe_id),
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);

alter table public.cook_trades enable row level security;
revoke all on public.cook_trades from public, anon, authenticated;
grant all on public.cook_trades to service_role;

-- ───────────── 먹을 수 있는 아이템 ─────────────
create table public.consumable_items (
  item_id text primary key check (item_id ~ '^[a-z0-9_]{1,40}$')
);

alter table public.consumable_items enable row level security;
revoke all on public.consumable_items from public, anon, authenticated;
grant all on public.consumable_items to service_role;

insert into public.consumable_items (item_id) values
  ('peach'), ('lemon'),
  ('mushroom_saute'), ('grilled_fish'), ('fish_soup'), ('apple_pie'),
  ('raspberry_jam'), ('lemonade'), ('fruit_punch'), ('forest_bento');

-- 먹기 기록이 복숭아·레몬만 받던 제한을 표로 바꾼다
alter table public.consumable_uses drop constraint if exists consumable_uses_item_id_check;
alter table public.consumable_uses add constraint consumable_uses_item_id_fkey
  foreign key (item_id) references public.consumable_items (item_id);

-- ───────────── 요리 판매 상품 (도토리) ─────────────
insert into public.shop_products (product_id, trade_type, unit_price) values
  ('mushroom_saute', 'sell', 22),
  ('grilled_fish', 'sell', 18),
  ('fish_soup', 'sell', 20),
  ('apple_pie', 'sell', 20),
  ('raspberry_jam', 'sell', 15),
  ('lemonade', 'sell', 12),
  ('fruit_punch', 'sell', 18),
  ('forest_bento', 'sell', 40)
on conflict (product_id) do update set trade_type = excluded.trade_type, unit_price = excluded.unit_price;

-- ───────────── 도감 보상 ─────────────
create table public.collection_rewards (
  reward_id text primary key check (reward_id ~ '^[a-z0-9_]{1,40}$'),
  need_count integer not null check (need_count between 1 and 999),
  acorns integer not null check (acorns between 0 and 1000),
  coins integer not null check (coins between 0 and 99),
  sort_order smallint not null check (sort_order between 1 and 100)
);

create table public.collection_reward_items (
  reward_id text not null references public.collection_rewards (reward_id) on delete cascade,
  item_id text not null check (item_id ~ '^[a-z0-9_]{1,40}$'),
  primary key (reward_id, item_id)
);

create table public.collection_reward_claims (
  user_id uuid not null references public.profiles (id) on delete cascade,
  reward_id text not null references public.collection_rewards (reward_id),
  claimed_at timestamptz not null default now(),
  primary key (user_id, reward_id)
);

alter table public.collection_rewards enable row level security;
alter table public.collection_reward_items enable row level security;
alter table public.collection_reward_claims enable row level security;
create policy "collection_reward_claims: read own" on public.collection_reward_claims
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.collection_rewards, public.collection_reward_items, public.collection_reward_claims from public, anon, authenticated;
grant select on public.collection_reward_claims to authenticated;
grant all on public.collection_rewards, public.collection_reward_items, public.collection_reward_claims to service_role;

alter table public.player_progress
  add column active_title text check (active_title is null or active_title ~ '^[a-z0-9_]{1,40}$');

insert into public.collection_rewards (reward_id, need_count, acorns, coins, sort_order) values
  ('sprout_collector', 5, 30, 0, 1),
  ('forest_recorder', 15, 80, 5, 2),
  ('forest_scholar', 25, 150, 10, 3),
  ('flower_fairy', 5, 60, 0, 4),
  ('pond_friend', 3, 60, 3, 5),
  ('fruit_basket', 4, 60, 3, 6),
  ('shiny_miner', 6, 100, 5, 7),
  ('forest_chef', 8, 150, 10, 8),
  ('forest_legend', 36, 500, 30, 9);

insert into public.collection_reward_items (reward_id, item_id) values
  ('flower_fairy', 'daisy'), ('flower_fairy', 'tulip'), ('flower_fairy', 'cosmos'), ('flower_fairy', 'sunflower'), ('flower_fairy', 'wildflower'),
  ('pond_friend', 'minnow'), ('pond_friend', 'crucian'), ('pond_friend', 'koi'),
  ('fruit_basket', 'apple'), ('fruit_basket', 'raspberry'), ('fruit_basket', 'peach'), ('fruit_basket', 'lemon'),
  ('shiny_miner', 'stone'), ('shiny_miner', 'coal'), ('shiny_miner', 'copper_ore'), ('shiny_miner', 'iron_ore'), ('shiny_miner', 'gold_ore'), ('shiny_miner', 'diamond'),
  ('forest_chef', 'mushroom_saute'), ('forest_chef', 'grilled_fish'), ('forest_chef', 'fish_soup'), ('forest_chef', 'apple_pie'),
  ('forest_chef', 'raspberry_jam'), ('forest_chef', 'lemonade'), ('forest_chef', 'fruit_punch'), ('forest_chef', 'forest_bento'),
  ('forest_legend', 'clover'), ('forest_legend', 'pinecone'), ('forest_legend', 'shell'), ('forest_legend', 'maple_leaf'),
  ('forest_legend', 'daisy'), ('forest_legend', 'tulip'), ('forest_legend', 'cosmos'), ('forest_legend', 'sunflower'),
  ('forest_legend', 'apple'), ('forest_legend', 'raspberry'), ('forest_legend', 'minnow'), ('forest_legend', 'crucian'),
  ('forest_legend', 'koi'), ('forest_legend', 'flower_seed'), ('forest_legend', 'wildflower'), ('forest_legend', 'mushroom'),
  ('forest_legend', 'branch'), ('forest_legend', 'silver_coin'), ('forest_legend', 'stone'), ('forest_legend', 'coal'),
  ('forest_legend', 'copper_ore'), ('forest_legend', 'iron_ore'), ('forest_legend', 'gold_ore'), ('forest_legend', 'diamond'),
  ('forest_legend', 'peach'), ('forest_legend', 'lemon'), ('forest_legend', 'peach_seed'), ('forest_legend', 'lemon_seed'),
  ('forest_legend', 'mushroom_saute'), ('forest_legend', 'grilled_fish'), ('forest_legend', 'fish_soup'), ('forest_legend', 'apple_pie'),
  ('forest_legend', 'raspberry_jam'), ('forest_legend', 'lemonade'), ('forest_legend', 'fruit_punch'), ('forest_legend', 'forest_bento');

-- ───────────── 함수: 요리 ─────────────

-- 반환: {ok, duplicate?, recipeId, newEntries, progress}
--   또는 {ok:false, code: bad_request | not_member | no_progress | request_conflict | unknown_recipe | not_enough_items}
create function public.lf_cook(p_user uuid, p_village uuid, p_request uuid, p_recipe text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.cook_trades%rowtype;
  need record;
  have integer;
  fresh jsonb;
begin
  if p_user is null or p_village is null or p_request is null or p_recipe is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;

  -- 같은 사람의 요리는 진행도 행을 잠가 차례로 (같은 요청이 동시에 와도 한 번만)
  perform 1 from public.player_progress where user_id = p_user for update;

  select * into prev from public.cook_trades where user_id = p_user and request_id = p_request;
  if found then
    if prev.recipe_id <> p_recipe then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'recipeId', prev.recipe_id,
      'newEntries', '[]'::jsonb, 'progress', public.lf_progress_json(p_user));
  end if;

  if not exists (select 1 from public.cook_recipes where recipe_id = p_recipe) then
    return jsonb_build_object('ok', false, 'code', 'unknown_recipe');
  end if;

  -- 재료를 잠그고 하나라도 모자라면 아무것도 바꾸지 않는다
  for need in select item_id, quantity from public.cook_ingredients where recipe_id = p_recipe order by item_id loop
    select quantity into have from public.inventory_items where user_id = p_user and item_id = need.item_id for update;
    if coalesce(have, 0) < need.quantity then
      return jsonb_build_object('ok', false, 'code', 'not_enough_items');
    end if;
  end loop;

  -- 모두 있으니 차감 (0 이 되면 가방에서 지운다)
  for need in select item_id, quantity from public.cook_ingredients where recipe_id = p_recipe loop
    update public.inventory_items set quantity = quantity - need.quantity
      where user_id = p_user and item_id = need.item_id and quantity > need.quantity;
    if not found then
      delete from public.inventory_items where user_id = p_user and item_id = need.item_id;
    end if;
  end loop;

  -- 요리 1개를 가방·도감에 (가방 한도 9999 는 lf_grant_reward 가 지킨다)
  fresh := public.lf_grant_reward(p_user, jsonb_build_object('items', jsonb_build_array(jsonb_build_object('itemId', p_recipe, 'quantity', 1)), 'currency', 0));
  insert into public.cook_trades (user_id, request_id, village_id, recipe_id) values (p_user, p_request, p_village, p_recipe);

  return jsonb_build_object('ok', true, 'recipeId', p_recipe, 'newEntries', fresh, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 함수: 먹기 (같은 입력·반환, 먹을 수 있는 아이템을 표로) ─────────────

-- 반환: {ok, duplicate?, itemId, progress} 또는 {ok:false, code: bad_request | not_consumable | request_conflict | no_item}
create or replace function public.lf_use_consumable(p_user uuid, p_request uuid, p_item text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.consumable_uses;
  have integer;
begin
  if p_user is null or p_request is null or p_item is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not exists (select 1 from public.consumable_items where item_id = p_item) then
    return jsonb_build_object('ok', false, 'code', 'not_consumable');
  end if;

  -- 가방 행을 잠근다 (같은 사람이 같은 것을 동시에 먹어도 차례로)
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

-- ───────────── 함수: 도감 보상·칭호 ─────────────

-- 반환: {claimed: [보상 id...], activeTitle: 보상 id | null}
create function public.lf_collection_state(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'claimed', coalesce((select jsonb_agg(c.reward_id order by r.sort_order)
                           from public.collection_reward_claims c join public.collection_rewards r using (reward_id)
                          where c.user_id = p_user), '[]'::jsonb),
    'activeTitle', (select active_title from public.player_progress where user_id = p_user)
  );
$$;

-- 반환: {ok, duplicate?, rewardId, newEntries, state, progress}
--   또는 {ok:false, code: bad_request | not_member | no_progress | unknown_reward | not_enough_entries}
-- 처음 받은 칭호이고 아직 단 칭호가 없으면 바로 이름표에 단다.
create function public.lf_collection_claim(p_user uuid, p_village uuid, p_reward text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  rew public.collection_rewards%rowtype;
  has_items boolean;
  have integer;
  fresh jsonb;
  reward_items jsonb := '[]'::jsonb;
begin
  if p_user is null or p_village is null or p_reward is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;

  -- 같은 사람의 보상 받기는 진행도 행을 잠가 차례로 (두 번 눌러도 한 번만)
  perform 1 from public.player_progress where user_id = p_user for update;

  select * into rew from public.collection_rewards where reward_id = p_reward;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'unknown_reward');
  end if;

  if exists (select 1 from public.collection_reward_claims where user_id = p_user and reward_id = p_reward) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'rewardId', p_reward, 'newEntries', '[]'::jsonb,
      'state', public.lf_collection_state(p_user), 'progress', public.lf_progress_json(p_user));
  end if;

  has_items := exists (select 1 from public.collection_reward_items where reward_id = p_reward);
  if has_items then
    select count(*) into have from public.collection_entries c
      join public.collection_reward_items i on i.item_id = c.item_id and i.reward_id = p_reward
     where c.user_id = p_user;
  else
    select count(*) into have from public.collection_entries where user_id = p_user;
  end if;
  if have < rew.need_count then
    return jsonb_build_object('ok', false, 'code', 'not_enough_entries');
  end if;

  insert into public.collection_reward_claims (user_id, reward_id) values (p_user, p_reward);
  if rew.coins > 0 then
    reward_items := jsonb_build_array(jsonb_build_object('itemId', 'silver_coin', 'quantity', rew.coins));
  end if;
  fresh := public.lf_grant_reward(p_user, jsonb_build_object('items', reward_items, 'currency', rew.acorns));
  update public.player_progress set active_title = p_reward, updated_at = now()
   where user_id = p_user and active_title is null;

  return jsonb_build_object('ok', true, 'rewardId', p_reward, 'newEntries', fresh,
    'state', public.lf_collection_state(p_user), 'progress', public.lf_progress_json(p_user));
end;
$$;

-- 반환: {ok, state} 또는 {ok:false, code: bad_request | no_progress | not_owned}
-- p_title 이 null 이면 칭호를 뗀다.
create function public.lf_set_title(p_user uuid, p_title text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;
  if p_title is not null and not exists (select 1 from public.collection_reward_claims where user_id = p_user and reward_id = p_title) then
    return jsonb_build_object('ok', false, 'code', 'not_owned');
  end if;
  update public.player_progress set active_title = p_title, updated_at = now() where user_id = p_user;
  return jsonb_build_object('ok', true, 'state', public.lf_collection_state(p_user));
end;
$$;

-- 실행 권한: 게임 서버(service_role)만. 브라우저는 부를 수 없다
revoke all on function public.lf_cook(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.lf_use_consumable(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.lf_collection_state(uuid) from public, anon, authenticated;
revoke all on function public.lf_collection_claim(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.lf_set_title(uuid, text) from public, anon, authenticated;
grant execute on function public.lf_cook(uuid, uuid, uuid, text) to service_role;
grant execute on function public.lf_use_consumable(uuid, uuid, text) to service_role;
grant execute on function public.lf_collection_state(uuid) to service_role;
grant execute on function public.lf_collection_claim(uuid, uuid, text) to service_role;
grant execute on function public.lf_set_title(uuid, text) to service_role;
