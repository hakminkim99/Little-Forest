-- 업데이트 22-A: 캐릭터 옷·모자 (꾸미기만 — 능력치 없음)
--
--  · profiles.outfit_hat / outfit_top / outfit_acc : 입은 옷 (null = 그 칸 없음)
--  · outfit_prices   : 옷 가격표 (shared/src/avatar/outfits.ts 의 OUTFITS 와 같아야 한다 — 테스트로 확인). price 0 = 무료(늘 가진 것으로 본다)
--  · owned_outfits   : 산 옷 (같은 옷은 한 사람에 하나, 되팔기 없음)
--  · outfit_trades   : 옷 구매 기록 (같은 요청 id 는 한 번만)
--  · lf_outfit_buy   : 진행도 잠금 → 같은 요청이면 기록된 결과 → 가격표·이미 가짐·도토리 확인 → 차감 + 가진 옷 + 기록 (한 트랜잭션, 실패하면 아무것도 안 바뀜)
--  · lf_outfit_wear  : 칸마다 가진 옷(무료 포함)·칸이 맞는지 확인, 하나라도 틀리면 아무것도 안 바꿈. null = 벗기
--  · lf_enter_village: create or replace — 같은 키 그대로 + 'outfit'·'ownedOutfits' 키만 더한다
--
-- 기존 함수의 입력·반환 형식은 바꾸지 않는다 (키만 더한다). 예전 게임 코드는 새 키를 읽지 않으므로 옷 없이 그대로 보인다.
-- 운영 DB 순서: 이 파일을 먼저 실행한 뒤 코드를 배포한다. 두 번 실행하면 create table 에서 멈춘다 — 한 번만 실행할 것.
-- 모든 함수는 게임 서버(service_role)만 부른다. p_user 는 게임 서버가 JWT 로 검증한 사용자 id 만 넣는다.

alter table public.profiles
  add column outfit_hat text check (outfit_hat is null or outfit_hat ~ '^[a-z0-9_]{1,30}$'),
  add column outfit_top text check (outfit_top is null or outfit_top ~ '^[a-z0-9_]{1,30}$'),
  add column outfit_acc text check (outfit_acc is null or outfit_acc ~ '^[a-z0-9_]{1,30}$');

-- ───────────── 가격표 ─────────────
create table public.outfit_prices (
  outfit_id text primary key check (outfit_id ~ '^[a-z0-9_]{1,30}$'),
  slot text not null check (slot in ('hat', 'top', 'acc')),
  price integer not null check (price between 0 and 9999)
);

insert into public.outfit_prices (outfit_id, slot, price) values
  ('straw_hat', 'hat', 0),
  ('flower_crown', 'hat', 40),
  ('knit_hat', 'hat', 60),
  ('acorn_cap', 'hat', 80),
  ('wizard_hat', 'hat', 150),
  ('stripe_tee', 'top', 0),
  ('overalls', 'top', 50),
  ('raincoat', 'top', 70),
  ('hanbok_vest', 'top', 100),
  ('wool_sweater', 'top', 90),
  ('red_scarf', 'acc', 0),
  ('ribbon', 'acc', 30),
  ('round_glasses', 'acc', 40),
  ('bow_tie', 'acc', 50),
  ('flower_earrings', 'acc', 60);

-- ───────────── 가진 옷 · 구매 기록 ─────────────
create table public.owned_outfits (
  user_id uuid not null references public.profiles (id) on delete cascade,
  outfit_id text not null references public.outfit_prices (outfit_id),
  bought_at timestamptz not null default now(),
  primary key (user_id, outfit_id)
);

create table public.outfit_trades (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  outfit_id text not null references public.outfit_prices (outfit_id),
  price integer not null check (price between 1 and 9999),
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);

alter table public.outfit_prices enable row level security;
alter table public.owned_outfits enable row level security;
alter table public.outfit_trades enable row level security;
revoke all on public.outfit_prices, public.owned_outfits, public.outfit_trades from public, anon, authenticated;
grant all on public.outfit_prices, public.owned_outfits, public.outfit_trades to service_role;

-- ───────────── 도우미 (직접 부를 수 없음) ─────────────
create function public.lf_outfit_json(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'outfit', jsonb_build_object(
      'hat', coalesce((select p.outfit_hat from public.profiles p where p.id = p_user), ''),
      'top', coalesce((select p.outfit_top from public.profiles p where p.id = p_user), ''),
      'acc', coalesce((select p.outfit_acc from public.profiles p where p.id = p_user), '')
    ),
    'owned', coalesce((select jsonb_agg(o.outfit_id order by o.bought_at, o.outfit_id)
                         from public.owned_outfits o where o.user_id = p_user), '[]'::jsonb)
  );
$$;

-- ───────────── 옷 사기 ─────────────
-- 반환: {ok, outfitId, price, duplicate?, progress, outfit: {outfit, owned}}
--   또는 {ok:false, code: bad_request | no_progress | request_conflict | not_for_sale | free | already_owned | not_enough_currency}
create function public.lf_outfit_buy(p_user uuid, p_request uuid, p_outfit text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.outfit_trades;
  def public.outfit_prices;
  have integer;
begin
  if p_user is null or p_request is null or coalesce(p_outfit, '') !~ '^[a-z0-9_]{1,30}$' then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  -- 같은 사람의 구매는 진행도 행을 잠가 차례로 (같은 요청이 동시에 와도 한 번에 하나)
  select currency into have from public.player_progress where user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;
  select * into prev from public.outfit_trades where user_id = p_user and request_id = p_request;
  if found then
    if prev.outfit_id <> p_outfit then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'outfitId', prev.outfit_id, 'price', prev.price,
      'progress', public.lf_progress_json(p_user), 'outfit', public.lf_outfit_json(p_user));
  end if;
  select * into def from public.outfit_prices where outfit_id = p_outfit;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_for_sale');
  end if;
  if def.price = 0 then
    return jsonb_build_object('ok', false, 'code', 'free');
  end if;
  if exists (select 1 from public.owned_outfits where user_id = p_user and outfit_id = p_outfit) then
    return jsonb_build_object('ok', false, 'code', 'already_owned');
  end if;
  if have < def.price then
    return jsonb_build_object('ok', false, 'code', 'not_enough_currency');
  end if;
  update public.player_progress set currency = currency - def.price, updated_at = now() where user_id = p_user;
  insert into public.owned_outfits (user_id, outfit_id) values (p_user, p_outfit);
  insert into public.outfit_trades (user_id, request_id, outfit_id, price) values (p_user, p_request, p_outfit, def.price);
  return jsonb_build_object('ok', true, 'outfitId', p_outfit, 'price', def.price,
    'progress', public.lf_progress_json(p_user), 'outfit', public.lf_outfit_json(p_user));
end;
$$;

-- ───────────── 옷 입기 (칸마다 옷 id, null = 벗기) ─────────────
-- 반환: {ok, outfit: {outfit, owned}} 또는 {ok:false, code: bad_request | not_owned | wrong_slot | no_profile}
create function public.lf_outfit_wear(p_user uuid, p_hat text, p_top text, p_acc text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  slots text[] := array['hat', 'top', 'acc'];
  ids text[] := array[nullif(p_hat, ''), nullif(p_top, ''), nullif(p_acc, '')];
  def public.outfit_prices;
  i integer;
begin
  if p_user is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  for i in 1..3 loop
    if ids[i] is not null then
      if ids[i] !~ '^[a-z0-9_]{1,30}$' then
        return jsonb_build_object('ok', false, 'code', 'bad_request');
      end if;
      select * into def from public.outfit_prices where outfit_id = ids[i];
      if not found then
        return jsonb_build_object('ok', false, 'code', 'not_owned');
      end if;
      if def.slot <> slots[i] then
        return jsonb_build_object('ok', false, 'code', 'wrong_slot');
      end if;
      if def.price > 0 and not exists (select 1 from public.owned_outfits where user_id = p_user and outfit_id = ids[i]) then
        return jsonb_build_object('ok', false, 'code', 'not_owned');
      end if;
    end if;
  end loop;
  update public.profiles
     set outfit_hat = ids[1], outfit_top = ids[2], outfit_acc = ids[3], updated_at = now()
   where id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_profile');
  end if;
  return jsonb_build_object('ok', true, 'outfit', public.lf_outfit_json(p_user));
end;
$$;

-- ───────────── 마을 입장: 같은 키 + outfit · ownedOutfits ─────────────
create or replace function public.lf_enter_village(p_user uuid, p_village uuid, p_starter jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prof public.profiles;
  pos public.player_positions;
  created boolean := false;
  it jsonb;
  dress jsonb;
begin
  if not exists (select 1 from public.village_members where village_id = p_village and user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  select * into prof from public.profiles where id = p_user;
  if prof.character_name is null or prof.species is null or prof.color_id is null then
    return jsonb_build_object('ok', false, 'code', 'no_character');
  end if;

  -- 처음 접속: 진행 데이터 + 선물. 동시에 두 창으로 들어와도 on conflict 로 한 번만 생긴다
  insert into public.player_progress (user_id, currency)
  values (p_user, greatest(coalesce((p_starter ->> 'currency')::integer, 0), 0))
  on conflict (user_id) do nothing;
  created := found;
  if created then
    for it in select * from jsonb_array_elements(coalesce(p_starter -> 'items', '[]'::jsonb)) loop
      insert into public.inventory_items (user_id, item_id, quantity)
      values (p_user, it ->> 'itemId', (it ->> 'quantity')::integer)
      on conflict (user_id, item_id) do update set quantity = public.inventory_items.quantity + excluded.quantity;
      insert into public.collection_entries (user_id, item_id) values (p_user, it ->> 'itemId')
      on conflict do nothing;
    end loop;
    for it in select * from jsonb_array_elements(coalesce(p_starter -> 'decorations', '[]'::jsonb)) loop
      insert into public.owned_decorations (user_id, item_id, quantity)
      values (p_user, it ->> 'itemId', (it ->> 'quantity')::integer)
      on conflict (user_id, item_id) do update set quantity = public.owned_decorations.quantity + excluded.quantity;
    end loop;
  end if;

  update public.profiles set last_seen_at = now() where id = p_user;
  select * into pos from public.player_positions where user_id = p_user and village_id = p_village;
  dress := public.lf_outfit_json(p_user);

  return jsonb_build_object(
    'ok', true,
    'isNew', created,
    'character', jsonb_build_object('name', prof.character_name, 'species', prof.species, 'colorId', prof.color_id),
    'position', case when pos.user_id is null then null
                     else jsonb_build_object('x', pos.x, 'z', pos.z, 'rotY', pos.rot_y, 'savedAt', pos.updated_at) end,
    'progress', public.lf_progress_json(p_user),
    'outfit', dress -> 'outfit',
    'ownedOutfits', dress -> 'owned'
  );
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)만, 도우미는 아무도 ─────────────
revoke all on function
  public.lf_outfit_json(uuid),
  public.lf_outfit_buy(uuid, uuid, text),
  public.lf_outfit_wear(uuid, text, text, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_outfit_buy(uuid, uuid, text),
  public.lf_outfit_wear(uuid, text, text, text)
to service_role;
