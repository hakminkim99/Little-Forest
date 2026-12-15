-- 업데이트 8-3C: 뚝딱의 대장간 — 칼·갑옷 만들기와 업그레이드
--
--   · player_equipment : 사람마다 칼·갑옷의 "지금 등급"(0 없음 · 1 나무 · 2 구리 · 3 철 · 4 금 · 5 다이아몬드).
--       업그레이드하면 아래 등급 장비가 재료로 사라지고 한 단계 위가 된다 → 등급만 저장하면 된다.
--       브라우저는 내 것만 읽을 수 있고, 쓰기는 lf_smith_craft 로만.
--   · smith_recipes : 만드는 법 (shared/src/data/equipment.ts 의 EQUIPMENT_RECIPES 와 같아야 한다 — 테스트로 확인).
--       등급이 오를수록 은색 동전·나뭇가지·광석이 모두 더 많이 필요하다.
--   · smith_trades : 만들기 요청 기록 (같은 요청 id 는 한 번만).
--   · lf_my_equipment : 입장할 때 게임 서버가 읽는다 (없으면 0/0).
--   · lf_smith_craft : 등급 확인 → 재료 잠금·확인 → 모두 차감 → 등급 올림 → 기록. 하나라도 모자라면 아무것도 안 바뀐다.
--
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only). 기존 함수의 입력·반환 형식도 바꾸지 않는다.

-- ───────────── 장비 ─────────────
create table public.player_equipment (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  weapon_tier smallint not null default 0 check (weapon_tier between 0 and 5),
  armor_tier smallint not null default 0 check (armor_tier between 0 and 5),
  updated_at timestamptz not null default now()
);

alter table public.player_equipment enable row level security;
create policy "player_equipment: read own" on public.player_equipment
  for select to authenticated using (user_id = auth.uid());
revoke all on public.player_equipment from public, anon, authenticated;
grant select on public.player_equipment to authenticated;
grant all on public.player_equipment to service_role;

-- ───────────── 만드는 법 ─────────────
create table public.smith_recipes (
  slot text not null check (slot in ('weapon', 'armor')),
  to_tier smallint not null check (to_tier between 1 and 5),
  branch_qty integer not null check (branch_qty between 1 and 999),
  ore_item_id text check (ore_item_id is null or ore_item_id ~ '^[a-z0-9_]{1,40}$'),
  ore_qty integer not null default 0 check (ore_qty between 0 and 999),
  coins integer not null check (coins between 1 and 9999),
  primary key (slot, to_tier),
  check ((ore_item_id is null) = (ore_qty = 0))
);

alter table public.smith_recipes enable row level security;
revoke all on public.smith_recipes from public, anon, authenticated;
grant all on public.smith_recipes to service_role;

insert into public.smith_recipes (slot, to_tier, branch_qty, ore_item_id, ore_qty, coins) values
  ('weapon', 1, 10, null, 0, 5),
  ('weapon', 2, 12, 'copper_ore', 5, 15),
  ('weapon', 3, 14, 'iron_ore', 6, 35),
  ('weapon', 4, 16, 'gold_ore', 7, 70),
  ('weapon', 5, 18, 'diamond', 8, 140),
  ('armor', 1, 15, null, 0, 8),
  ('armor', 2, 17, 'copper_ore', 6, 20),
  ('armor', 3, 19, 'iron_ore', 7, 45),
  ('armor', 4, 21, 'gold_ore', 8, 90),
  ('armor', 5, 23, 'diamond', 9, 180)
on conflict (slot, to_tier) do update
  set branch_qty = excluded.branch_qty, ore_item_id = excluded.ore_item_id, ore_qty = excluded.ore_qty, coins = excluded.coins;

-- ───────────── 만들기 기록 ─────────────
create table public.smith_trades (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  village_id uuid not null references public.villages (id) on delete cascade,
  slot text not null check (slot in ('weapon', 'armor')),
  from_tier smallint not null check (from_tier between 0 and 4),
  to_tier smallint not null check (to_tier between 1 and 5),
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);

alter table public.smith_trades enable row level security;
revoke all on public.smith_trades from public, anon, authenticated;
grant all on public.smith_trades to service_role;

-- ───────────── 함수 ─────────────

-- 반환: {weapon, armor}
create function public.lf_my_equipment(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('weapon', weapon_tier, 'armor', armor_tier) from public.player_equipment where user_id = p_user),
    jsonb_build_object('weapon', 0, 'armor', 0)
  );
$$;

-- 반환: {ok, duplicate?, slot, tier, equipment: {weapon, armor}, progress}
--   또는 {ok:false, code: bad_request | not_member | no_progress | request_conflict | wrong_tier | max_tier | not_enough_items}
create function public.lf_smith_craft(
  p_user uuid, p_village uuid, p_request uuid, p_slot text, p_to_tier integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.smith_trades%rowtype;
  rec public.smith_recipes%rowtype;
  cur smallint;
  need record;
  have integer;
begin
  if p_user is null or p_village is null or p_request is null or p_slot is null or p_slot not in ('weapon', 'armor')
     or p_to_tier is null or p_to_tier not between 1 and 5 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;

  -- 장비 행을 잠근다 (없으면 0/0 으로 만든다). 같은 사람의 만들기는 여기서 차례로
  insert into public.player_equipment (user_id) values (p_user) on conflict (user_id) do nothing;
  select case when p_slot = 'weapon' then weapon_tier else armor_tier end into cur
    from public.player_equipment where user_id = p_user for update;

  -- 같은 요청이면 앞 결과 (다른 내용이면 거절)
  select * into prev from public.smith_trades where user_id = p_user and request_id = p_request;
  if found then
    if prev.slot <> p_slot or prev.to_tier <> p_to_tier then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'slot', prev.slot, 'tier', prev.to_tier,
      'equipment', public.lf_my_equipment(p_user), 'progress', public.lf_progress_json(p_user));
  end if;

  -- 바로 다음 등급만 (나무 칼로 바로 철 칼 X)
  if cur >= 5 then
    return jsonb_build_object('ok', false, 'code', 'max_tier');
  end if;
  if p_to_tier <> cur + 1 then
    return jsonb_build_object('ok', false, 'code', 'wrong_tier');
  end if;
  select * into rec from public.smith_recipes where slot = p_slot and to_tier = p_to_tier;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;

  -- 재료를 잠그고 하나라도 모자라면 아무것도 바꾸지 않는다
  for need in
    select item_id, sum(qty)::integer as qty from (
      values ('branch', rec.branch_qty), (rec.ore_item_id, rec.ore_qty), ('silver_coin', rec.coins)
    ) as t(item_id, qty)
    where item_id is not null and qty > 0
    group by item_id
    order by item_id
  loop
    select quantity into have from public.inventory_items where user_id = p_user and item_id = need.item_id for update;
    if coalesce(have, 0) < need.qty then
      return jsonb_build_object('ok', false, 'code', 'not_enough_items');
    end if;
  end loop;

  -- 모두 있으니 차감 (0 이 되면 가방에서 지운다)
  for need in
    select item_id, sum(qty)::integer as qty from (
      values ('branch', rec.branch_qty), (rec.ore_item_id, rec.ore_qty), ('silver_coin', rec.coins)
    ) as t(item_id, qty)
    where item_id is not null and qty > 0
    group by item_id
  loop
    update public.inventory_items set quantity = quantity - need.qty
      where user_id = p_user and item_id = need.item_id and quantity > need.qty;
    if not found then
      delete from public.inventory_items where user_id = p_user and item_id = need.item_id;
    end if;
  end loop;

  if p_slot = 'weapon' then
    update public.player_equipment set weapon_tier = p_to_tier, updated_at = now() where user_id = p_user;
  else
    update public.player_equipment set armor_tier = p_to_tier, updated_at = now() where user_id = p_user;
  end if;
  insert into public.smith_trades (user_id, request_id, village_id, slot, from_tier, to_tier)
  values (p_user, p_request, p_village, p_slot, cur, p_to_tier);

  return jsonb_build_object('ok', true, 'slot', p_slot, 'tier', p_to_tier,
    'equipment', public.lf_my_equipment(p_user), 'progress', public.lf_progress_json(p_user));
end;
$$;

-- 실행 권한: 게임 서버(service_role)만. 브라우저는 부를 수 없다
revoke all on function public.lf_my_equipment(uuid) from public, anon, authenticated;
revoke all on function public.lf_smith_craft(uuid, uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.lf_my_equipment(uuid) to service_role;
grant execute on function public.lf_smith_craft(uuid, uuid, uuid, text, integer) to service_role;
