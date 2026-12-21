-- 업데이트 23-D: 다이아몬드 칼 강화 (+1 ~ +10) · 마검
--
--   · player_equipment.weapon_plus : 다이아 칼 강화 수치 (0~10). 칼 등급(weapon_tier)은 그대로 둔다.
--       lf_smith_craft 는 등급 5 에서 max_tier 로 거절하므로 강화 수치가 사라지는 경로가 없다 (함수는 그대로 둔다).
--   · enhance_costs : 강화 비용·확률 (shared/src/data/enhance.ts 의 ENHANCE_COSTS 와 같아야 한다 — 테스트로 확인).
--   · enhance_events : 강화 기록 (같은 요청 id 는 한 번만, 굴림 결과도 남는다).
--   · lf_sword_enhance : 등급·수치 확인 → 재료 잠금·확인 → 모두 차감 → 성공이면 +1, 실패면 한 단계 아래(+0·+1 은 그대로) → 기록.
--       하나라도 모자라거나 맞지 않으면 아무것도 안 바뀐다. 성공 여부는 게임 서버가 굴려서 넘긴다 (서버가 신뢰하는 쪽).
--   · lf_my_equipment : 같은 키 + weaponPlus 만 더한다 (create or replace, 입력 그대로).
--
-- 기존 마이그레이션·함수의 입력·반환 형식은 바꾸지 않는다 (forward-only).

-- ───────────── 강화 수치 ─────────────
alter table public.player_equipment
  add column if not exists weapon_plus smallint not null default 0 check (weapon_plus between 0 and 10);

-- ───────────── 비용·확률 ─────────────
create table if not exists public.enhance_costs (
  to_plus smallint primary key check (to_plus between 1 and 10),
  diamonds integer not null check (diamonds between 1 and 99),
  coins integer not null check (coins between 1 and 9999),
  success_permille integer not null check (success_permille between 1 and 1000)
);
alter table public.enhance_costs enable row level security;
revoke all on public.enhance_costs from public, anon, authenticated;
grant all on public.enhance_costs to service_role;

insert into public.enhance_costs (to_plus, diamonds, coins, success_permille) values
  (1, 1, 20, 900),
  (2, 2, 30, 870),
  (3, 3, 40, 830),
  (4, 4, 50, 800),
  (5, 5, 60, 770),
  (6, 6, 70, 730),
  (7, 7, 80, 700),
  (8, 8, 90, 670),
  (9, 9, 100, 630),
  (10, 10, 120, 600)
on conflict (to_plus) do update
  set diamonds = excluded.diamonds, coins = excluded.coins, success_permille = excluded.success_permille;

-- ───────────── 강화 기록 ─────────────
create table if not exists public.enhance_events (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  village_id uuid not null references public.villages (id) on delete cascade,
  from_plus smallint not null check (from_plus between 0 and 9),
  to_plus smallint not null check (to_plus between 0 and 10),
  success boolean not null,
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);
alter table public.enhance_events enable row level security;
revoke all on public.enhance_events from public, anon, authenticated;
grant all on public.enhance_events to service_role;

-- ───────────── 함수 ─────────────
-- 반환: {weapon, armor, weaponPlus}
create or replace function public.lf_my_equipment(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('weapon', weapon_tier, 'armor', armor_tier, 'weaponPlus', weapon_plus)
       from public.player_equipment where user_id = p_user),
    jsonb_build_object('weapon', 0, 'armor', 0, 'weaponPlus', 0)
  );
$$;

-- 반환: {ok, duplicate?, success, fromPlus, toPlus, equipment, progress}
--   또는 {ok:false, code: bad_request | not_member | no_progress | request_conflict | not_diamond | plus_mismatch | max_plus | not_enough_items}
create or replace function public.lf_sword_enhance(
  p_user uuid, p_village uuid, p_request uuid, p_from_plus integer, p_success boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.enhance_events%rowtype;
  cost public.enhance_costs%rowtype;
  cur_tier smallint;
  cur_plus smallint;
  next_plus smallint;
  have integer;
  need record;
begin
  if p_user is null or p_village is null or p_request is null or p_success is null
     or p_from_plus is null or p_from_plus not between 0 and 10 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;
  -- 장비 행을 잠근다 (같은 사람의 강화·만들기는 여기서 차례로)
  insert into public.player_equipment (user_id) values (p_user) on conflict (user_id) do nothing;
  select weapon_tier, weapon_plus into cur_tier, cur_plus
    from public.player_equipment where user_id = p_user for update;
  -- 같은 요청이면 앞 결과 (다른 내용이면 거절)
  select * into prev from public.enhance_events where user_id = p_user and request_id = p_request;
  if found then
    if prev.from_plus <> p_from_plus then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'success', prev.success,
      'fromPlus', prev.from_plus, 'toPlus', prev.to_plus,
      'equipment', public.lf_my_equipment(p_user), 'progress', public.lf_progress_json(p_user));
  end if;
  if cur_tier <> 5 then
    return jsonb_build_object('ok', false, 'code', 'not_diamond');
  end if;
  if cur_plus >= 10 then
    return jsonb_build_object('ok', false, 'code', 'max_plus');
  end if;
  if cur_plus <> p_from_plus then
    return jsonb_build_object('ok', false, 'code', 'plus_mismatch');
  end if;
  select * into cost from public.enhance_costs where to_plus = cur_plus + 1;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  -- 재료를 잠그고 하나라도 모자라면 아무것도 바꾸지 않는다
  for need in
    select item_id, qty from (values ('diamond', cost.diamonds), ('silver_coin', cost.coins)) as t(item_id, qty) order by item_id
  loop
    select quantity into have from public.inventory_items where user_id = p_user and item_id = need.item_id for update;
    if coalesce(have, 0) < need.qty then
      return jsonb_build_object('ok', false, 'code', 'not_enough_items');
    end if;
  end loop;
  -- 모두 있으니 차감 (0 이 되면 가방에서 지운다). 실패해도 재료는 든다
  for need in
    select item_id, qty from (values ('diamond', cost.diamonds), ('silver_coin', cost.coins)) as t(item_id, qty)
  loop
    update public.inventory_items set quantity = quantity - need.qty
      where user_id = p_user and item_id = need.item_id and quantity > need.qty;
    if not found then
      delete from public.inventory_items where user_id = p_user and item_id = need.item_id;
    end if;
  end loop;
  -- 성공이면 +1, 실패면 한 단계 아래 (+0·+1 은 그대로). 칼 등급은 절대 바꾸지 않는다
  if p_success then
    next_plus := cur_plus + 1;
  elsif cur_plus <= 1 then
    next_plus := cur_plus;
  else
    next_plus := cur_plus - 1;
  end if;
  update public.player_equipment set weapon_plus = next_plus, updated_at = now() where user_id = p_user;
  insert into public.enhance_events (user_id, request_id, village_id, from_plus, to_plus, success)
  values (p_user, p_request, p_village, cur_plus, next_plus, p_success);
  return jsonb_build_object('ok', true, 'success', p_success, 'fromPlus', cur_plus, 'toPlus', next_plus,
    'equipment', public.lf_my_equipment(p_user), 'progress', public.lf_progress_json(p_user));
end;
$$;

-- 실행 권한: 게임 서버(service_role)만. 브라우저는 부를 수 없다
revoke all on function public.lf_my_equipment(uuid) from public, anon, authenticated;
revoke all on function public.lf_sword_enhance(uuid, uuid, uuid, integer, boolean) from public, anon, authenticated;
grant execute on function public.lf_my_equipment(uuid) to service_role;
grant execute on function public.lf_sword_enhance(uuid, uuid, uuid, integer, boolean) to service_role;
