-- 업데이트 19-A: 반려동물 돌봄 — 간식 · 이름 · 친밀도
--
--  · owned_pets.affinity : 친밀도 점수 (단계 ♥ 1~5 는 shared/src/data/petCare.ts 의 affinityLevel 이 점수로 계산)
--  · pet_treats          : 간식이 될 수 있는 아이템 (shared 의 PET_TREAT_ITEMS 와 같아야 한다 — 일치 테스트)
--  · pet_care_daily      : 반려동물 한 마리의 하루(한국 시간) 기록 {쓰다듬기 점수, 간식 횟수, 공놀이 점수, 보물 줍기 횟수, 오른 점수}.
--                          plays·digs 는 19-B(공놀이·보물 찾기)에서 쓴다.
--  · pet_care_events     : 간식 요청 id (같은 요청은 한 번만)
--  · lf_pet_feed         : 가방에서 간식 1개 차감 + 친밀도 올림 + 오늘 기록을 한 트랜잭션에서
--  · lf_pet_touch        : 쓰다듬기(touch)·공놀이(play) 친밀도 (하루 한도까지만)
--  · lf_pet_rename       : 이름 짓기·지우기
--  · lf_pets_json        : create or replace — 같은 키에 affinity·treatsToday·touchToday 만 더한다 (옛 코드가 읽어도 괜찮다)
--
-- 운영 DB 는 이미 돌아가고 있다: 칸·표를 더하고 함수를 바꾸기만 한다 (기존 함수의 입력·반환은 그대로).
-- 서버(service_role)만 새 함수를 부르고, 브라우저 역할은 새 표를 읽지도 쓰지도 못한다.

-- ───────────── 표·칸 ─────────────
alter table public.owned_pets
  add column affinity integer not null default 0 check (affinity between 0 and 100000);

create table public.pet_treats (
  item_id text primary key check (item_id ~ '^[a-z0-9_]{1,40}$')
);
insert into public.pet_treats (item_id) values
  ('apple'), ('crucian'), ('minnow'), ('peach'), ('raspberry'), ('sunflower');

create table public.pet_care_daily (
  user_id uuid not null,
  pet_kind text not null,
  -- 한국 시간 날짜 (lf_daily_today)
  day date not null,
  -- 쓰다듬기로 오른 친밀도 점수 (하루 한도는 서버가 넘기는 p_cap)
  pets integer not null default 0 check (pets >= 0),
  -- 간식으로 친밀도가 오른 횟수
  treats integer not null default 0 check (treats >= 0),
  -- 공놀이로 오른 친밀도 점수 (19-B)
  plays integer not null default 0 check (plays >= 0),
  -- 보물 줍기 횟수 (19-B)
  digs integer not null default 0 check (digs >= 0),
  -- 이날 오른 친밀도 합계
  gain integer not null default 0 check (gain >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, pet_kind, day),
  -- 반려동물이 지워지면 기록도 함께
  foreign key (user_id, pet_kind) references public.owned_pets (user_id, pet_kind) on delete cascade
);

create table public.pet_care_events (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  pet_kind text not null,
  item_id text not null,
  gain integer not null check (gain >= 0),
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);

-- 브라우저(anon/authenticated)는 새 표를 읽지도 쓰지도 못한다. 게임 서버(service_role)만
alter table public.pet_treats enable row level security;
alter table public.pet_care_daily enable row level security;
alter table public.pet_care_events enable row level security;
revoke all on public.pet_treats, public.pet_care_daily, public.pet_care_events from public, anon, authenticated;
grant all on public.pet_treats, public.pet_care_daily, public.pet_care_events to service_role;

-- ───────────── 도우미 ─────────────
-- 내 반려동물 {pets: [{kind, nickname, acquiredAt, affinity, treatsToday, touchToday}], activePet}
create or replace function public.lf_pets_json(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'pets', coalesce((
      select jsonb_agg(jsonb_build_object(
               'kind', o.pet_kind,
               'nickname', o.nickname,
               'acquiredAt', o.acquired_at,
               'affinity', o.affinity,
               'treatsToday', coalesce(d.treats, 0),
               'touchToday', coalesce(d.pets, 0)
             ) order by o.acquired_at, o.pet_kind)
        from public.owned_pets o
        left join public.pet_care_daily d
          on d.user_id = o.user_id and d.pet_kind = o.pet_kind and d.day = public.lf_daily_today()
       where o.user_id = p_user
    ), '[]'::jsonb),
    'activePet', (select pp.active_pet from public.player_progress pp where pp.user_id = p_user)
  );
$$;

-- ───────────── 게임 서버용 ─────────────

-- 간식 주기. p_gain(이 간식으로 오르는 점수)·p_cap(하루 간식 수)은 게임 서버(shared 표)가 넘기고, 여기서는 터무니없는 값만 거른다.
-- 같은 요청 id 는 한 번만. 가방에 없거나·간식이 아니거나·가진 반려동물이 아니거나·오늘 한도를 넘으면 아무것도 바뀌지 않는다.
create function public.lf_pet_feed(p_user uuid, p_request uuid, p_pet text, p_item text, p_gain integer, p_cap integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.pet_care_events;
  today date := public.lf_daily_today();
  have integer;
  cur integer;
  used integer;
  next_affinity integer;
begin
  if p_user is null or p_request is null or p_pet is null or p_item is null
     or p_gain is null or p_gain not between 1 and 10 or p_cap is null or p_cap not between 1 and 20 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not exists (select 1 from public.pet_treats where item_id = p_item) then
    return jsonb_build_object('ok', false, 'code', 'not_treat');
  end if;

  -- 가방 행을 잠근다 (같은 사람이 같은 간식을 동시에 줘도 차례로)
  select quantity into have from public.inventory_items where user_id = p_user and item_id = p_item for update;

  select * into prev from public.pet_care_events where user_id = p_user and request_id = p_request;
  if found then
    if prev.pet_kind <> p_pet or prev.item_id <> p_item then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'itemId', prev.item_id, 'gain', prev.gain,
                              'pets', public.lf_pets_json(p_user), 'progress', public.lf_progress_json(p_user));
  end if;

  -- 반려동물 행을 잠근다 (같은 반려동물의 간식·쓰다듬기·이름이 차례로)
  select affinity into cur from public.owned_pets where user_id = p_user and pet_kind = p_pet for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_owned');
  end if;
  if coalesce(have, 0) < 1 then
    return jsonb_build_object('ok', false, 'code', 'no_item');
  end if;
  select treats into used from public.pet_care_daily where user_id = p_user and pet_kind = p_pet and day = today;
  if coalesce(used, 0) >= p_cap then
    return jsonb_build_object('ok', false, 'code', 'full');
  end if;

  -- 여기부터는 모두 한 트랜잭션: 하나라도 실패하면 함께 취소된다
  if have > 1 then
    update public.inventory_items set quantity = quantity - 1 where user_id = p_user and item_id = p_item;
  else
    delete from public.inventory_items where user_id = p_user and item_id = p_item;
  end if;
  next_affinity := least(100000, cur + p_gain);
  update public.owned_pets set affinity = next_affinity where user_id = p_user and pet_kind = p_pet;
  insert into public.pet_care_daily (user_id, pet_kind, day, treats, gain)
  values (p_user, p_pet, today, 1, next_affinity - cur)
  on conflict (user_id, pet_kind, day)
  do update set treats = public.pet_care_daily.treats + 1,
                gain = public.pet_care_daily.gain + excluded.gain,
                updated_at = now();
  insert into public.pet_care_events (user_id, request_id, pet_kind, item_id, gain)
  values (p_user, p_request, p_pet, p_item, next_affinity - cur);

  return jsonb_build_object('ok', true, 'itemId', p_item, 'gain', next_affinity - cur,
                            'pets', public.lf_pets_json(p_user), 'progress', public.lf_progress_json(p_user));
end;
$$;

-- 쓰다듬기(touch)·공놀이(play)로 친밀도 올리기. 하루 한도(p_cap, 오른 점수 기준)까지만 오르고, 넘으면 gain 0 으로 돌려준다 (오류가 아님).
create function public.lf_pet_touch(p_user uuid, p_pet text, p_kind text, p_gain integer, p_cap integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  today date := public.lf_daily_today();
  cur integer;
  used integer;
  applied integer;
begin
  if p_user is null or p_pet is null or p_kind is null or p_kind not in ('touch', 'play')
     or p_gain is null or p_gain not between 1 and 10 or p_cap is null or p_cap not between 1 and 100 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  select affinity into cur from public.owned_pets where user_id = p_user and pet_kind = p_pet for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_owned');
  end if;
  select case when p_kind = 'touch' then pets else plays end into used
    from public.pet_care_daily where user_id = p_user and pet_kind = p_pet and day = today;
  used := coalesce(used, 0);
  applied := least(p_gain, greatest(0, p_cap - used), 100000 - cur);
  if applied > 0 then
    update public.owned_pets set affinity = cur + applied where user_id = p_user and pet_kind = p_pet;
    insert into public.pet_care_daily (user_id, pet_kind, day, pets, plays, gain)
    values (p_user, p_pet, today,
            case when p_kind = 'touch' then applied else 0 end,
            case when p_kind = 'play' then applied else 0 end,
            applied)
    on conflict (user_id, pet_kind, day)
    do update set pets = public.pet_care_daily.pets + excluded.pets,
                  plays = public.pet_care_daily.plays + excluded.plays,
                  gain = public.pet_care_daily.gain + excluded.gain,
                  updated_at = now();
  end if;
  return jsonb_build_object('ok', true, 'gain', applied, 'affinity', cur + applied, 'used', used + applied);
end;
$$;

-- 이름 짓기 (p_name null = 지우기). 글자 규칙은 게임 서버가 캐릭터 이름과 같은 규칙으로 먼저 검사한다.
-- 여기서는 길이와 제어 문자만 한 번 더 거른다 (다른 사람 화면에도 보이는 글자라서).
create function public.lf_pet_rename(p_user uuid, p_pet text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_pet is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if p_name is not null and (char_length(p_name) not between 1 and 10 or p_name ~ '[[:cntrl:]]') then
    return jsonb_build_object('ok', false, 'code', 'bad_name');
  end if;
  update public.owned_pets set nickname = p_name where user_id = p_user and pet_kind = p_pet;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_owned');
  end if;
  return jsonb_build_object('ok', true, 'pets', public.lf_pets_json(p_user));
end;
$$;

-- ───────────── 실행 권한 ─────────────
-- 게임 서버(service_role)는 새 함수 세 개만. 도우미(lf_pets_json)는 아무도 직접 부를 수 없다 (create or replace 로 권한은 유지되지만 다시 막는다)
revoke all on function
  public.lf_pets_json(uuid),
  public.lf_pet_feed(uuid, uuid, text, text, integer, integer),
  public.lf_pet_touch(uuid, text, text, integer, integer),
  public.lf_pet_rename(uuid, text, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_pet_feed(uuid, uuid, text, text, integer, integer),
  public.lf_pet_touch(uuid, text, text, integer, integer),
  public.lf_pet_rename(uuid, text, text)
to service_role;
