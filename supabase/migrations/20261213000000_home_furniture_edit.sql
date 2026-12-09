-- LITTLE FOREST 개인 집 시스템 4-1단계: 가구 편집 DB (놓기 · 옮기기/돌리기 · 넣기)
--
-- 규칙
--  · 가구 종류별 전체 개수 = 집에 놓인 개수 + 보관함(owned_furniture) 수량. 편집으로는 늘거나 줄지 않는다.
--      놓기: 보관함 −1, 가구 +1 / 넣기: 가구 −1, 보관함 +1 / 옮기기·돌리기: 수량 그대로
--    기본 가구 17개도 일반 가구다 (넣으면 보관함으로, 다시 놓을 수 있다). 지급·초기화 기능은 없다.
--  · 집은 p_user(게임 서버가 JWT 로 검증한 사용자) 의 집으로만 정한다. 집 id·소유자 id 는 인자로 받지 않는다.
--  · 회전은 90° 단계(0~3)로만 받는다. 저장은 지금처럼 라디안: 0 → 0, 1 → π/2, 2 → π, 3 → −π/2
--    (−π~π 범위 규칙을 지키려고 3단계는 3π/2 대신 −π/2. homeTemplates 의 −QUARTER 와 같다)
--  · 모든 편집은 예상 revision 을 받는다. 집 행을 FOR UPDATE 로 잠근 뒤 비교 → 다르면 conflict.
--    성공한 편집만 revision + 1. 같은 요청이 두 번 와도 두 번째는 revision 이 달라 conflict → 두 번 적용되지 않는다.
--    (요청 id 표를 따로 두지 않는다: 편집하는 사람이 소유자 한 명뿐이고, 결과에 새 revision·배치가 함께 오므로
--     conflict 를 받으면 서버가 최신 배치로 다시 맞추면 된다)
--  · 실패는 예외가 아니라 {ok:false, code} 로 돌려준다 → 함수 하나 = 트랜잭션 하나라 실패한 요청은 아무것도 바꾸지 않는다.
--    (예상 못 한 DB 오류는 예외 → 트랜잭션 전체 취소, 서버가 internal_error 로 바꿔 SQL 내용은 숨긴다)
--  · 가구끼리 겹침·현관 통로·걸을 곳 연결은 게임 서버가 shared 규칙으로 먼저 검사한다 (4-2·4-3단계).
--    DB 는 "방 밖으로 튀어나오지 않음"까지 다시 검사한다 (가구 크기는 아래 lf_home_furniture_size, shared 와 같은지 테스트).
--
-- 20261211000000·20261212000000 파일은 고치지 않는다. 표 구조도 바꾸지 않는다 (함수만 더한다).

-- ───────────── 도우미 (직접 부를 수 없음) ─────────────

-- 가구 바닥 크기 (shared/src/world/interior.ts FURNITURE_SPECS 의 width·depth 와 같아야 한다 — 테스트로 확인)
create function public.lf_home_furniture_size(p_kind text, out w double precision, out d double precision)
language sql immutable set search_path = '' as $$
  select v.w, v.d from (values
    ('bed', 1.2, 2.0), ('nightstand', 0.48, 0.42), ('wardrobe', 1.1, 0.6), ('sofa', 1.8, 0.8),
    ('coffeeTable', 1.0, 0.55), ('bookshelf', 0.8, 0.4), ('desk', 1.1, 0.55), ('chair', 0.46, 0.46),
    ('diningTable', 1.0, 0.8), ('kitchenShelf', 1.6, 0.5), ('plant', 0.54, 0.54), ('floorLamp', 0.36, 0.36),
    ('rug', 1.4, 1.0)
  ) as v (k, w, d) where v.k = p_kind;
$$;

-- 회전 단계 → 라디안 (0~3 이 아니면 null)
create function public.lf_home_rot_from_step(p_step integer) returns real
language sql immutable set search_path = '' as $$
  select case p_step when 0 then 0::real when 1 then (pi() / 2)::real when 2 then pi()::real when 3 then (-pi() / 2)::real end;
$$;

-- 자리 검사: 숫자인지 + 가구 바닥이 방(x −5~5, z −4~4) 안에 다 들어오는지. 90° 단계라 폭·깊이가 서로 바뀔 뿐이다
create function public.lf_home_position_ok(p_kind text, p_x double precision, p_z double precision, p_step integer) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  s record;
  hx double precision;
  hz double precision;
begin
  if p_x is null or p_z is null or p_x = 'NaN'::float8 or p_z = 'NaN'::float8 then
    return false;
  end if;
  select * into s from public.lf_home_furniture_size(p_kind);
  if s.w is null then
    return false;
  end if;
  if p_step in (0, 2) then hx := s.w / 2; hz := s.d / 2; else hx := s.d / 2; hz := s.w / 2; end if;
  return p_x - hx >= -5 - 1e-6 and p_x + hx <= 5 + 1e-6 and p_z - hz >= -4 - 1e-6 and p_z + hz <= 4 + 1e-6;
end;
$$;

-- 편집 앞부분 공통: 내 집을 잠그고 revision 확인. 문제가 있으면 실패 jsonb, 없으면 null (v_home 에 집 id)
create function public.lf_home_lock_for_edit(p_user uuid, p_expected_revision integer, out v_home uuid, out v_fail jsonb)
language plpgsql set search_path = '' as $$
declare
  h public.personal_homes;
begin
  if p_user is null or p_expected_revision is null or p_expected_revision < 0 then
    v_fail := jsonb_build_object('ok', false, 'code', 'invalid_state');
    return;
  end if;
  select * into h from public.personal_homes where owner_id = p_user for update;
  if not found then
    v_fail := jsonb_build_object('ok', false, 'code', 'not_found');
    return;
  end if;
  if h.revision <> p_expected_revision then
    v_fail := jsonb_build_object('ok', false, 'code', 'conflict', 'revision', h.revision);
    return;
  end if;
  v_home := h.id;
end;
$$;

-- 성공한 편집의 마무리: revision + 1, 최신 배치 돌려주기
create function public.lf_home_finish_edit(p_home uuid, p_extra jsonb) returns jsonb
language plpgsql set search_path = '' as $$
begin
  update public.personal_homes set revision = revision + 1, updated_at = now() where id = p_home;
  return jsonb_build_object('ok', true, 'home', public.lf_home_layout_json(p_home)) || coalesce(p_extra, '{}'::jsonb);
end;
$$;

-- ───────────── 게임 서버용 함수 ─────────────

-- A. 놓기: 보관함에서 꺼내 내 집 (x, z) 에 회전 단계 p_rot_step 으로
create function public.lf_home_place_furniture(
  p_user uuid, p_expected_revision integer, p_kind text, p_x double precision, p_z double precision, p_rot_step integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_home uuid;
  v_fail jsonb;
  owned public.owned_furniture;
  next_order integer;
  r record;
  i integer := 0;
  new_id uuid;
begin
  -- 입력 형식 (잠그기 전에)
  if p_kind is null or (select s.w from public.lf_home_furniture_size(p_kind) s) is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_furniture');
  end if;
  if p_rot_step is null or public.lf_home_rot_from_step(p_rot_step) is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_rotation');
  end if;
  if not public.lf_home_position_ok(p_kind, p_x, p_z, p_rot_step) then
    return jsonb_build_object('ok', false, 'code', 'invalid_position');
  end if;

  select l.v_home, l.v_fail into v_home, v_fail from public.lf_home_lock_for_edit(p_user, p_expected_revision) l;
  if v_fail is not null then
    return v_fail;
  end if;

  if (select count(*) from public.home_furniture where home_id = v_home) >= 40 then
    return jsonb_build_object('ok', false, 'code', 'layout_limit');
  end if;

  select * into owned from public.owned_furniture where user_id = p_user and kind = p_kind for update;
  if not found or owned.quantity < 1 then
    return jsonb_build_object('ok', false, 'code', 'insufficient_quantity');
  end if;
  if owned.quantity = 1 then
    delete from public.owned_furniture where user_id = p_user and kind = p_kind;
  else
    update public.owned_furniture set quantity = quantity - 1, updated_at = now() where user_id = p_user and kind = p_kind;
  end if;

  -- 새 가구는 목록 맨 뒤. 번호가 끝(9999)에 닿았으면 순서는 그대로 두고 0부터 다시 매긴다
  -- (작은 번호부터 차례로 낮추므로 같은 집 안 번호 unique 를 어기지 않는다)
  next_order := coalesce((select max(sort_order) + 1 from public.home_furniture where home_id = v_home), 0);
  if next_order > 9999 then
    for r in select id, sort_order from public.home_furniture where home_id = v_home order by sort_order, id loop
      if r.sort_order <> i then
        update public.home_furniture set sort_order = i where id = r.id;
      end if;
      i := i + 1;
    end loop;
    next_order := i;
  end if;

  insert into public.home_furniture (home_id, kind, x, z, rot_y, sort_order)
  values (v_home, p_kind, p_x::real, p_z::real, public.lf_home_rot_from_step(p_rot_step), next_order)
  returning id into new_id;

  return public.lf_home_finish_edit(v_home, jsonb_build_object('furnitureId', new_id));
end;
$$;

-- B. 옮기기·돌리기: 내 집에 있는 가구 하나의 x, z, rot_y 만 바꾼다 (수량 그대로)
create function public.lf_home_move_furniture(
  p_user uuid, p_expected_revision integer, p_furniture text, p_x double precision, p_z double precision, p_rot_step integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_home uuid;
  v_fail jsonb;
  f public.home_furniture;
begin
  if p_furniture is null or p_furniture !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_furniture');
  end if;
  if p_rot_step is null or public.lf_home_rot_from_step(p_rot_step) is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_rotation');
  end if;

  select l.v_home, l.v_fail into v_home, v_fail from public.lf_home_lock_for_edit(p_user, p_expected_revision) l;
  if v_fail is not null then
    return v_fail;
  end if;

  -- 내 집 가구만. 남의 집 가구와 없는 가구는 같은 답 → 다른 집 가구가 있는지조차 알 수 없다
  select * into f from public.home_furniture where id = p_furniture::uuid and home_id = v_home for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  -- 종류는 DB 에 있는 값으로 (클라가 말한 종류를 쓰지 않는다)
  if not public.lf_home_position_ok(f.kind, p_x, p_z, p_rot_step) then
    return jsonb_build_object('ok', false, 'code', 'invalid_position');
  end if;

  update public.home_furniture
     set x = p_x::real, z = p_z::real, rot_y = public.lf_home_rot_from_step(p_rot_step)
   where id = f.id;

  return public.lf_home_finish_edit(v_home, jsonb_build_object('furnitureId', f.id));
end;
$$;

-- C. 넣기: 내 집 가구 하나를 지우고 그 종류를 보관함에 +1 (999 를 넘으면 통째로 거부 — 잘라서 없애지 않는다)
create function public.lf_home_remove_furniture(p_user uuid, p_expected_revision integer, p_furniture text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_home uuid;
  v_fail jsonb;
  f public.home_furniture;
  owned public.owned_furniture;
begin
  if p_furniture is null or p_furniture !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_furniture');
  end if;

  select l.v_home, l.v_fail into v_home, v_fail from public.lf_home_lock_for_edit(p_user, p_expected_revision) l;
  if v_fail is not null then
    return v_fail;
  end if;

  select * into f from public.home_furniture where id = p_furniture::uuid and home_id = v_home for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  select * into owned from public.owned_furniture where user_id = p_user and kind = f.kind for update;
  if found and owned.quantity >= 999 then
    return jsonb_build_object('ok', false, 'code', 'inventory_limit');
  end if;

  -- 지우기와 보관함 +1 은 같은 트랜잭션 (함수 하나) — 둘 중 하나만 되는 일은 없다
  delete from public.home_furniture where id = f.id;
  if owned.user_id is null then
    insert into public.owned_furniture (user_id, kind, quantity) values (p_user, f.kind, 1);
  else
    update public.owned_furniture set quantity = quantity + 1, updated_at = now() where user_id = p_user and kind = f.kind;
  end if;

  return public.lf_home_finish_edit(v_home, jsonb_build_object('furnitureId', f.id, 'kind', f.kind));
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)는 세 함수만. 도우미는 아무도 직접 못 부른다 ─────────────

revoke all on function
  public.lf_home_furniture_size(text),
  public.lf_home_rot_from_step(integer),
  public.lf_home_position_ok(text, double precision, double precision, integer),
  public.lf_home_lock_for_edit(uuid, integer),
  public.lf_home_finish_edit(uuid, jsonb),
  public.lf_home_place_furniture(uuid, integer, text, double precision, double precision, integer),
  public.lf_home_move_furniture(uuid, integer, text, double precision, double precision, integer),
  public.lf_home_remove_furniture(uuid, integer, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_home_place_furniture(uuid, integer, text, double precision, double precision, integer),
  public.lf_home_move_furniture(uuid, integer, text, double precision, double precision, integer),
  public.lf_home_remove_furniture(uuid, integer, text)
to service_role;
