-- 업데이트 22-B: 새 작물(제철 채소 4가지) · 마을 텃밭 12칸 · 함께 가꾸기
--
--  · garden_plots.in_season / home_plots.in_season : 제철에 심었는지 (심을 때의 계절은 게임 서버가 서버 시각으로 정해 넘긴다).
--                                                   제철 칸은 자라는 시간이 절반 (lf_crop_grow_ms — DB 가 칸 값으로 계산).
--                                                   예전 칸은 false = 지금과 같은 시간.
--  · garden_plots.watered_by : 이 작물에 물을 준 사람들 (거둘 때 "○○ 님이 물을 줬어요" 표시용)
--  · garden_help_daily       : 남이 심은 칸에 물을 준 하루 기록 (하루 횟수·보상 합계 한도)
--  · lf_garden_plant_season · lf_home_plot_plant_season : 제철 여부를 받는 새 이름 함수 (예전 함수는 그대로 — in_season = false)
--  · lf_garden_water_help      : 물 주기 + 남의 칸이면 물 준 사람에게 도토리 (한도를 넘으면 물만 준다 — 누구나 물 주기는 그대로)
--  · lf_garden_water / harvest, lf_home_plot_water / harvest / fertilize / water_help : create or replace —
--                              입력 형식 그대로, 제철 칸의 성장 시간만 반영하고 반환 키는 더하기만 한다
--  · 표 데이터: 채소 씨앗(acorn_goods) · 채소·요리 판매가(shop_products) · 요리 3종(cook_*, consumable_items) ·
--              도감 보상 묶음(forest_chef 14종 · forest_legend 58종). 이미 받은 칭호(collection_reward_claims)는 그대로.
--
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only). 운영 DB 순서: 이 파일을 먼저 실행한 뒤 코드를 배포한다.
-- 두 번 실행하면 add column / create table 에서 멈춘다 — 한 번만 실행할 것.

-- ───────────── 칸·표 ─────────────

alter table public.garden_plots
  add column in_season boolean not null default false,
  add column watered_by uuid[] not null default '{}';

alter table public.home_plots add column in_season boolean not null default false;

create table public.garden_help_daily (
  helper_id uuid not null references public.profiles (id) on delete cascade,
  day date not null,
  helps smallint not null default 0 check (helps >= 0),
  rewarded integer not null default 0 check (rewarded >= 0),
  primary key (helper_id, day)
);

alter table public.garden_help_daily enable row level security;
revoke all on public.garden_help_daily from public, anon, authenticated;
grant all on public.garden_help_daily to service_role;

-- ───────────── 제철 성장 시간 ─────────────

-- 제철 칸은 자라는 시간이 절반 (shared/src/data/crops.ts 의 cropGrowMs 와 같은 계산)
create function public.lf_crop_grow_ms(p_grow_ms integer, p_in_season boolean) returns integer
language sql immutable set search_path = '' as $$
  select case when coalesce(p_in_season, false) then p_grow_ms / 2 else p_grow_ms end;
$$;

-- ───────────── 마을 텃밭: 칸 JSON (키만 더한다) ─────────────

create or replace function public.lf_garden_plot_json(p public.garden_plots) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'plotId', p.plot_id,
    'plantedBy', p.planted_by,
    'plantedByName', coalesce((select coalesce(character_name, display_name) from public.profiles where id = p.planted_by), ''),
    'flowerId', p.flower_id,
    'waterCount', p.water_count,
    'wateredAt', coalesce(floor(extract(epoch from p.watered_at) * 1000)::bigint, 0),
    'plantedAt', floor(extract(epoch from p.planted_at) * 1000)::bigint,
    'inSeason', p.in_season,
    -- 심은 사람 말고 물을 준 사람들의 이름 (물 준 순서)
    'helperNames', coalesce((
      select jsonb_agg(coalesce(pr.character_name, pr.display_name) order by w.ord)
        from unnest(p.watered_by) with ordinality as w(uid, ord)
        join public.profiles pr on pr.id = w.uid
       where p.planted_by is null or w.uid <> p.planted_by
    ), '[]'::jsonb)
  );
$$;

-- ───────────── 마을 텃밭: 심기 (제철 여부를 받는 새 함수) ─────────────

create function public.lf_garden_plant_season(
  p_user uuid, p_village uuid, p_plot text, p_seed text, p_flower text, p_in_season boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  seeds public.inventory_items;
  plot public.garden_plots;
begin
  if p_user is null or p_village is null or coalesce(p_plot, '') !~ '^plot-[0-9]{1,2}$'
     or coalesce(p_seed, '') !~ '^[a-z0-9_]{1,40}$' or coalesce(p_flower, '') !~ '^[a-z0-9_]{1,40}$' or p_in_season is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  select * into seeds from public.inventory_items where user_id = p_user and item_id = p_seed for update;
  if not found or seeds.quantity < 1 then
    return jsonb_build_object('ok', false, 'code', 'no_seed');
  end if;
  insert into public.garden_plots (village_id, plot_id, planted_by, flower_id, in_season)
  values (p_village, p_plot, p_user, p_flower, p_in_season)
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

-- ───────────── 마을 텃밭: 물 주기 (예전 함수 — 입력 그대로, 제철 시간·물 준 사람 기록, rewarded 키만 더함) ─────────────

create or replace function public.lf_garden_water(p_user uuid, p_village uuid, p_plot text, p_grow_ms integer) returns jsonb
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
          or (plot.water_count = 1
              and plot.watered_at <= now() - make_interval(secs => public.lf_crop_grow_ms(p_grow_ms, plot.in_season) / 1000.0))) then
    return jsonb_build_object('ok', false, 'code', 'not_thirsty', 'plot', public.lf_garden_plot_json(plot));
  end if;
  update public.garden_plots
     set water_count = water_count + 1, watered_at = now(),
         watered_by = case when p_user = any(watered_by) then watered_by else watered_by || p_user end
   where village_id = p_village and plot_id = p_plot
  returning * into plot;
  return jsonb_build_object('ok', true, 'plot', public.lf_garden_plot_json(plot), 'rewarded', 0);
end;
$$;

-- ───────────── 마을 텃밭: 물 주기 + 함께 가꾸기 보상 ─────────────

-- 반환: {ok, plot, rewarded, progress} 또는 {ok:false, code: bad_request | not_member | empty | not_thirsty (+plot)}
-- 남이 심은 칸(심은 사람이 있는 칸)에 물을 주면 p_reward. 하루 p_help_cap 번·합계 p_reward_cap 까지.
-- 자기 칸·한도를 넘은 뒤에도 물은 준다 (보상만 0). 물 주기 자체가 단계 확인으로 한 번만 되므로 같은 요청이 두 번 와도 보상은 한 번.
create function public.lf_garden_water_help(
  p_user uuid, p_village uuid, p_plot text, p_grow_ms integer, p_reward integer, p_help_cap integer, p_reward_cap integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  plot public.garden_plots;
  today date := public.lf_daily_today();
  daily public.garden_help_daily;
  paid integer := 0;
begin
  if p_user is null or p_village is null or coalesce(p_plot, '') !~ '^plot-[0-9]{1,2}$'
     or p_grow_ms is null or p_grow_ms not between 1 and 86400000
     or p_reward is null or p_reward not between 0 and 5
     or p_help_cap is null or p_help_cap not between 1 and 50
     or p_reward_cap is null or p_reward_cap not between 0 and 100 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  select * into plot from public.garden_plots where village_id = p_village and plot_id = p_plot for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'empty');
  end if;
  if not (plot.water_count = 0
          or (plot.water_count = 1
              and plot.watered_at <= now() - make_interval(secs => public.lf_crop_grow_ms(p_grow_ms, plot.in_season) / 1000.0))) then
    return jsonb_build_object('ok', false, 'code', 'not_thirsty', 'plot', public.lf_garden_plot_json(plot));
  end if;
  update public.garden_plots
     set water_count = water_count + 1, watered_at = now(),
         watered_by = case when p_user = any(watered_by) then watered_by else watered_by || p_user end
   where village_id = p_village and plot_id = p_plot
  returning * into plot;

  -- 남이 심은 칸이면 하루 한도 안에서 보상 (같은 사람의 물 주기는 하루 기록 행을 잠가 차례로)
  if plot.planted_by is not null and plot.planted_by <> p_user and p_reward > 0 then
    insert into public.garden_help_daily (helper_id, day) values (p_user, today) on conflict do nothing;
    select * into daily from public.garden_help_daily where helper_id = p_user and day = today for update;
    if daily.helps < p_help_cap and daily.rewarded + p_reward <= p_reward_cap then
      perform public.lf_grant_reward(p_user, jsonb_build_object('currency', p_reward, 'items', '[]'::jsonb));
      paid := p_reward;
      update public.garden_help_daily set helps = helps + 1, rewarded = rewarded + paid
       where helper_id = p_user and day = today;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'plot', public.lf_garden_plot_json(plot), 'rewarded', paid,
                            'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 마을 텃밭: 거두기 (입력 그대로, 제철 시간, helperNames 키만 더함) ─────────────

create or replace function public.lf_garden_harvest(p_user uuid, p_village uuid, p_plot text, p_reward jsonb, p_grow_ms integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  plot public.garden_plots;
  fresh jsonb;
  helpers jsonb;
begin
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  select * into plot from public.garden_plots where village_id = p_village and plot_id = p_plot for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'empty');
  end if;
  if not (plot.water_count = 2
          and plot.watered_at <= now() - make_interval(secs => public.lf_crop_grow_ms(p_grow_ms, plot.in_season) / 1000.0)) then
    return jsonb_build_object('ok', false, 'code', 'not_ready');
  end if;
  if plot.planted_by is not null and plot.planted_by <> p_user then
    return jsonb_build_object('ok', false, 'code', 'not_yours');
  end if;
  helpers := public.lf_garden_plot_json(plot) -> 'helperNames';
  delete from public.garden_plots where village_id = p_village and plot_id = p_plot;
  fresh := public.lf_grant_reward(p_user, p_reward);
  return jsonb_build_object('ok', true, 'newEntries', fresh, 'progress', public.lf_progress_json(p_user), 'helperNames', helpers);
end;
$$;

-- ───────────── 발코니 밭: 칸 JSON (inSeason 키만 더함) ─────────────

create or replace function public.lf_home_plot_json(p public.home_plots) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'plotId', p.plot_id,
    'seedId', p.seed_id,
    'cropId', p.crop_id,
    'waterCount', p.water_count,
    'wateredAgoMs', case when p.watered_at is null then null
                         else greatest(0, floor(extract(epoch from (now() - p.watered_at)) * 1000))::bigint end,
    'fertilized', p.fertilized,
    'inSeason', p.in_season
  );
$$;

-- ───────────── 발코니 밭: 심기 (제철 여부를 받는 새 함수, 나머지는 lf_home_plot_plant 와 같다) ─────────────

create function public.lf_home_plot_plant_season(
  p_user uuid, p_request uuid, p_plot text, p_seed text, p_crop text, p_in_season boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  seeds public.inventory_items;
  plot public.home_plots;
begin
  if p_user is null or p_request is null or coalesce(p_plot, '') !~ '^hp-[0-9]$'
     or coalesce(p_seed, '') !~ '^[a-z0-9_]{1,40}$' or coalesce(p_crop, '') !~ '^[a-z0-9_]{1,40}$' or p_in_season is null then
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
  if substring(p_plot from 4)::integer >= home.balcony_plots then
    return jsonb_build_object('ok', false, 'code', 'locked');
  end if;
  if exists (select 1 from public.home_plots where home_id = home.id and plot_id = p_plot) then
    return jsonb_build_object('ok', false, 'code', 'occupied');
  end if;
  select * into seeds from public.inventory_items where user_id = p_user and item_id = p_seed for update;
  if not found or seeds.quantity < 1 then
    return jsonb_build_object('ok', false, 'code', 'no_seed');
  end if;
  insert into public.home_plots (home_id, plot_id, seed_id, crop_id, in_season) values (home.id, p_plot, p_seed, p_crop, p_in_season)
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

-- ───────────── 발코니 밭: 물·거두기·비료·손님 물 주기 — 제철 칸의 성장 시간만 반영 (나머지는 21-A 와 같다) ─────────────

create or replace function public.lf_home_plot_water(p_user uuid, p_request uuid, p_plot text, p_grow_ms integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  plot public.home_plots;
begin
  if p_user is null or p_request is null or coalesce(p_plot, '') !~ '^hp-[0-9]$' or p_grow_ms is null or p_grow_ms not between 1000 and 86400000 then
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
          or (plot.water_count = 1
              and plot.watered_at <= now() - make_interval(secs => public.lf_crop_grow_ms(p_grow_ms, plot.in_season) / 1000.0))) then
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

create or replace function public.lf_home_plot_harvest(p_user uuid, p_request uuid, p_plot text, p_reward jsonb, p_grow_ms integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  plot public.home_plots;
  fresh jsonb;
  items jsonb;
  it jsonb;
begin
  if p_user is null or p_request is null or coalesce(p_plot, '') !~ '^hp-[0-9]$' or p_grow_ms is null or p_grow_ms not between 1000 and 86400000
     or p_reward is null or jsonb_typeof(p_reward) <> 'object' then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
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
  if not (plot.water_count = 2
          and plot.watered_at <= now() - make_interval(secs => public.lf_crop_grow_ms(p_grow_ms, plot.in_season) / 1000.0)) then
    return jsonb_build_object('ok', false, 'code', 'not_ready');
  end if;
  delete from public.home_plots where home_id = home.id and plot_id = p_plot;
  fresh := public.lf_grant_reward(p_user, p_reward);
  insert into public.home_farm_events (user_id, request_id, kind, plot_id, result)
  values (p_user, p_request, 'harvest', p_plot, p_reward);
  return jsonb_build_object('ok', true, 'reward', p_reward, 'newEntries', fresh, 'progress', public.lf_progress_json(p_user));
end;
$$;

create or replace function public.lf_home_plot_fertilize(p_user uuid, p_request uuid, p_plot text, p_grow_ms integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  plot public.home_plots;
  bag public.inventory_items;
  remain_ms bigint;
begin
  if p_user is null or p_request is null or coalesce(p_plot, '') !~ '^hp-[0-9]$' or p_grow_ms is null or p_grow_ms not between 1000 and 86400000 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  select * into home from public.personal_homes where owner_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_home');
  end if;
  select * into prev from public.home_farm_events where user_id = p_user and request_id = p_request;
  if found then
    if prev.kind <> 'fertilize' or prev.plot_id <> p_plot then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'plot', prev.result, 'progress', public.lf_progress_json(p_user));
  end if;
  select * into plot from public.home_plots where home_id = home.id and plot_id = p_plot for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'empty');
  end if;
  if plot.fertilized then
    return jsonb_build_object('ok', false, 'code', 'already_fertilized');
  end if;
  if plot.water_count = 0 or plot.watered_at is null then
    return jsonb_build_object('ok', false, 'code', 'not_growing');
  end if;
  remain_ms := floor(extract(epoch from (plot.watered_at
                 + make_interval(secs => public.lf_crop_grow_ms(p_grow_ms, plot.in_season) / 1000.0) - now())) * 1000)::bigint;
  if remain_ms <= 0 then
    return jsonb_build_object('ok', false, 'code', 'not_growing');
  end if;
  select * into bag from public.inventory_items where user_id = p_user and item_id = 'fertilizer' for update;
  if not found or bag.quantity < 1 then
    return jsonb_build_object('ok', false, 'code', 'no_fertilizer');
  end if;
  if bag.quantity <= 1 then
    delete from public.inventory_items where user_id = p_user and item_id = 'fertilizer';
  else
    update public.inventory_items set quantity = quantity - 1 where user_id = p_user and item_id = 'fertilizer';
  end if;
  update public.home_plots
     set fertilized = true, watered_at = watered_at - make_interval(secs => (remain_ms / 2) / 1000.0)
   where home_id = home.id and plot_id = p_plot
  returning * into plot;
  insert into public.home_farm_events (user_id, request_id, kind, plot_id, result)
  values (p_user, p_request, 'fertilize', p_plot, public.lf_home_plot_json(plot));
  return jsonb_build_object('ok', true, 'plot', public.lf_home_plot_json(plot), 'progress', public.lf_progress_json(p_user));
end;
$$;

create or replace function public.lf_home_plot_water_help(
  p_helper uuid, p_owner uuid, p_request uuid, p_plot text, p_grow_ms integer, p_reward integer, p_help_cap integer, p_reward_cap integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  plot public.home_plots;
  today date := public.lf_daily_today();
  daily public.home_help_daily;
  earned_today integer;
  paid integer := 0;
begin
  if p_helper is null or p_owner is null or p_request is null or coalesce(p_plot, '') !~ '^hp-[0-9]$'
     or p_grow_ms is null or p_grow_ms not between 1000 and 86400000
     or p_reward is null or p_reward not between 0 and 5
     or p_help_cap is null or p_help_cap not between 1 and 50
     or p_reward_cap is null or p_reward_cap not between 0 and 100 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if p_helper = p_owner then
    return jsonb_build_object('ok', false, 'code', 'self');
  end if;
  select * into home from public.personal_homes where owner_id = p_owner for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_home');
  end if;
  select * into prev from public.home_farm_events where user_id = p_helper and request_id = p_request;
  if found then
    if prev.kind <> 'water_help' or prev.plot_id <> p_plot then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'plot', (prev.result -> 'plot'), 'rewarded', coalesce((prev.result ->> 'rewarded')::integer, 0),
                              'progress', public.lf_progress_json(p_helper));
  end if;
  if not home.balcony_built or not home.balcony_help then
    return jsonb_build_object('ok', false, 'code', 'help_off');
  end if;
  if substring(p_plot from 4)::integer >= home.balcony_plots then
    return jsonb_build_object('ok', false, 'code', 'locked');
  end if;
  insert into public.home_help_daily (helper_id, home_id, day) values (p_helper, home.id, today) on conflict do nothing;
  select * into daily from public.home_help_daily where helper_id = p_helper and home_id = home.id and day = today for update;
  if daily.helps >= p_help_cap then
    return jsonb_build_object('ok', false, 'code', 'help_full');
  end if;
  select * into plot from public.home_plots where home_id = home.id and plot_id = p_plot for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'empty');
  end if;
  if not (plot.water_count = 0
          or (plot.water_count = 1
              and plot.watered_at <= now() - make_interval(secs => public.lf_crop_grow_ms(p_grow_ms, plot.in_season) / 1000.0))) then
    return jsonb_build_object('ok', false, 'code', 'not_thirsty', 'plot', public.lf_home_plot_json(plot));
  end if;
  update public.home_plots set water_count = water_count + 1, watered_at = now()
  where home_id = home.id and plot_id = p_plot
  returning * into plot;
  select coalesce(sum(rewarded), 0) into earned_today from public.home_help_daily where helper_id = p_helper and day = today;
  if p_reward > 0 and earned_today + p_reward <= p_reward_cap then
    perform public.lf_grant_reward(p_helper, jsonb_build_object('currency', p_reward, 'items', '[]'::jsonb));
    paid := p_reward;
  end if;
  update public.home_help_daily set helps = helps + 1, rewarded = rewarded + paid
  where helper_id = p_helper and home_id = home.id and day = today;
  insert into public.home_farm_events (user_id, request_id, kind, plot_id, result)
  values (p_helper, p_request, 'water_help', p_plot, jsonb_build_object('plot', public.lf_home_plot_json(plot), 'rewarded', paid));
  return jsonb_build_object('ok', true, 'plot', public.lf_home_plot_json(plot), 'rewarded', paid, 'progress', public.lf_progress_json(p_helper));
end;
$$;

-- ───────────── 표 데이터 ─────────────

-- 채소 씨앗 (포근이 실용품 농사 탭, 한 개씩. shared/src/data/shop.ts 의 ACORN_GOODS 와 같다)
insert into public.acorn_goods (item_id, price, daily_max, grant_item, grant_qty) values
  ('carrot_seed', 8, null, 'carrot_seed', 1),
  ('tomato_seed', 10, null, 'tomato_seed', 1),
  ('pumpkin_seed', 14, null, 'pumpkin_seed', 1),
  ('cabbage_seed', 10, null, 'cabbage_seed', 1);

-- 판매가: 채소 = 씨앗값 + 2, 채소 요리 < 재료값 (SELL_PRICES 와 같다)
insert into public.shop_products (product_id, trade_type, unit_price) values
  ('carrot', 'sell', 10),
  ('tomato', 'sell', 12),
  ('pumpkin', 'sell', 16),
  ('cabbage', 'sell', 12),
  ('carrot_stirfry', 'sell', 20),
  ('tomato_soup', 'sell', 26),
  ('pumpkin_porridge', 'sell', 22)
on conflict (product_id) do update set trade_type = excluded.trade_type, unit_price = excluded.unit_price;

-- 채소 요리 3종 (cooking.ts 의 COOK_RECIPES 와 같다)
insert into public.cook_recipes (recipe_id, sort_order) values
  ('carrot_stirfry', 12),
  ('tomato_soup', 13),
  ('pumpkin_porridge', 14);

insert into public.cook_ingredients (recipe_id, item_id, quantity) values
  ('carrot_stirfry', 'carrot', 2),
  ('carrot_stirfry', 'branch', 1),
  ('tomato_soup', 'tomato', 2),
  ('tomato_soup', 'salt', 1),
  ('tomato_soup', 'branch', 1),
  ('pumpkin_porridge', 'pumpkin', 1),
  ('pumpkin_porridge', 'sugar', 1),
  ('pumpkin_porridge', 'branch', 1);

insert into public.consumable_items (item_id) values ('carrot_stirfry'), ('tomato_soup'), ('pumpkin_porridge');

-- 도감 보상: 셰프(요리 14종)와 전설(도감 전부 58종)에 새 수집품을 더한다.
-- 이미 받은 사람의 칭호(collection_reward_claims)는 그대로 — 아직 못 받은 사람만 새 조건을 본다.
insert into public.collection_reward_items (reward_id, item_id) values
  ('forest_chef', 'carrot_stirfry'), ('forest_chef', 'tomato_soup'), ('forest_chef', 'pumpkin_porridge'),
  ('forest_legend', 'carrot'), ('forest_legend', 'tomato'), ('forest_legend', 'pumpkin'), ('forest_legend', 'cabbage'),
  ('forest_legend', 'carrot_seed'), ('forest_legend', 'tomato_seed'), ('forest_legend', 'pumpkin_seed'), ('forest_legend', 'cabbage_seed'),
  ('forest_legend', 'carrot_stirfry'), ('forest_legend', 'tomato_soup'), ('forest_legend', 'pumpkin_porridge');
update public.collection_rewards set need_count = 14 where reward_id = 'forest_chef';
update public.collection_rewards set need_count = 58 where reward_id = 'forest_legend';

-- ───────────── 실행 권한: 게임 서버(service_role)만 ─────────────

revoke all on function
  public.lf_crop_grow_ms(integer, boolean),
  public.lf_garden_plot_json(public.garden_plots),
  public.lf_garden_plant_season(uuid, uuid, text, text, text, boolean),
  public.lf_garden_water(uuid, uuid, text, integer),
  public.lf_garden_water_help(uuid, uuid, text, integer, integer, integer, integer),
  public.lf_garden_harvest(uuid, uuid, text, jsonb, integer),
  public.lf_home_plot_json(public.home_plots),
  public.lf_home_plot_plant_season(uuid, uuid, text, text, text, boolean),
  public.lf_home_plot_water(uuid, uuid, text, integer),
  public.lf_home_plot_harvest(uuid, uuid, text, jsonb, integer),
  public.lf_home_plot_fertilize(uuid, uuid, text, integer),
  public.lf_home_plot_water_help(uuid, uuid, uuid, text, integer, integer, integer, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_garden_plant_season(uuid, uuid, text, text, text, boolean),
  public.lf_garden_water(uuid, uuid, text, integer),
  public.lf_garden_water_help(uuid, uuid, text, integer, integer, integer, integer),
  public.lf_garden_harvest(uuid, uuid, text, jsonb, integer),
  public.lf_home_plot_plant_season(uuid, uuid, text, text, text, boolean),
  public.lf_home_plot_water(uuid, uuid, text, integer),
  public.lf_home_plot_harvest(uuid, uuid, text, jsonb, integer),
  public.lf_home_plot_fertilize(uuid, uuid, text, integer),
  public.lf_home_plot_water_help(uuid, uuid, uuid, text, integer, integer, integer, integer)
to service_role;
