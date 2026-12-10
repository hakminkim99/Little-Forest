-- LITTLE FOREST 개인 집 시스템 2단계: 개인 집 생성·소유권·기본 인테리어
--
-- 저장하는 것
--  · personal_homes  : 사용자마다 개인 집 하나 (소유자 = 게임 서버가 JWT 로 검증한 사용자 id)
--  · home_furniture  : 개인 집에 놓인 가구 (공용 집 HOUSE_FURNITURE 와 완전히 별개)
--  · owned_furniture : 가진 가구 수량 (나중의 가구 보관함용. 지금은 지급 규칙이 없어 비어 있다)
--
-- 보안 원칙 (6~8단계와 같음, 더 엄격하게)
--  1) 브라우저 역할(anon/authenticated)은 세 표에 읽기·쓰기 권한이 모두 없다.
--     개인 집 배치는 게임 서버가 소유자에게만 보낸다 → 브라우저가 직접 읽을 필요가 없다.
--  2) 모든 변경은 lf_home_* 함수로만 → 게임 서버(service_role)만 실행할 수 있다.
--  3) 소유자 id 는 함수 인자(p_user)로만 들어온다. 게임 서버는 이 값에 클라가 보낸 값을 쓰지 않고
--     입장 때 검증한 JWT 의 사용자 id 만 넣는다. 한 번 정해진 owner_id 는 바꿀 수 없다 (trigger).
--
-- 값 규칙은 shared/src/world/homeFurniture.ts 와 같다 (가구 종류·좌표 범위·집당 최대 40개).
-- 좌표는 방 로컬 (방 한가운데 = 0,0 · x -5~5 · z -4~4), 회전은 라디안. 바닥 가구만이라 높이(y)는 저장하지 않는다.
-- 크기·충돌체는 저장하지 않는다: 언제나 공용 가구 크기표(FURNITURE_SPECS)에서 꺼낸다.

-- ───────────── 테이블 ─────────────

create table public.personal_homes (
  id uuid primary key default gen_random_uuid(),
  -- 사용자 한 명 = 집 하나. 사용자(auth.users → profiles)가 지워지면 집도 함께 지워진다
  owner_id uuid not null unique references public.profiles (id) on delete cascade,
  template text not null check (template ~ '^[a-z0-9-]{1,32}$'),
  template_version integer not null default 1 check (template_version > 0),
  name text check (name is null or char_length(btrim(name)) between 1 and 20),
  revision integer not null default 0 check (revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.home_furniture (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references public.personal_homes (id) on delete cascade,
  kind text not null check (kind in (
    'bed', 'nightstand', 'wardrobe', 'sofa', 'coffeeTable', 'bookshelf', 'desk',
    'chair', 'diningTable', 'kitchenShelf', 'plant', 'floorLamp', 'rug'
  )),
  -- between 은 NaN(어떤 수보다 큼)·Infinity 를 모두 거부한다
  x real not null check (x between -5 and 5),
  z real not null check (z between -4 and 4),
  rot_y real not null default 0 check (rot_y between -3.1416 and 3.1416),
  variant text check (variant is null or variant ~ '^[a-z0-9-]{1,24}$'),
  created_at timestamptz not null default now()
);
create index home_furniture_home_idx on public.home_furniture (home_id);

create table public.owned_furniture (
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in (
    'bed', 'nightstand', 'wardrobe', 'sofa', 'coffeeTable', 'bookshelf', 'desk',
    'chair', 'diningTable', 'kitchenShelf', 'plant', 'floorLamp', 'rug'
  )),
  quantity integer not null check (quantity between 0 and 999),
  updated_at timestamptz not null default now(),
  primary key (user_id, kind)
);

-- ───────────── 지켜야 할 규칙 (trigger) ─────────────

-- 개인 집의 id·소유자는 바꿀 수 없다 (service_role 이 실수로 update 해도 막힘)
create function public.lf_home_keep_owner() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.id is distinct from old.id or new.owner_id is distinct from old.owner_id then
    raise exception 'personal_homes.owner_id 와 id 는 바꿀 수 없어요' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger personal_homes_keep_owner before update on public.personal_homes
  for each row execute function public.lf_home_keep_owner();

-- 가구가 어느 집 것인지는 바꿀 수 없다 (다른 사람 집으로 옮기기 방지)
create function public.lf_home_furniture_keep_home() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.home_id is distinct from old.home_id then
    raise exception 'home_furniture.home_id 는 바꿀 수 없어요' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger home_furniture_keep_home before update on public.home_furniture
  for each row execute function public.lf_home_furniture_keep_home();

-- 집 하나에 가구는 40개까지. 같은 집에 동시에 넣어도 넘지 않도록 집 행을 잠그고 센다
create function public.lf_home_furniture_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.personal_homes where id = new.home_id for update;
  if (select count(*) from public.home_furniture where home_id = new.home_id) >= 40 then
    raise exception '집 하나에 가구는 40개까지예요' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger home_furniture_limit before insert on public.home_furniture
  for each row execute function public.lf_home_furniture_limit();

-- ───────────── 권한: 브라우저 역할은 아무것도 못 한다 ─────────────

alter table public.personal_homes enable row level security;
alter table public.home_furniture enable row level security;
alter table public.owned_furniture enable row level security;
-- 정책(policy)을 만들지 않는다 → RLS 를 지나지 않는 service_role 외에는 행이 하나도 보이지 않는다

revoke all on public.personal_homes, public.home_furniture, public.owned_furniture from public, anon, authenticated;
grant all on public.personal_homes, public.home_furniture, public.owned_furniture to service_role;

-- ───────────── 게임 서버 전용 함수 ─────────────

-- 이 사용자가 이 집 배치를 볼 수 있는지.
-- 지금은 소유자만. 친구 방문(6단계)을 만들 때 "유효한 초대를 받은 사람"을 여기에 더한다.
create function public.lf_home_can_view(p_user uuid, p_home uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.personal_homes h where h.id = p_home and h.owner_id = p_user);
$$;

-- 집 정보 + 가구 목록 (권한 검사는 부르는 쪽에서 끝낸 뒤에만 부른다)
create function public.lf_home_layout_json(p_home uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'homeId', h.id,
    'template', h.template,
    'templateVersion', h.template_version,
    'name', h.name,
    'revision', h.revision,
    'createdAt', h.created_at,
    'updatedAt', h.updated_at,
    'furniture', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'x', f.x, 'z', f.z,
                                                               'rotY', f.rot_y, 'variant', f.variant)
                                            order by f.created_at, f.id)
                             from public.home_furniture f where f.home_id = h.id), '[]'::jsonb)
  )
  from public.personal_homes h where h.id = p_home;
$$;

-- 내 개인 집 가져오기 (없으면 만들기).
--  · p_user: 게임 서버가 JWT 로 검증한 사용자 id (클라가 보낸 값이 아님)
--  · p_template·p_template_version·p_furniture: 서버 코드의 템플릿 (shared/src/world/homeTemplates.ts)
--  · 처음 만들 때만 템플릿 가구를 복사한다. 이미 있으면 DB 배치를 그대로 돌려준다 (템플릿이 바뀌어도 그대로).
--  · 함수 하나 = 트랜잭션 하나: 가구 한 줄이라도 규칙에 어긋나면 집까지 통째로 만들어지지 않는다.
--  · 같은 사용자가 동시에 불러도 owner_id unique + on conflict do nothing 으로 집은 하나만 생기고,
--    가구는 실제로 집을 만든 쪽만 넣는다.
create function public.lf_home_get_or_create(
  p_user uuid, p_template text, p_template_version integer, p_furniture jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_home uuid;
  created boolean := false;
begin
  if p_user is null or not exists (select 1 from public.profiles where id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_profile');
  end if;

  select h.id into v_home from public.personal_homes h where h.owner_id = p_user;
  if v_home is null then
    if p_template is null or p_furniture is null or jsonb_typeof(p_furniture) <> 'array'
       or jsonb_array_length(p_furniture) > 40 or octet_length(p_furniture::text) > 16384 then
      return jsonb_build_object('ok', false, 'code', 'invalid_template');
    end if;
    insert into public.personal_homes (owner_id, template, template_version)
    values (p_user, p_template, coalesce(p_template_version, 1))
    on conflict (owner_id) do nothing
    returning id into v_home;
    if v_home is not null then
      created := true;
      -- 템플릿 순서를 그대로 남기려고 created_at 을 1µs 씩 늘린다 (배치 목록은 created_at 순)
      insert into public.home_furniture (home_id, kind, x, z, rot_y, variant, created_at)
      select v_home, e ->> 'kind', (e ->> 'x')::real, (e ->> 'z')::real,
             coalesce((e ->> 'rotY')::real, 0), nullif(e ->> 'variant', ''),
             now() + (n * interval '1 microsecond')
        from jsonb_array_elements(p_furniture) with ordinality as t (e, n)
       order by n;
    else
      -- 동시에 들어온 다른 요청이 먼저 만들었다
      select h.id into v_home from public.personal_homes h where h.owner_id = p_user;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'created', created, 'home', public.lf_home_layout_json(v_home));
end;
$$;

-- 개인 집 배치 보기: 볼 수 있는 사람(지금은 소유자)만.
-- 없는 집과 남의 집은 같은 답(not_found)을 준다 → 다른 사람 집이 있는지조차 알 수 없다.
create function public.lf_home_layout(p_user uuid, p_home uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is null or p_home is null or not public.lf_home_can_view(p_user, p_home) then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'home', public.lf_home_layout_json(p_home));
end;
$$;

-- 함수 실행 권한: 게임 서버(service_role)는 두 함수만. 나머지(내부 도우미·trigger)는 아무도 직접 못 부른다
revoke all on function
  public.lf_home_keep_owner(),
  public.lf_home_furniture_keep_home(),
  public.lf_home_furniture_limit(),
  public.lf_home_can_view(uuid, uuid),
  public.lf_home_layout_json(uuid),
  public.lf_home_get_or_create(uuid, text, integer, jsonb),
  public.lf_home_layout(uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_home_get_or_create(uuid, text, integer, jsonb),
  public.lf_home_layout(uuid, uuid)
to service_role;
