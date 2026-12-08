-- LITTLE FOREST 8단계: 동물 주민 · 힐링 활동 (낚시 · 채집 · 텃밭)
--
-- 새 표
--   villager_friendship : 주민과 만난 횟수·마지막 대화·선물 시각 (사용자 + 마을 + 주민)
--   gather_cooldowns    : 채집 장소별 "다시 딸 수 있는 시각" (사람마다 따로 → 경쟁 없음)
--   garden_plots        : 마을 텃밭 칸 (마을 공유 데이터)
--
-- 원칙 (7단계와 같음)
--   - 브라우저는 자기 행(친밀도·쿨타임)과 자기 마을 텃밭만 "읽기". 쓰기는 모두 게임 서버 전용 lf_* 함수로만
--   - 보상(아이템·도토리)은 DB 함수가 한 트랜잭션에서 가방·도감에 넣는다 → 게임 화면과 DB 가 어긋나지 않음
--   - 무엇을 줄지(물고기 종류 등)는 서버가 정해서 넘기고, DB 는 구성원·쿨타임·텃밭 단계·주인을 확인한다

-- ───────────── 표 ─────────────

create table public.villager_friendship (
  user_id uuid not null references public.profiles (id) on delete cascade,
  village_id uuid not null references public.villages (id) on delete cascade,
  villager_id text not null check (villager_id ~ '^[a-z0-9_]{1,20}$'),
  visits integer not null default 0 check (visits >= 0),
  last_talk_at timestamptz,
  last_gift_at timestamptz,
  primary key (user_id, village_id, villager_id)
);

create table public.gather_cooldowns (
  user_id uuid not null references public.profiles (id) on delete cascade,
  village_id uuid not null references public.villages (id) on delete cascade,
  spot_id text not null check (spot_id ~ '^[a-zA-Z0-9_-]{1,40}$'),
  ready_at timestamptz not null,
  primary key (user_id, village_id, spot_id)
);

create table public.garden_plots (
  village_id uuid not null references public.villages (id) on delete cascade,
  plot_id text not null check (plot_id ~ '^plot-[0-9]{1,2}$'),
  planted_by uuid references public.profiles (id) on delete set null,
  flower_id text not null check (flower_id ~ '^[a-z0-9_]{1,40}$'),
  planted_at timestamptz not null default now(),
  water_count integer not null default 0 check (water_count between 0 and 2),
  watered_at timestamptz,
  primary key (village_id, plot_id)
);

-- ───────────── RLS ─────────────

alter table public.villager_friendship enable row level security;
alter table public.gather_cooldowns enable row level security;
alter table public.garden_plots enable row level security;

create policy "villager_friendship: read own" on public.villager_friendship
  for select to authenticated using (user_id = (select auth.uid()));
create policy "gather_cooldowns: read own" on public.gather_cooldowns
  for select to authenticated using (user_id = (select auth.uid()));
create policy "garden_plots: members read" on public.garden_plots
  for select to authenticated using (public.lf_is_member_of(village_id));

revoke all on public.villager_friendship, public.gather_cooldowns, public.garden_plots from anon, authenticated;
grant select on public.villager_friendship, public.gather_cooldowns, public.garden_plots to authenticated;
grant all on public.villager_friendship, public.gather_cooldowns, public.garden_plots to service_role;

-- ───────────── 내부 도우미 (다른 lf_* 함수 안에서만 사용) ─────────────

create function public.lf_is_member(p_user uuid, p_village uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.village_members where village_id = p_village and user_id = p_user);
$$;

-- 보상 {items:[{itemId, quantity}], currency} 를 가방·도감·도토리에 넣는다. 도감에 처음 오른 아이템 목록을 돌려준다
create function public.lf_grant_reward(p_user uuid, p_reward jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  it jsonb;
  item text;
  qty integer;
  fresh jsonb := '[]'::jsonb;
  add_currency integer := greatest(least(coalesce((p_reward ->> 'currency')::integer, 0), 1000), 0);
begin
  if add_currency > 0 then
    update public.player_progress set currency = least(currency + add_currency, 100000000), updated_at = now()
    where user_id = p_user;
  end if;
  for it in select * from jsonb_array_elements(coalesce(p_reward -> 'items', '[]'::jsonb)) loop
    item := it ->> 'itemId';
    qty := greatest(least(coalesce((it ->> 'quantity')::integer, 0), 99), 0);
    continue when qty = 0;
    insert into public.inventory_items (user_id, item_id, quantity) values (p_user, item, qty)
    on conflict (user_id, item_id) do update set quantity = least(public.inventory_items.quantity + excluded.quantity, 9999);
    insert into public.collection_entries (user_id, item_id) values (p_user, item) on conflict do nothing;
    if found then fresh := fresh || to_jsonb(item); end if;
  end loop;
  return fresh;
end;
$$;

create function public.lf_garden_plot_json(p public.garden_plots) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'plotId', p.plot_id,
    'plantedBy', p.planted_by,
    -- 게임 안에서 보이는 이름 = 캐릭터 이름 (없으면 계정 이름)
    'plantedByName', coalesce((select coalesce(character_name, display_name) from public.profiles where id = p.planted_by), ''),
    'flowerId', p.flower_id,
    'waterCount', p.water_count,
    'wateredAt', coalesce(floor(extract(epoch from p.watered_at) * 1000)::bigint, 0),
    'plantedAt', floor(extract(epoch from p.planted_at) * 1000)::bigint
  );
$$;

-- ───────────── 주민과 대화 ─────────────

-- 만난 횟수를 1 늘리고, 처음이면 첫 선물을, (p_refill 이 있고) 그 아이템이 가방에 없으면 다시 선물을 준다
create function public.lf_talk_villager(
  p_user uuid, p_village uuid, p_villager text,
  p_first_gift jsonb, p_refill jsonb, p_refill_item text, p_refill_cooldown_s integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  f public.villager_friendship;
  gift jsonb := null;
  refill boolean := false;
  fresh jsonb := '[]'::jsonb;
begin
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  if not exists (select 1 from public.player_progress where user_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_progress');
  end if;
  insert into public.villager_friendship (user_id, village_id, villager_id) values (p_user, p_village, p_villager)
  on conflict do nothing;
  -- 동시에 두 번 말을 걸어도 첫 선물은 한 번만 (행 잠금)
  select * into f from public.villager_friendship
  where user_id = p_user and village_id = p_village and villager_id = p_villager for update;

  if f.visits = 0 and p_first_gift is not null then
    gift := p_first_gift;
  elsif p_refill is not null
        and not exists (select 1 from public.inventory_items where user_id = p_user and item_id = p_refill_item)
        and (f.last_gift_at is null or f.last_gift_at <= now() - make_interval(secs => p_refill_cooldown_s)) then
    gift := p_refill;
    refill := true;
  end if;
  if gift is not null then
    fresh := public.lf_grant_reward(p_user, gift);
  end if;

  update public.villager_friendship
  set visits = visits + 1, last_talk_at = now(), last_gift_at = case when gift is null then last_gift_at else now() end
  where user_id = p_user and village_id = p_village and villager_id = p_villager;

  return jsonb_build_object(
    'ok', true,
    'visitsBefore', f.visits,
    'lastTalkAt', f.last_talk_at,
    'now', now(),
    'gift', gift,
    'refill', refill,
    'newEntries', fresh,
    'progress', public.lf_progress_json(p_user)
  );
end;
$$;

-- ───────────── 채집 ─────────────

create function public.lf_gather(
  p_user uuid, p_village uuid, p_spot text, p_reward jsonb, p_cooldown_s integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  ready timestamptz;
  fresh jsonb;
begin
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  -- 쿨타임이 끝난 경우에만 새 시각으로 바뀐다 (동시에 두 번 눌러도 한 번만 성공)
  insert into public.gather_cooldowns (user_id, village_id, spot_id, ready_at)
  values (p_user, p_village, p_spot, now() + make_interval(secs => p_cooldown_s))
  on conflict (user_id, village_id, spot_id) do update set ready_at = excluded.ready_at
  where public.gather_cooldowns.ready_at <= now()
  returning ready_at into ready;
  if ready is null then
    select ready_at into ready from public.gather_cooldowns where user_id = p_user and village_id = p_village and spot_id = p_spot;
    return jsonb_build_object('ok', false, 'code', 'cooldown', 'readyAt', floor(extract(epoch from ready) * 1000)::bigint);
  end if;
  fresh := public.lf_grant_reward(p_user, p_reward);
  return jsonb_build_object(
    'ok', true,
    'readyAt', floor(extract(epoch from ready) * 1000)::bigint,
    'newEntries', fresh,
    'progress', public.lf_progress_json(p_user)
  );
end;
$$;

-- 아직 다시 자라는 중인 장소 (spotId → ms)
create function public.lf_get_gather_state(p_user uuid, p_village uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'ok', true,
    'now', floor(extract(epoch from now()) * 1000)::bigint,
    'cooldowns', coalesce(jsonb_object_agg(c.spot_id, floor(extract(epoch from c.ready_at) * 1000)::bigint), '{}'::jsonb)
  )
  from public.gather_cooldowns c
  where c.user_id = p_user and c.village_id = p_village and c.ready_at > now();
$$;

-- ───────────── 낚시 ─────────────

-- 입질·타이밍 확인은 게임 서버가 하고(실시간), 잡은 물고기는 여기서 저장한다
create function public.lf_grant_catch(p_user uuid, p_village uuid, p_reward jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  fresh jsonb;
begin
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  fresh := public.lf_grant_reward(p_user, p_reward);
  return jsonb_build_object('ok', true, 'newEntries', fresh, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 텃밭 ─────────────

create function public.lf_garden_get(p_village uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'ok', true,
    'now', floor(extract(epoch from now()) * 1000)::bigint,
    'plots', coalesce(jsonb_agg(public.lf_garden_plot_json(g) order by g.plot_id), '[]'::jsonb)
  )
  from public.garden_plots g where g.village_id = p_village;
$$;

create function public.lf_garden_plant(p_user uuid, p_village uuid, p_plot text, p_seed text, p_flower text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  seeds public.inventory_items;
  plot public.garden_plots;
begin
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  select * into seeds from public.inventory_items where user_id = p_user and item_id = p_seed for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_seed');
  end if;
  insert into public.garden_plots (village_id, plot_id, planted_by, flower_id)
  values (p_village, p_plot, p_user, p_flower)
  on conflict do nothing
  returning * into plot;
  if plot.plot_id is null then
    return jsonb_build_object('ok', false, 'code', 'occupied');
  end if;
  if seeds.quantity <= 1 then
    delete from public.inventory_items where user_id = p_user and item_id = p_seed;
  else
    update public.inventory_items set quantity = quantity - 1 where user_id = p_user and item_id = p_seed;
  end if;
  return jsonb_build_object('ok', true, 'plot', public.lf_garden_plot_json(plot), 'progress', public.lf_progress_json(p_user));
end;
$$;

-- 물 주기: 씨앗(0번) 또는 다 자란 새싹(1번 + 자라는 시간 지남)일 때만. 누구나 줄 수 있다 (서로 돕기)
create function public.lf_garden_water(p_user uuid, p_village uuid, p_plot text, p_grow_ms integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  plot public.garden_plots;
begin
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  select * into plot from public.garden_plots where village_id = p_village and plot_id = p_plot for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'empty');
  end if;
  if not (plot.water_count = 0
          or (plot.water_count = 1 and plot.watered_at <= now() - make_interval(secs => p_grow_ms / 1000.0))) then
    return jsonb_build_object('ok', false, 'code', 'not_thirsty', 'plot', public.lf_garden_plot_json(plot));
  end if;
  update public.garden_plots set water_count = water_count + 1, watered_at = now()
  where village_id = p_village and plot_id = p_plot
  returning * into plot;
  return jsonb_build_object('ok', true, 'plot', public.lf_garden_plot_json(plot));
end;
$$;

-- 거두기: 꽃이 핀 칸만, 심은 사람만 (심은 사람이 탈퇴했으면 누구나)
create function public.lf_garden_harvest(p_user uuid, p_village uuid, p_plot text, p_reward jsonb, p_grow_ms integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  plot public.garden_plots;
  fresh jsonb;
begin
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  select * into plot from public.garden_plots where village_id = p_village and plot_id = p_plot for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'empty');
  end if;
  if not (plot.water_count = 2 and plot.watered_at <= now() - make_interval(secs => p_grow_ms / 1000.0)) then
    return jsonb_build_object('ok', false, 'code', 'not_ready');
  end if;
  if plot.planted_by is not null and plot.planted_by <> p_user then
    return jsonb_build_object('ok', false, 'code', 'not_yours');
  end if;
  delete from public.garden_plots where village_id = p_village and plot_id = p_plot;
  fresh := public.lf_grant_reward(p_user, p_reward);
  return jsonb_build_object('ok', true, 'newEntries', fresh, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)만 ─────────────

revoke all on function
  public.lf_is_member(uuid, uuid),
  public.lf_grant_reward(uuid, jsonb),
  public.lf_garden_plot_json(public.garden_plots),
  public.lf_talk_villager(uuid, uuid, text, jsonb, jsonb, text, integer),
  public.lf_gather(uuid, uuid, text, jsonb, integer),
  public.lf_get_gather_state(uuid, uuid),
  public.lf_grant_catch(uuid, uuid, jsonb),
  public.lf_garden_get(uuid),
  public.lf_garden_plant(uuid, uuid, text, text, text),
  public.lf_garden_water(uuid, uuid, text, integer),
  public.lf_garden_harvest(uuid, uuid, text, jsonb, integer)
from public, anon, authenticated;

grant execute on function
  public.lf_talk_villager(uuid, uuid, text, jsonb, jsonb, text, integer),
  public.lf_gather(uuid, uuid, text, jsonb, integer),
  public.lf_get_gather_state(uuid, uuid),
  public.lf_grant_catch(uuid, uuid, jsonb),
  public.lf_garden_get(uuid),
  public.lf_garden_plant(uuid, uuid, text, text, text),
  public.lf_garden_water(uuid, uuid, text, integer),
  public.lf_garden_harvest(uuid, uuid, text, jsonb, integer)
to service_role;
