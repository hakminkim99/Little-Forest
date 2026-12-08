-- LITTLE FOREST 7단계: 플레이 데이터 저장
--
-- 저장하는 것
--  · 사용자: 닉네임(profiles.display_name), 캐릭터 이름·종류·색, 마지막 접속 시간
--  · 마을: 이름, 소유자, 생성일, 설정(settings jsonb), 놓인 장식물(placed_decorations)
--  · 진행: 재화·개인 설정(player_progress), 가방(inventory_items), 도감(collection_entries),
--          가진 장식물(owned_decorations), 마지막 위치(player_positions, 마을별)
--
-- 보안 원칙 (6단계와 같음)
--  1) 브라우저 역할(anon/authenticated)은 이 표들에 쓰기 권한이 없다. RLS 로 읽기도 "내 것 / 내 마을 것"만.
--  2) 모든 변경은 lf_* 함수로만 → 게임 서버(service_role)만 실행 가능.
--     재화·아이템·장식물이 꼬이지 않도록 여러 표를 바꾸는 일은 함수 하나(한 트랜잭션)로 한다.
--  3) 위치는 서버가 모아서 가끔 저장한다. 늦게 도착한 오래된 저장이 새 값을 덮지 않도록 시각을 비교한다.

-- ───────────── 테이블 ─────────────

alter table public.profiles
  add column character_name text check (character_name is null or char_length(character_name) between 1 and 10),
  add column species text check (species is null or species in ('rabbit', 'bear', 'cat')),
  add column color_id text check (color_id is null or color_id ~ '^[a-z0-9_-]{1,20}$'),
  add column last_seen_at timestamptz;

alter table public.villages
  add column settings jsonb not null default '{"welcomeMessage": "", "membersCanDecorate": true}'::jsonb
    check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) <= 2048),
  add column updated_at timestamptz not null default now();

create table public.player_progress (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  currency integer not null default 0 check (currency >= 0 and currency <= 100000000),
  settings jsonb not null default '{"mutedUserIds": [], "chatOpen": true}'::jsonb
    check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) <= 8192),
  settings_version integer not null default 1 check (settings_version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.inventory_items (
  user_id uuid not null references public.profiles (id) on delete cascade,
  item_id text not null check (item_id ~ '^[a-z0-9_]{1,40}$'),
  quantity integer not null check (quantity > 0 and quantity <= 9999),
  primary key (user_id, item_id)
);

create table public.collection_entries (
  user_id uuid not null references public.profiles (id) on delete cascade,
  item_id text not null check (item_id ~ '^[a-z0-9_]{1,40}$'),
  first_collected_at timestamptz not null default now(),
  primary key (user_id, item_id)
);

create table public.owned_decorations (
  user_id uuid not null references public.profiles (id) on delete cascade,
  item_id text not null check (item_id ~ '^[a-z0-9_]{1,40}$'),
  quantity integer not null check (quantity > 0 and quantity <= 999),
  primary key (user_id, item_id)
);

create table public.placed_decorations (
  id uuid primary key default gen_random_uuid(),
  village_id uuid not null references public.villages (id) on delete cascade,
  -- 놓은 사람이 탈퇴하면 장식물은 마을에 남는다 (치우면 관리자에게 돌아가지 않고 사라짐)
  placed_by uuid references public.profiles (id) on delete set null,
  item_id text not null check (item_id ~ '^[a-z0-9_]{1,40}$'),
  x real not null check (x between -40 and 40),
  z real not null check (z between -40 and 40),
  rot_y real not null default 0,
  placed_at timestamptz not null default now()
);
create index placed_decorations_village_idx on public.placed_decorations (village_id);

create table public.player_positions (
  user_id uuid not null references public.profiles (id) on delete cascade,
  village_id uuid not null references public.villages (id) on delete cascade,
  x real not null check (x between -40 and 40),
  z real not null check (z between -40 and 40),
  rot_y real not null default 0,
  updated_at timestamptz not null,
  primary key (user_id, village_id)
);

-- ───────────── RLS ─────────────

alter table public.player_progress enable row level security;
alter table public.inventory_items enable row level security;
alter table public.collection_entries enable row level security;
alter table public.owned_decorations enable row level security;
alter table public.placed_decorations enable row level security;
alter table public.player_positions enable row level security;

-- 개인 데이터: 나만 읽기 (쓰기는 서버만)
create policy "player_progress: read own" on public.player_progress
  for select to authenticated using (user_id = (select auth.uid()));
create policy "inventory_items: read own" on public.inventory_items
  for select to authenticated using (user_id = (select auth.uid()));
create policy "collection_entries: read own" on public.collection_entries
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owned_decorations: read own" on public.owned_decorations
  for select to authenticated using (user_id = (select auth.uid()));
create policy "player_positions: read own" on public.player_positions
  for select to authenticated using (user_id = (select auth.uid()));
-- 마을 공유 데이터: 같은 마을 구성원만 읽기
create policy "placed_decorations: members read" on public.placed_decorations
  for select to authenticated using (public.lf_is_member_of(village_id));

revoke all on public.player_progress, public.inventory_items, public.collection_entries,
  public.owned_decorations, public.placed_decorations, public.player_positions
  from anon, authenticated;
grant select on public.player_progress, public.inventory_items, public.collection_entries,
  public.owned_decorations, public.placed_decorations, public.player_positions
  to authenticated;
grant all on public.player_progress, public.inventory_items, public.collection_entries,
  public.owned_decorations, public.placed_decorations, public.player_positions
  to service_role;

-- profiles 에 새로 생긴 칸(캐릭터·접속 시간)은 브라우저가 바꿀 수 없다 (6단계: display_name 만 update 허용)

-- ───────────── 게임 서버 전용 함수 ─────────────

-- 내 진행 상황 한 덩어리 (서버가 나에게만 보내는 값)
create function public.lf_progress_json(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'currency', pp.currency,
    'settings', pp.settings,
    'settingsVersion', pp.settings_version,
    'inventory', coalesce((select jsonb_agg(jsonb_build_object('itemId', i.item_id, 'quantity', i.quantity) order by i.item_id)
                             from public.inventory_items i where i.user_id = p_user), '[]'::jsonb),
    'collection', coalesce((select jsonb_agg(jsonb_build_object('itemId', c.item_id, 'firstCollectedAt', c.first_collected_at)
                                             order by c.first_collected_at, c.item_id)
                              from public.collection_entries c where c.user_id = p_user), '[]'::jsonb),
    'decorations', coalesce((select jsonb_agg(jsonb_build_object('itemId', d.item_id, 'quantity', d.quantity) order by d.item_id)
                               from public.owned_decorations d where d.user_id = p_user), '[]'::jsonb)
  )
  from public.player_progress pp where pp.user_id = p_user;
$$;

-- 캐릭터 만들기/바꾸기 (값 검사는 서버가 먼저 하고, 표의 check 가 한 번 더)
create function public.lf_save_character(p_user uuid, p_name text, p_species text, p_color text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles
     set character_name = btrim(p_name), species = p_species, color_id = p_color, updated_at = now()
   where id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_profile');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- 마을 입장: 구성원 확인 + (처음이면) 진행 데이터 생성과 선물 지급 + 접속 시간 기록 + 불러오기
create function public.lf_enter_village(p_user uuid, p_village uuid, p_starter jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prof public.profiles;
  pos public.player_positions;
  created boolean := false;
  it jsonb;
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

  return jsonb_build_object(
    'ok', true,
    'isNew', created,
    'character', jsonb_build_object('name', prof.character_name, 'species', prof.species, 'colorId', prof.color_id),
    'position', case when pos.user_id is null then null
                     else jsonb_build_object('x', pos.x, 'z', pos.z, 'rotY', pos.rot_y, 'savedAt', pos.updated_at) end,
    'progress', public.lf_progress_json(p_user)
  );
end;
$$;

-- 진행 상황 다시 읽기
create function public.lf_get_progress(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  data jsonb := public.lf_progress_json(p_user);
begin
  if data is null then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;
  return jsonb_build_object('ok', true, 'progress', data);
end;
$$;

-- 위치 저장 (여러 명을 한 번에). 행: {userId, x, z, rotY, at(ms), left(bool)}
-- 더 최근 시각의 값만 반영 → 늦게 도착한 저장이 새 위치를 덮어쓰지 않는다
create function public.lf_save_positions(p_village uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  saved integer := 0;
  at_time timestamptz;
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 64 then
    return jsonb_build_object('ok', false, 'code', 'invalid_rows');
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    at_time := to_timestamp(((r ->> 'at')::double precision) / 1000.0);
    -- 구성원이 아니게 된 사람(권한 해제)의 위치는 저장하지 않는다
    continue when not exists (
      select 1 from public.village_members where village_id = p_village and user_id = (r ->> 'userId')::uuid);
    insert into public.player_positions as pp (user_id, village_id, x, z, rot_y, updated_at)
    values ((r ->> 'userId')::uuid, p_village, (r ->> 'x')::real, (r ->> 'z')::real, coalesce((r ->> 'rotY')::real, 0), at_time)
    on conflict (user_id, village_id) do update
      set x = excluded.x, z = excluded.z, rot_y = excluded.rot_y, updated_at = excluded.updated_at
      where pp.updated_at < excluded.updated_at;
    if found then
      saved := saved + 1;
    end if;
    if coalesce((r ->> 'left')::boolean, false) then
      update public.profiles set last_seen_at = greatest(coalesce(last_seen_at, at_time), at_time)
       where id = (r ->> 'userId')::uuid;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'saved', saved);
end;
$$;

-- 개인 설정 저장: 내가 마지막으로 본 번호(p_expected_version)와 같을 때만 → 아니면 최신 값을 돌려줌
create function public.lf_save_settings(p_user uuid, p_settings jsonb, p_expected_version integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pp public.player_progress;
begin
  select * into pp from public.player_progress where user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;
  if pp.settings_version <> p_expected_version then
    return jsonb_build_object('ok', false, 'code', 'conflict', 'settings', pp.settings, 'settingsVersion', pp.settings_version);
  end if;
  update public.player_progress
     set settings = p_settings, settings_version = settings_version + 1, updated_at = now()
   where user_id = p_user
   returning * into pp;
  return jsonb_build_object('ok', true, 'settings', pp.settings, 'settingsVersion', pp.settings_version);
end;
$$;

-- 마을 정보 + 놓인 장식물 (방을 만들 때 서버가 읽음)
create function public.lf_get_village(p_village uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object(
       'ok', true, 'id', v.id, 'name', v.name, 'ownerId', v.owner_id, 'createdAt', v.created_at, 'settings', v.settings,
       'decorations', coalesce((
         select jsonb_agg(jsonb_build_object(
           'id', d.id, 'itemId', d.item_id, 'x', d.x, 'z', d.z, 'rotY', d.rot_y,
           'placedBy', d.placed_by, 'placedByName', coalesce(p.display_name, ''), 'placedAt', d.placed_at
         ) order by d.placed_at)
         from public.placed_decorations d left join public.profiles p on p.id = d.placed_by
         where d.village_id = v.id), '[]'::jsonb))
     from public.villages v where v.id = p_village),
    jsonb_build_object('ok', false, 'code', 'not_found')
  );
$$;

-- 마을 이름·설정 바꾸기 (소유자만)
create function public.lf_update_village(p_user uuid, p_village uuid, p_name text, p_settings jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.villages;
  clean text := btrim(coalesce(p_name, ''));
begin
  if not public.lf_is_owner(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  if char_length(clean) < 1 or char_length(clean) > 20 then
    return jsonb_build_object('ok', false, 'code', 'invalid_name');
  end if;
  update public.villages set name = clean, settings = p_settings, updated_at = now()
   where id = p_village returning * into v;
  return jsonb_build_object('ok', true, 'name', v.name, 'settings', v.settings, 'ownerId', v.owner_id, 'createdAt', v.created_at);
end;
$$;

-- 장식물 놓기: 권한 확인 + 가진 개수 차감 + 배치를 한 번에
create function public.lf_place_decoration(
  p_user uuid, p_village uuid, p_item text, p_x real, p_z real, p_rot real, p_max integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  role_name text;
  allowed boolean;
  owned public.owned_decorations;
  d public.placed_decorations;
  who text;
begin
  select m.role into role_name from public.village_members m where m.village_id = p_village and m.user_id = p_user;
  if role_name is null then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  select coalesce((v.settings ->> 'membersCanDecorate')::boolean, true) into allowed from public.villages v where v.id = p_village;
  if role_name <> 'owner' and not allowed then
    return jsonb_build_object('ok', false, 'code', 'decorating_disabled');
  end if;
  -- 같은 마을에 동시에 여러 개를 놓아도 최대 개수를 넘지 않도록 마을 행을 잠근다
  perform 1 from public.villages where id = p_village for update;
  if (select count(*) from public.placed_decorations where village_id = p_village) >= p_max then
    return jsonb_build_object('ok', false, 'code', 'too_many_decorations');
  end if;
  select * into owned from public.owned_decorations where user_id = p_user and item_id = p_item for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_owned');
  end if;
  if owned.quantity <= 1 then
    delete from public.owned_decorations where user_id = p_user and item_id = p_item;
  else
    update public.owned_decorations set quantity = quantity - 1 where user_id = p_user and item_id = p_item;
  end if;
  insert into public.placed_decorations (village_id, placed_by, item_id, x, z, rot_y)
  values (p_village, p_user, p_item, p_x, p_z, coalesce(p_rot, 0))
  returning * into d;
  select display_name into who from public.profiles where id = p_user;
  return jsonb_build_object(
    'ok', true,
    'decoration', jsonb_build_object('id', d.id, 'itemId', d.item_id, 'x', d.x, 'z', d.z, 'rotY', d.rot_y,
                                     'placedBy', d.placed_by, 'placedByName', coalesce(who, ''), 'placedAt', d.placed_at),
    'progress', public.lf_progress_json(p_user)
  );
end;
$$;

-- 장식물 치우기: 놓은 사람 또는 마을 소유자만. 놓은 사람의 가방으로 돌아간다
create function public.lf_remove_decoration(p_user uuid, p_village uuid, p_decoration uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d public.placed_decorations;
begin
  if not exists (select 1 from public.village_members where village_id = p_village and user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  select * into d from public.placed_decorations where id = p_decoration and village_id = p_village for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if d.placed_by is distinct from p_user and not public.lf_is_owner(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  delete from public.placed_decorations where id = d.id;
  if d.placed_by is not null then
    insert into public.owned_decorations (user_id, item_id, quantity) values (d.placed_by, d.item_id, 1)
    on conflict (user_id, item_id) do update set quantity = least(public.owned_decorations.quantity + 1, 999);
  end if;
  return jsonb_build_object('ok', true, 'id', d.id, 'returnedTo', d.placed_by);
end;
$$;

-- 내 정보에 캐릭터 추가 (6단계 lf_get_me 교체)
create or replace function public.lf_get_me(p_user uuid, p_allow_create boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  prof public.profiles;
begin
  select * into prof from public.profiles where id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_profile');
  end if;
  return jsonb_build_object(
    'ok', true,
    'userId', prof.id,
    'displayName', prof.display_name,
    'character', case when prof.character_name is null or prof.species is null or prof.color_id is null then null
                      else jsonb_build_object('name', prof.character_name, 'species', prof.species, 'colorId', prof.color_id) end,
    'lastSeenAt', prof.last_seen_at,
    'villages', coalesce((
      select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'role', m.role) order by m.joined_at)
      from public.village_members m join public.villages v on v.id = m.village_id
      where m.user_id = p_user
    ), '[]'::jsonb),
    'canCreateVillage', not exists (select 1 from public.villages where owner_id = p_user)
      and (p_allow_create or not exists (select 1 from public.villages))
  );
end;
$$;

-- 함수 실행 권한: 게임 서버(service_role)만
revoke all on function
  public.lf_progress_json(uuid),
  public.lf_save_character(uuid, text, text, text),
  public.lf_enter_village(uuid, uuid, jsonb),
  public.lf_get_progress(uuid),
  public.lf_save_positions(uuid, jsonb),
  public.lf_save_settings(uuid, jsonb, integer),
  public.lf_get_village(uuid),
  public.lf_update_village(uuid, uuid, text, jsonb),
  public.lf_place_decoration(uuid, uuid, text, real, real, real, integer),
  public.lf_remove_decoration(uuid, uuid, uuid),
  public.lf_get_me(uuid, boolean)
from public, anon, authenticated;

grant execute on function
  public.lf_progress_json(uuid),
  public.lf_save_character(uuid, text, text, text),
  public.lf_enter_village(uuid, uuid, jsonb),
  public.lf_get_progress(uuid),
  public.lf_save_positions(uuid, jsonb),
  public.lf_save_settings(uuid, jsonb, integer),
  public.lf_get_village(uuid),
  public.lf_update_village(uuid, uuid, text, jsonb),
  public.lf_place_decoration(uuid, uuid, text, real, real, real, integer),
  public.lf_remove_decoration(uuid, uuid, uuid),
  public.lf_get_me(uuid, boolean)
to service_role;
