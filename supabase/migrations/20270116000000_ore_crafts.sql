-- 업데이트 25-B: 구리·철 쓰임새 — 뚝딱의 대장간 "🧰 도구" 탭 (생활 도구 2가지 + 장식물 2가지)
--   (구리 물뿌리개는 사용자 요청으로 다음 업데이트로 미뤘다 — 그때 행만 더하면 된다)
--
--   · smith_make_items / smith_make_costs : 만드는 법 (shared/src/data/oreCrafts.ts 의 ORE_CRAFTS 와 같아야 한다 — 테스트로 확인).
--   · player_tools : 사람마다 가진 생활 도구 (하나씩만, 부서지지 않음). 효과는 게임 서버가 이 목록으로 적용한다.
--   · smith_make_events : 만들기 기록 (같은 요청 id 는 한 번만).
--   · lf_smith_make : 물건 확인 → (도구면) 이미 가졌는지 → 재료 잠금·확인 → 모두 차감 → 도구 기록 또는 장식물 +1 → 기록.
--       하나라도 모자라거나 맞지 않으면 아무것도 안 바뀐다.
--   · lf_my_equipment : 같은 키 + tools 만 더한다 (create or replace, 입력 그대로).
--
-- 장식물은 포근이에게 팔 수 없다 (판매 표에 없음) → 만든 물건을 되팔아 도토리를 불리는 구멍이 없다.
-- 기존 마이그레이션·함수(lf_smith_craft, lf_sword_enhance)의 입력·반환 형식은 바꾸지 않는다 (forward-only).

-- ───────────── 만드는 법 ─────────────
create table if not exists public.smith_make_items (
  item_id text primary key check (item_id ~ '^[a-z0-9_]{1,40}$'),
  kind text not null check (kind in ('tool', 'decoration'))
);
alter table public.smith_make_items enable row level security;
revoke all on public.smith_make_items from public, anon, authenticated;
grant all on public.smith_make_items to service_role;

create table if not exists public.smith_make_costs (
  item_id text not null references public.smith_make_items (item_id) on delete cascade,
  material_id text not null check (material_id ~ '^[a-z0-9_]{1,40}$'),
  qty integer not null check (qty between 1 and 999),
  primary key (item_id, material_id)
);
alter table public.smith_make_costs enable row level security;
revoke all on public.smith_make_costs from public, anon, authenticated;
grant all on public.smith_make_costs to service_role;

insert into public.smith_make_items (item_id, kind) values
  ('iron_pickaxe', 'tool'),
  ('sturdy_rod', 'tool'),
  ('copper_lantern', 'decoration'),
  ('iron_weathervane', 'decoration')
on conflict (item_id) do update set kind = excluded.kind;

delete from public.smith_make_costs where item_id in (select item_id from public.smith_make_items);
insert into public.smith_make_costs (item_id, material_id, qty) values
  ('iron_pickaxe', 'iron_ore', 8),
  ('iron_pickaxe', 'copper_ore', 4),
  ('iron_pickaxe', 'branch', 4),
  ('iron_pickaxe', 'silver_coin', 25),
  ('sturdy_rod', 'iron_ore', 6),
  ('sturdy_rod', 'copper_ore', 6),
  ('sturdy_rod', 'silver_coin', 20),
  ('copper_lantern', 'copper_ore', 4),
  ('copper_lantern', 'silver_coin', 3),
  ('iron_weathervane', 'iron_ore', 3),
  ('iron_weathervane', 'copper_ore', 2),
  ('iron_weathervane', 'silver_coin', 4);

-- ───────────── 가진 도구 ─────────────
create table if not exists public.player_tools (
  user_id uuid not null references public.profiles (id) on delete cascade,
  tool_id text not null references public.smith_make_items (item_id),
  created_at timestamptz not null default now(),
  primary key (user_id, tool_id)
);
alter table public.player_tools enable row level security;
revoke all on public.player_tools from public, anon, authenticated;
grant all on public.player_tools to service_role;

-- ───────────── 만들기 기록 ─────────────
create table if not exists public.smith_make_events (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  village_id uuid not null references public.villages (id) on delete cascade,
  item_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);
alter table public.smith_make_events enable row level security;
revoke all on public.smith_make_events from public, anon, authenticated;
grant all on public.smith_make_events to service_role;

-- ───────────── 함수 ─────────────
-- 반환: {weapon, armor, weaponPlus, tools: [도구 id…]}
create or replace function public.lf_my_equipment(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('weapon', weapon_tier, 'armor', armor_tier, 'weaponPlus', weapon_plus)
       from public.player_equipment where user_id = p_user),
    jsonb_build_object('weapon', 0, 'armor', 0, 'weaponPlus', 0)
  ) || jsonb_build_object('tools', coalesce(
    (select jsonb_agg(tool_id order by tool_id) from public.player_tools where user_id = p_user),
    '[]'::jsonb
  ));
$$;

-- 반환: {ok, duplicate?, itemId, kind, equipment, progress}
--   또는 {ok:false, code: bad_request | not_member | no_progress | request_conflict | unknown_item | already_have | too_many | not_enough_items}
create or replace function public.lf_smith_make(
  p_user uuid, p_village uuid, p_request uuid, p_item text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.smith_make_events%rowtype;
  item_kind text;
  need record;
  have integer;
begin
  if p_user is null or p_village is null or p_request is null or p_item is null or p_item !~ '^[a-z0-9_]{1,40}$' then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;
  -- 장비 행을 잠근다 (같은 사람의 만들기·강화는 여기서 차례로)
  insert into public.player_equipment (user_id) values (p_user) on conflict (user_id) do nothing;
  perform 1 from public.player_equipment where user_id = p_user for update;
  -- 같은 요청이면 앞 결과 (다른 물건이면 거절)
  select * into prev from public.smith_make_events where user_id = p_user and request_id = p_request;
  if found then
    if prev.item_id <> p_item then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'itemId', prev.item_id,
      'kind', (select kind from public.smith_make_items where item_id = prev.item_id),
      'equipment', public.lf_my_equipment(p_user), 'progress', public.lf_progress_json(p_user));
  end if;
  select kind into item_kind from public.smith_make_items where item_id = p_item;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'unknown_item');
  end if;
  -- 도구는 하나씩만
  if item_kind = 'tool' and exists (select 1 from public.player_tools where user_id = p_user and tool_id = p_item) then
    return jsonb_build_object('ok', false, 'code', 'already_have');
  end if;
  -- 장식물은 가방 한도(999) 안에서만
  if item_kind = 'decoration'
     and coalesce((select quantity from public.owned_decorations where user_id = p_user and item_id = p_item), 0) >= 999 then
    return jsonb_build_object('ok', false, 'code', 'too_many');
  end if;
  -- 재료를 잠그고 하나라도 모자라면 아무것도 바꾸지 않는다
  for need in
    select material_id, qty from public.smith_make_costs where item_id = p_item order by material_id
  loop
    select quantity into have from public.inventory_items where user_id = p_user and item_id = need.material_id for update;
    if coalesce(have, 0) < need.qty then
      return jsonb_build_object('ok', false, 'code', 'not_enough_items');
    end if;
  end loop;
  -- 모두 있으니 차감 (0 이 되면 가방에서 지운다)
  for need in
    select material_id, qty from public.smith_make_costs where item_id = p_item
  loop
    update public.inventory_items set quantity = quantity - need.qty
      where user_id = p_user and item_id = need.material_id and quantity > need.qty;
    if not found then
      delete from public.inventory_items where user_id = p_user and item_id = need.material_id;
    end if;
  end loop;
  if item_kind = 'tool' then
    insert into public.player_tools (user_id, tool_id) values (p_user, p_item);
  else
    insert into public.owned_decorations (user_id, item_id, quantity) values (p_user, p_item, 1)
    on conflict (user_id, item_id) do update set quantity = public.owned_decorations.quantity + 1;
  end if;
  insert into public.smith_make_events (user_id, request_id, village_id, item_id)
  values (p_user, p_request, p_village, p_item);
  return jsonb_build_object('ok', true, 'itemId', p_item, 'kind', item_kind,
    'equipment', public.lf_my_equipment(p_user), 'progress', public.lf_progress_json(p_user));
end;
$$;

-- 실행 권한: 게임 서버(service_role)만. 브라우저는 부를 수 없다
revoke all on function public.lf_my_equipment(uuid) from public, anon, authenticated;
revoke all on function public.lf_smith_make(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.lf_my_equipment(uuid) to service_role;
grant execute on function public.lf_smith_make(uuid, uuid, uuid, text) to service_role;
