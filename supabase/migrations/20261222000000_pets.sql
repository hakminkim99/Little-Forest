-- LITTLE FOREST 업데이트 6-1A: 반려동물 (도토리로 사고, 데리고 다닐 한 마리 고르기)
--
--  · owned_pets              : 내가 가진 반려동물 (같은 종류는 한 사람에 하나). 브라우저는 내 것만 읽기, 쓰기는 함수로만.
--  · player_progress.active_pet : 데리고 다니는 반려동물 종류 (null = 모두 쉬는 중)
--  · shop_products           : 반려동물 상품 5개 (상품 id = 'pet_' + 종류, 거래 종류 'pet').
--                              shared/src/data/pets.ts 의 PET_PRICES 와 같아야 한다 (테스트로 확인).
--                              거래 종류가 'buy' 가 아니므로 가구 구매 함수(lf_shop_buy)로는 살 수 없다.
--  · lf_shop_buy_pet         : 도토리 잠금·확인 → 이미 가졌으면 거절 → owned_pets 추가 → 차감 → shop_trades 기록 (한 트랜잭션).
--                              같은 요청 id 가 다시 오면 기록된 결과만 돌려준다. 처음 산 반려동물이면 active_pet 으로.
--  · lf_set_active_pet       : 가진 반려동물(또는 null)만 데리고 다닐 수 있다.
--  · lf_my_pets              : 내 반려동물 목록 + active_pet (입장할 때 게임 서버가 읽는다).
--
-- 퀘스트 기록은 하지 않는다 — 4번 퀘스트 "새로운 가구 들이기" 는 buy 사건을 itemId null(구매 전부)로 세므로,
-- 반려동물 구매가 그 진행도를 올리면 안 된다. 나중에 반려동물 퀘스트가 생기면 quest_objectives.event_type 에
-- 새 사건 종류(예: 'pet')를 따로 만들고, 이 함수를 감싸는 *_tracked 함수에서 기록한다.
--
-- 기존 함수(lf_shop_buy·lf_shop_sell·*_tracked·lf_progress_json)의 입력·반환 형식은 바꾸지 않는다.
-- 기존 마이그레이션 파일은 고치지 않는다 (forward-only). 두 번 실행하지 않는다 (마이그레이션 기록으로 한 번만).
-- p_user 는 게임 서버가 JWT 로 검증한 사용자 id 만 넣는다. 함수는 게임 서버(service_role)만 부를 수 있다.

-- ───────────── 거래 종류에 'pet' 추가 ─────────────
alter table public.shop_products drop constraint shop_products_trade_type_check;
alter table public.shop_products add constraint shop_products_trade_type_check check (trade_type in ('sell', 'buy', 'pet'));
alter table public.shop_trades drop constraint shop_trades_trade_type_check;
alter table public.shop_trades add constraint shop_trades_trade_type_check check (trade_type in ('sell', 'buy', 'pet'));

insert into public.shop_products (product_id, trade_type, unit_price) values
  ('pet_puppy', 'pet', 200),
  ('pet_kitten', 'pet', 200),
  ('pet_chick', 'pet', 120),
  ('pet_hamster', 'pet', 150),
  ('pet_duckling', 'pet', 180);

-- ───────────── 가진 반려동물 ─────────────
create table public.owned_pets (
  user_id uuid not null references public.profiles (id) on delete cascade,
  pet_kind text not null check (pet_kind in ('puppy', 'kitten', 'chick', 'hamster', 'duckling')),
  nickname text check (nickname is null or char_length(nickname) between 1 and 12),
  acquired_at timestamptz not null default now(),
  primary key (user_id, pet_kind)
);

alter table public.player_progress add column active_pet text;
-- 데리고 다니는 반려동물은 가진 것이어야 한다 (반려동물이 지워지면 함께 비운다)
alter table public.player_progress
  add constraint player_progress_active_pet_fkey foreign key (user_id, active_pet)
  references public.owned_pets (user_id, pet_kind) on delete set null (active_pet);

alter table public.owned_pets enable row level security;
create policy "owned_pets: read own" on public.owned_pets
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.owned_pets from public, anon, authenticated;
grant select on public.owned_pets to authenticated;
grant all on public.owned_pets to service_role;

-- ───────────── 도우미 (직접 부를 수 없음) ─────────────
create function public.lf_pets_json(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'pets', coalesce((select jsonb_agg(jsonb_build_object('kind', o.pet_kind, 'nickname', o.nickname, 'acquiredAt', o.acquired_at)
                                       order by o.acquired_at, o.pet_kind)
                        from public.owned_pets o where o.user_id = p_user), '[]'::jsonb),
    'activePet', (select pp.active_pet from public.player_progress pp where pp.user_id = p_user)
  );
$$;

-- ───────────── 게임 서버용: 내 반려동물 ─────────────
create function public.lf_my_pets(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.lf_pets_json(p_user);
$$;

-- ───────────── 게임 서버용: 반려동물 사기 ─────────────
create function public.lf_shop_buy_pet(p_user uuid, p_village uuid, p_request uuid, p_kind text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  bad jsonb;
  product text := 'pet_' || coalesce(p_kind, '');
  price integer;
  balance integer;
  t public.shop_trades;
begin
  bad := public.lf_shop_check(p_user, p_village, p_request);
  if bad is not null then
    return bad;
  end if;
  -- 이미 처리된 요청 id 면 기록된 결과만 (두 번째로 바꾸지 않는다)
  bad := public.lf_shop_replay(p_user, p_request, 'pet', product, 1);
  if bad is not null then
    return bad || case when (bad ->> 'ok')::boolean then jsonb_build_object('pets', public.lf_pets_json(p_user)) else '{}'::jsonb end;
  end if;
  select unit_price into price from public.shop_products where product_id = product and trade_type = 'pet';
  if price is null then
    return jsonb_build_object('ok', false, 'code', 'not_for_sale');
  end if;
  -- 아래는 한 덩어리: 하나라도 실패하면 이 블록의 변경(기록·반려동물·도토리)이 모두 취소된다
  begin
    insert into public.shop_trades (user_id, request_id, village_id, trade_type, product_id, quantity, unit_price, total)
    values (p_user, p_request, p_village, 'pet', product, 1, price, price)
    on conflict (user_id, request_id) do nothing;
    if not found then
      bad := public.lf_shop_replay(p_user, p_request, 'pet', product, 1);
      return bad || case when (bad ->> 'ok')::boolean then jsonb_build_object('pets', public.lf_pets_json(p_user)) else '{}'::jsonb end;
    end if;
    -- 도토리를 먼저 잠근다 (같은 사람의 다른 거래·채집 보상과 순서대로)
    select currency into balance from public.player_progress where user_id = p_user for update;
    if balance < price then
      raise exception using errcode = 'P0001', message = 'not_enough_currency';
    end if;
    insert into public.owned_pets (user_id, pet_kind) values (p_user, p_kind)
    on conflict (user_id, pet_kind) do nothing;
    if not found then
      raise exception using errcode = 'P0001', message = 'already_owned';
    end if;
    -- 처음 산 반려동물이면 바로 데리고 다닌다 (이미 데리고 다니는 반려동물이 있으면 그대로)
    update public.player_progress
       set currency = currency - price,
           active_pet = coalesce(active_pet, p_kind),
           updated_at = now()
     where user_id = p_user;
  exception
    when sqlstate 'P0001' then
      return jsonb_build_object('ok', false, 'code', sqlerrm);
  end;
  select * into t from public.shop_trades where user_id = p_user and request_id = p_request;
  return jsonb_build_object(
    'ok', true,
    'trade', public.lf_shop_trade_json(t, false),
    'progress', public.lf_progress_json(p_user),
    'pets', public.lf_pets_json(p_user)
  );
end;
$$;

-- ───────────── 게임 서버용: 데리고 다닐 반려동물 ─────────────
create function public.lf_set_active_pet(p_user uuid, p_kind text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if p_kind is not null and not exists (select 1 from public.owned_pets where user_id = p_user and pet_kind = p_kind) then
    return jsonb_build_object('ok', false, 'code', 'not_owned');
  end if;
  update public.player_progress set active_pet = p_kind, updated_at = now() where user_id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;
  return jsonb_build_object('ok', true, 'pets', public.lf_pets_json(p_user));
end;
$$;

-- ───────────── 실행 권한 ─────────────
-- 게임 서버(service_role)는 세 함수만. 도우미는 아무도 직접 부를 수 없다 (브라우저 역할은 전부 불가)
revoke all on function
  public.lf_pets_json(uuid),
  public.lf_my_pets(uuid),
  public.lf_shop_buy_pet(uuid, uuid, uuid, text),
  public.lf_set_active_pet(uuid, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_my_pets(uuid),
  public.lf_shop_buy_pet(uuid, uuid, uuid, text),
  public.lf_set_active_pet(uuid, text)
to service_role;
