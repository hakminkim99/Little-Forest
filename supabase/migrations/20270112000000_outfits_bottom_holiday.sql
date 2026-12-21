-- ============================================================================
-- Little Forest 업데이트 23-A: 옷에 "바지" 칸 + 천사·악마·크리스마스 옷
--
--  · profiles.outfit_bottom : 입은 바지 (null = 없음)
--  · outfit_prices          : 칸 목록에 'bottom' 을 더하고(check 넓히기), 판매 기간 sale_from·sale_to(한국 날짜, null = 언제나)
--                             새 옷 6벌 (shared/src/avatar/outfits.ts 의 OUTFITS 와 같아야 한다 — server/src/db/outfits.test.ts)
--  · lf_outfit_json         : 같은 키 + outfit.bottom (→ lf_enter_village 의 outfit 에도 bottom 이 들어간다)
--  · lf_outfit_buy          : 입력·반환 그대로, 판매 기간 밖이면 not_on_sale (아무것도 바뀌지 않는다)
--  · lf_outfit_wear         : 그대로 둔다 (예전 게임 코드가 부르면 바지는 건드리지 않는다)
--  · lf_outfit_wear4        : 새 함수 — 모자·옷·소품·바지 4칸을 한 번에 (service_role 만)
--
-- 운영 DB 순서: 이 파일을 먼저 실행한 뒤 코드를 배포한다 (예전 코드도 이 DB 에서 그대로 동작한다).
-- 두 번 실행하면 add column 에서 멈춘다 — 한 번만 실행할 것.
-- ============================================================================

-- ───────────── 바지 칸 ─────────────
alter table public.profiles
  add column outfit_bottom text check (outfit_bottom is null or outfit_bottom ~ '^[a-z0-9_]{1,30}$');

-- ───────────── 가격표: 칸 넓히기 + 판매 기간 ─────────────
do $$
declare
  c record;
begin
  -- slot 칸의 check (이름은 만들 때 자동으로 정해졌으므로 정의로 찾는다)
  for c in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'public.outfit_prices'::regclass
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) like '%slot%'
  loop
    execute format('alter table public.outfit_prices drop constraint %I', c.conname);
  end loop;
end;
$$;

alter table public.outfit_prices
  add constraint outfit_prices_slot_check check (slot in ('hat', 'top', 'acc', 'bottom')),
  add column sale_from date,
  add column sale_to date,
  add constraint outfit_prices_sale_check check ((sale_from is null) = (sale_to is null) and (sale_from is null or sale_from <= sale_to));

insert into public.outfit_prices (outfit_id, slot, price, sale_from, sale_to) values
  ('angel_dress', 'top', 200, null, null),
  ('angel_halo', 'hat', 180, null, null),
  ('devil_wings', 'top', 220, null, null),
  ('devil_tail', 'bottom', 160, null, null),
  ('santa_suit', 'top', 120, date '2026-12-20', date '2027-01-06'),
  ('santa_hat', 'hat', 80, date '2026-12-20', date '2027-01-06');

-- ───────────── 도우미: 같은 키 + bottom ─────────────
create or replace function public.lf_outfit_json(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'outfit', jsonb_build_object(
      'hat', coalesce((select p.outfit_hat from public.profiles p where p.id = p_user), ''),
      'top', coalesce((select p.outfit_top from public.profiles p where p.id = p_user), ''),
      'acc', coalesce((select p.outfit_acc from public.profiles p where p.id = p_user), ''),
      'bottom', coalesce((select p.outfit_bottom from public.profiles p where p.id = p_user), '')
    ),
    'owned', coalesce((select jsonb_agg(o.outfit_id order by o.bought_at, o.outfit_id)
                         from public.owned_outfits o where o.user_id = p_user), '[]'::jsonb)
  );
$$;

-- ───────────── 옷 사기: 판매 기간 확인을 더한다 (입력·반환 그대로) ─────────────
-- 반환: {ok, outfitId, price, duplicate?, progress, outfit: {outfit, owned}}
--   또는 {ok:false, code: bad_request | no_progress | request_conflict | not_for_sale | not_on_sale | free | already_owned | not_enough_currency}
create or replace function public.lf_outfit_buy(p_user uuid, p_request uuid, p_outfit text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.outfit_trades;
  def public.outfit_prices;
  have integer;
  today date := public.lf_daily_today();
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
  if def.sale_from is not null and (today < def.sale_from or today > def.sale_to) then
    return jsonb_build_object('ok', false, 'code', 'not_on_sale');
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

-- ───────────── 옷 입기 4칸 (칸마다 옷 id, null·'' = 벗기) ─────────────
-- 반환: {ok, outfit: {outfit, owned}} 또는 {ok:false, code: bad_request | not_owned | wrong_slot | no_profile}
-- 판매 기간은 보지 않는다 (산 옷은 기간이 끝나도 입는다)
create function public.lf_outfit_wear4(p_user uuid, p_hat text, p_top text, p_acc text, p_bottom text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  slots text[] := array['hat', 'top', 'acc', 'bottom'];
  ids text[] := array[nullif(p_hat, ''), nullif(p_top, ''), nullif(p_acc, ''), nullif(p_bottom, '')];
  def public.outfit_prices;
  i integer;
begin
  if p_user is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  for i in 1..4 loop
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
     set outfit_hat = ids[1], outfit_top = ids[2], outfit_acc = ids[3], outfit_bottom = ids[4], updated_at = now()
   where id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_profile');
  end if;
  return jsonb_build_object('ok', true, 'outfit', public.lf_outfit_json(p_user));
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)만, 도우미는 아무도 ─────────────
revoke all on function
  public.lf_outfit_json(uuid),
  public.lf_outfit_buy(uuid, uuid, text),
  public.lf_outfit_wear4(uuid, text, text, text, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_outfit_buy(uuid, uuid, text),
  public.lf_outfit_wear4(uuid, text, text, text, text)
to service_role;
