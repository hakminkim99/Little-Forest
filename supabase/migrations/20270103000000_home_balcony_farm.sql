-- 업데이트 20-A: 집 발코니 개인 밭
--
--  · personal_homes.balcony_built : 발코니를 만들었는지 (기존 집은 모두 false)
--  · home_plots                   : 발코니 밭 칸 (마을 공용 garden_plots 와 완전히 분리)
--  · home_farm_events             : 요청 id (같은 요청은 한 번만 처리)
--  · lf_home_layout_json          : create or replace — 같은 키에 balconyBuilt 만 더한다 (옛 코드가 읽어도 괜찮다)
--  · lf_home_build_balcony        : 도토리 차감 + 발코니 열기
--  · lf_home_plots                : 내 밭 읽기
--  · lf_home_plot_plant / water / harvest : 심기(씨앗 1개 차감) · 물 주기 · 거두기(DB 시각으로 다 자랐는지 확인, 보상은 lf_grant_reward)
--
-- 모든 함수는 service_role(게임 서버)만 부른다. 사용자는 "집 주인(p_user)" 으로만 정해진다 — 남의 집 칸은 건드릴 수 없다.
-- 실패하면 아무것도 바뀌지 않는다. 기존 lf_garden_* 는 건드리지 않는다.
-- 운영 DB 는 이미 돌아가고 있다: 칸·표를 더하고 함수를 바꾸기만 한다 (기존 함수의 입력·반환은 그대로).

alter table public.personal_homes add column balcony_built boolean not null default false;

create table public.home_plots (
  home_id uuid not null references public.personal_homes (id) on delete cascade,
  plot_id text not null check (plot_id ~ '^hp-[0-5]$'),
  seed_id text not null check (seed_id ~ '^[a-z0-9_]{1,40}$'),
  crop_id text not null check (crop_id ~ '^[a-z0-9_]{1,40}$'),
  -- 물을 준 횟수 (0: 씨앗, 1: 새싹, 2: 다 자라는 중)
  water_count smallint not null default 0 check (water_count between 0 and 2),
  watered_at timestamptz,
  planted_at timestamptz not null default now(),
  primary key (home_id, plot_id)
);

create table public.home_farm_events (
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  kind text not null check (kind in ('build', 'plant', 'water', 'harvest')),
  plot_id text,
  result jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);

alter table public.home_plots enable row level security;
alter table public.home_farm_events enable row level security;
-- 정책(policy)을 만들지 않는다 → RLS 를 지나지 않는 service_role 외에는 행이 하나도 보이지 않는다
revoke all on public.home_plots, public.home_farm_events from public, anon, authenticated;
grant all on public.home_plots, public.home_farm_events to service_role;

-- ───────────── 집 정보에 발코니 여부 더하기 (키만 더한다) ─────────────

create or replace function public.lf_home_layout_json(p_home uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'homeId', h.id,
    'template', h.template,
    'templateVersion', h.template_version,
    'name', h.name,
    'revision', h.revision,
    'createdAt', h.created_at,
    'updatedAt', h.updated_at,
    'balconyBuilt', h.balcony_built,
    'furniture', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'x', f.x, 'z', f.z,
                                                               'rotY', f.rot_y, 'variant', f.variant)
                                            order by f.sort_order, f.id)
                             from public.home_furniture f where f.home_id = h.id), '[]'::jsonb)
  )
  from public.personal_homes h where h.id = p_home;
$$;

-- ───────────── 내부 도우미 ─────────────

-- 칸 하나 → JSON. 시각은 "지금으로부터 몇 ms 전" 으로 준다 (게임 서버와 DB 시계가 조금 달라도 괜찮게)
create function public.lf_home_plot_json(p public.home_plots) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'plotId', p.plot_id,
    'seedId', p.seed_id,
    'cropId', p.crop_id,
    'waterCount', p.water_count,
    'wateredAgoMs', case when p.watered_at is null then null
                         else greatest(0, floor(extract(epoch from (now() - p.watered_at)) * 1000))::bigint end
  );
$$;

-- ───────────── 발코니 만들기 ─────────────

create function public.lf_home_build_balcony(p_user uuid, p_request uuid, p_cost integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  have integer;
begin
  if p_user is null or p_request is null or p_cost is null or p_cost not between 1 and 100000 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  select * into home from public.personal_homes where owner_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_home');
  end if;
  select * into prev from public.home_farm_events where user_id = p_user and request_id = p_request;
  if found then
    if prev.kind <> 'build' then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'progress', public.lf_progress_json(p_user));
  end if;
  if home.balcony_built then
    return jsonb_build_object('ok', false, 'code', 'already_built');
  end if;
  select currency into have from public.player_progress where user_id = p_user for update;
  if not found or have < p_cost then
    return jsonb_build_object('ok', false, 'code', 'not_enough');
  end if;
  update public.player_progress set currency = currency - p_cost, updated_at = now() where user_id = p_user;
  update public.personal_homes set balcony_built = true, updated_at = now() where id = home.id;
  insert into public.home_farm_events (user_id, request_id, kind) values (p_user, p_request, 'build');
  return jsonb_build_object('ok', true, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 내 밭 읽기 ─────────────

create function public.lf_home_plots(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  home public.personal_homes;
begin
  select * into home from public.personal_homes where owner_id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_home');
  end if;
  return jsonb_build_object(
    'ok', true,
    'balconyBuilt', home.balcony_built,
    'plots', coalesce((select jsonb_agg(public.lf_home_plot_json(pl) order by pl.plot_id)
                         from public.home_plots pl where pl.home_id = home.id), '[]'::jsonb)
  );
end;
$$;

-- ───────────── 심기 ─────────────

create function public.lf_home_plot_plant(p_user uuid, p_request uuid, p_plot text, p_seed text, p_crop text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  seeds public.inventory_items;
  plot public.home_plots;
begin
  if p_user is null or p_request is null or coalesce(p_plot, '') !~ '^hp-[0-5]$'
     or coalesce(p_seed, '') !~ '^[a-z0-9_]{1,40}$' or coalesce(p_crop, '') !~ '^[a-z0-9_]{1,40}$' then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  select * into home from public.personal_homes where owner_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_home');
  end if;
  select * into prev from public.home_farm_events where user_id = p_user and request_id = p_request;
  if found then
    if prev.kind <> 'plant' or prev.plot_id <> p_plot then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'plot', prev.result, 'progress', public.lf_progress_json(p_user));
  end if;
  if not home.balcony_built then
    return jsonb_build_object('ok', false, 'code', 'no_balcony');
  end if;
  if exists (select 1 from public.home_plots where home_id = home.id and plot_id = p_plot) then
    return jsonb_build_object('ok', false, 'code', 'occupied');
  end if;
  select * into seeds from public.inventory_items where user_id = p_user and item_id = p_seed for update;
  if not found or seeds.quantity < 1 then
    return jsonb_build_object('ok', false, 'code', 'no_seed');
  end if;
  insert into public.home_plots (home_id, plot_id, seed_id, crop_id) values (home.id, p_plot, p_seed, p_crop)
  returning * into plot;
  if seeds.quantity <= 1 then
    delete from public.inventory_items where user_id = p_user and item_id = p_seed;
  else
    update public.inventory_items set quantity = quantity - 1 where user_id = p_user and item_id = p_seed;
  end if;
  insert into public.home_farm_events (user_id, request_id, kind, plot_id, result)
  values (p_user, p_request, 'plant', p_plot, public.lf_home_plot_json(plot));
  return jsonb_build_object('ok', true, 'plot', public.lf_home_plot_json(plot), 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 물 주기: 씨앗(0번) 또는 다 자란 새싹(1번 + 자라는 시간 지남)일 때만 ─────────────

create function public.lf_home_plot_water(p_user uuid, p_request uuid, p_plot text, p_grow_ms integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  plot public.home_plots;
begin
  if p_user is null or p_request is null or coalesce(p_plot, '') !~ '^hp-[0-5]$' or p_grow_ms is null or p_grow_ms not between 1000 and 86400000 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  select * into home from public.personal_homes where owner_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_home');
  end if;
  select * into prev from public.home_farm_events where user_id = p_user and request_id = p_request;
  if found then
    if prev.kind <> 'water' or prev.plot_id <> p_plot then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'plot', prev.result);
  end if;
  select * into plot from public.home_plots where home_id = home.id and plot_id = p_plot for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'empty');
  end if;
  if not (plot.water_count = 0
          or (plot.water_count = 1 and plot.watered_at <= now() - make_interval(secs => p_grow_ms / 1000.0))) then
    return jsonb_build_object('ok', false, 'code', 'not_thirsty', 'plot', public.lf_home_plot_json(plot));
  end if;
  update public.home_plots set water_count = water_count + 1, watered_at = now()
  where home_id = home.id and plot_id = p_plot
  returning * into plot;
  insert into public.home_farm_events (user_id, request_id, kind, plot_id, result)
  values (p_user, p_request, 'water', p_plot, public.lf_home_plot_json(plot));
  return jsonb_build_object('ok', true, 'plot', public.lf_home_plot_json(plot));
end;
$$;

-- ───────────── 거두기: 물 두 번 + 자라는 시간이 지난 칸만 (DB 시각). 보상은 게임 서버가 뽑아 넘긴다 ─────────────

create function public.lf_home_plot_harvest(p_user uuid, p_request uuid, p_plot text, p_reward jsonb, p_grow_ms integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  plot public.home_plots;
  fresh jsonb;
  items jsonb;
  it jsonb;
begin
  if p_user is null or p_request is null or coalesce(p_plot, '') !~ '^hp-[0-5]$' or p_grow_ms is null or p_grow_ms not between 1000 and 86400000
     or p_reward is null or jsonb_typeof(p_reward) <> 'object' then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  -- 보상 모양: 터무니없는 값만 거른다 (무엇을 줄지는 게임 서버의 보상표가 정한다)
  items := coalesce(p_reward -> 'items', '[]'::jsonb);
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) > 4
     or coalesce((p_reward ->> 'currency')::integer, 0) not between 0 and 50 then
    return jsonb_build_object('ok', false, 'code', 'bad_reward');
  end if;
  for it in select * from jsonb_array_elements(items) loop
    if coalesce(it ->> 'itemId', '') !~ '^[a-z0-9_]{1,40}$' or coalesce((it ->> 'quantity')::integer, 0) not between 1 and 5 then
      return jsonb_build_object('ok', false, 'code', 'bad_reward');
    end if;
  end loop;
  select * into home from public.personal_homes where owner_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_home');
  end if;
  select * into prev from public.home_farm_events where user_id = p_user and request_id = p_request;
  if found then
    if prev.kind <> 'harvest' or prev.plot_id <> p_plot then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'reward', prev.result, 'newEntries', '[]'::jsonb,
                              'progress', public.lf_progress_json(p_user));
  end if;
  select * into plot from public.home_plots where home_id = home.id and plot_id = p_plot for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'empty');
  end if;
  if not (plot.water_count = 2 and plot.watered_at <= now() - make_interval(secs => p_grow_ms / 1000.0)) then
    return jsonb_build_object('ok', false, 'code', 'not_ready');
  end if;
  delete from public.home_plots where home_id = home.id and plot_id = p_plot;
  fresh := public.lf_grant_reward(p_user, p_reward);
  insert into public.home_farm_events (user_id, request_id, kind, plot_id, result)
  values (p_user, p_request, 'harvest', p_plot, p_reward);
  return jsonb_build_object('ok', true, 'reward', p_reward, 'newEntries', fresh, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)만 ─────────────

revoke all on function
  public.lf_home_layout_json(uuid),
  public.lf_home_plot_json(public.home_plots),
  public.lf_home_build_balcony(uuid, uuid, integer),
  public.lf_home_plots(uuid),
  public.lf_home_plot_plant(uuid, uuid, text, text, text),
  public.lf_home_plot_water(uuid, uuid, text, integer),
  public.lf_home_plot_harvest(uuid, uuid, text, jsonb, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_home_build_balcony(uuid, uuid, integer),
  public.lf_home_plots(uuid),
  public.lf_home_plot_plant(uuid, uuid, text, text, text),
  public.lf_home_plot_water(uuid, uuid, text, integer),
  public.lf_home_plot_harvest(uuid, uuid, text, jsonb, integer)
to service_role;
