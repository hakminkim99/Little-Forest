-- 업데이트 21-A: 발코니 꾸미기 · 밭 늘리기 · 친구 대신 물 주기
--
--  · personal_homes.balcony_fence / balcony_plots / balcony_help : 울타리 색(무료) · 열린 밭 칸 수(6→8→10) · 친구 물 주기 허용
--  · home_balcony_items          : 발코니 가구 (자리 0~5 에 하나씩)
--  · home_help_daily             : 손님이 도와준 하루 기록 (한 친구가 한 집에 하루 5번, 보상은 그 친구가 하루 10 까지)
--  · lf_home_balcony_fence / item / expand / set_help : 주인만 (사기·늘리기는 도토리 차감 + 기록을 한 트랜잭션, 모자라면 아무것도 안 바뀜)
--  · lf_home_plot_water_help     : 손님이 대신 물만 줌 (허용 켜짐·집 주인 아님·하루 한도 확인, 도와준 친구에게 도토리 보상)
--  · lf_home_plots / plot_* : create or replace — 칸 번호 규칙을 hp-0~hp-9 로, 같은 키에 새 키만 더한다
-- 모든 함수는 service_role(게임 서버)만 부른다. 실패하면 아무것도 바뀌지 않는다. 기존 표·함수의 입력·반환 형식은 그대로다.

alter table public.personal_homes
  add column balcony_fence text not null default 'cream' check (balcony_fence ~ '^[a-z]{2,16}$'),
  add column balcony_plots smallint not null default 6 check (balcony_plots in (6, 8, 10)),
  add column balcony_help boolean not null default false;

alter table public.home_plots drop constraint home_plots_plot_id_check;
alter table public.home_plots add constraint home_plots_plot_id_check check (plot_id ~ '^hp-[0-9]$');

alter table public.home_farm_events drop constraint home_farm_events_kind_check;
alter table public.home_farm_events add constraint home_farm_events_kind_check
  check (kind in ('build', 'plant', 'water', 'harvest', 'fertilize', 'item', 'expand', 'water_help'));

create table public.home_balcony_items (
  home_id uuid not null references public.personal_homes (id) on delete cascade,
  slot smallint not null check (slot between 0 and 5),
  kind text not null check (kind ~ '^[a-z]{2,16}$'),
  primary key (home_id, slot)
);

create table public.home_help_daily (
  helper_id uuid not null references public.profiles (id) on delete cascade,
  home_id uuid not null references public.personal_homes (id) on delete cascade,
  day date not null,
  helps smallint not null default 0,
  rewarded integer not null default 0,
  primary key (helper_id, home_id, day)
);

alter table public.home_balcony_items enable row level security;
alter table public.home_help_daily enable row level security;
revoke all on public.home_balcony_items, public.home_help_daily from public, anon, authenticated;
grant all on public.home_balcony_items, public.home_help_daily to service_role;

-- ───────────── 내 밭 읽기: 같은 키 + 새 키 ─────────────

create or replace function public.lf_home_plots(p_user uuid) returns jsonb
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
    'plotCount', home.balcony_plots,
    'fence', home.balcony_fence,
    'help', home.balcony_help,
    'items', coalesce((select jsonb_agg(jsonb_build_object('slot', i.slot, 'kind', i.kind) order by i.slot)
                         from public.home_balcony_items i where i.home_id = home.id), '[]'::jsonb),
    'plots', coalesce((select jsonb_agg(public.lf_home_plot_json(pl) order by pl.plot_id)
                         from public.home_plots pl where pl.home_id = home.id), '[]'::jsonb)
  );
end;
$$;

-- ───────────── 심기·물 주기·거두기·비료: 칸 번호 규칙만 hp-0~hp-9 로 (심기는 열린 칸 수도 확인) ─────────────

create or replace function public.lf_home_plot_plant(p_user uuid, p_request uuid, p_plot text, p_seed text, p_crop text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  seeds public.inventory_items;
  plot public.home_plots;
begin
  if p_user is null or p_request is null or coalesce(p_plot, '') !~ '^hp-[0-9]$'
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
  -- 물을 안 줬거나(씨앗), 이미 다 자랐으면(시간이 지났으면) 줄 수 없다 (DB 시각)
  if plot.water_count = 0 or plot.watered_at is null then
    return jsonb_build_object('ok', false, 'code', 'not_growing');
  end if;
  remain_ms := floor(extract(epoch from (plot.watered_at + make_interval(secs => p_grow_ms / 1000.0) - now())) * 1000)::bigint;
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

-- ───────────── 울타리 색 (무료) ─────────────

create function public.lf_home_balcony_fence(p_user uuid, p_fence text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  home public.personal_homes;
begin
  if p_user is null or coalesce(p_fence, '') !~ '^[a-z]{2,16}$' then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  select * into home from public.personal_homes where owner_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_home');
  end if;
  if not home.balcony_built then
    return jsonb_build_object('ok', false, 'code', 'no_balcony');
  end if;
  update public.personal_homes set balcony_fence = p_fence, updated_at = now() where id = home.id;
  return jsonb_build_object('ok', true, 'fence', p_fence);
end;
$$;

-- ───────────── 친구 물 주기 허용 켜기·끄기 ─────────────

create function public.lf_home_set_help(p_user uuid, p_on boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  home public.personal_homes;
begin
  if p_user is null or p_on is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  select * into home from public.personal_homes where owner_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_home');
  end if;
  update public.personal_homes set balcony_help = p_on, updated_at = now() where id = home.id;
  return jsonb_build_object('ok', true, 'help', p_on);
end;
$$;

-- ───────────── 가구 놓기(p_kind 가 있으면 사기 + 놓기) · 치우기(p_kind 가 null) ─────────────

create function public.lf_home_balcony_item(p_user uuid, p_request uuid, p_slot integer, p_kind text, p_cost integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  have integer;
begin
  if p_user is null or p_request is null or p_slot is null or p_slot not between 0 and 5
     or (p_kind is not null and (p_kind !~ '^[a-z]{2,16}$' or p_cost is null or p_cost not between 1 and 1000))
     or (p_kind is null and p_cost is not null) then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  select * into home from public.personal_homes where owner_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_home');
  end if;
  select * into prev from public.home_farm_events where user_id = p_user and request_id = p_request;
  if found then
    if prev.kind <> 'item' then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'progress', public.lf_progress_json(p_user));
  end if;
  if not home.balcony_built then
    return jsonb_build_object('ok', false, 'code', 'no_balcony');
  end if;
  if p_kind is null then
    if not exists (select 1 from public.home_balcony_items where home_id = home.id and slot = p_slot) then
      return jsonb_build_object('ok', false, 'code', 'empty');
    end if;
    delete from public.home_balcony_items where home_id = home.id and slot = p_slot;
  else
    if exists (select 1 from public.home_balcony_items where home_id = home.id and slot = p_slot) then
      return jsonb_build_object('ok', false, 'code', 'occupied');
    end if;
    select currency into have from public.player_progress where user_id = p_user for update;
    if not found or have < p_cost then
      return jsonb_build_object('ok', false, 'code', 'not_enough');
    end if;
    update public.player_progress set currency = currency - p_cost, updated_at = now() where user_id = p_user;
    insert into public.home_balcony_items (home_id, slot, kind) values (home.id, p_slot, p_kind);
  end if;
  insert into public.home_farm_events (user_id, request_id, kind, plot_id) values (p_user, p_request, 'item', null);
  return jsonb_build_object('ok', true, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 밭 늘리기 (6 → 8 → 10, 한 단계씩) ─────────────

create function public.lf_home_balcony_expand(p_user uuid, p_request uuid, p_to integer, p_cost integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.home_farm_events;
  home public.personal_homes;
  have integer;
begin
  if p_user is null or p_request is null or p_to is null or p_to not in (8, 10) or p_cost is null or p_cost not between 1 and 100000 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  select * into home from public.personal_homes where owner_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_home');
  end if;
  select * into prev from public.home_farm_events where user_id = p_user and request_id = p_request;
  if found then
    if prev.kind <> 'expand' then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'plotCount', home.balcony_plots, 'progress', public.lf_progress_json(p_user));
  end if;
  if not home.balcony_built then
    return jsonb_build_object('ok', false, 'code', 'no_balcony');
  end if;
  -- 한 단계씩만: 6 → 8, 8 → 10
  if not ((home.balcony_plots = 6 and p_to = 8) or (home.balcony_plots = 8 and p_to = 10)) then
    return jsonb_build_object('ok', false, 'code', 'max_plots');
  end if;
  select currency into have from public.player_progress where user_id = p_user for update;
  if not found or have < p_cost then
    return jsonb_build_object('ok', false, 'code', 'not_enough');
  end if;
  update public.player_progress set currency = currency - p_cost, updated_at = now() where user_id = p_user;
  update public.personal_homes set balcony_plots = p_to, updated_at = now() where id = home.id;
  insert into public.home_farm_events (user_id, request_id, kind) values (p_user, p_request, 'expand');
  return jsonb_build_object('ok', true, 'plotCount', p_to, 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 손님이 대신 물 주기 (물만. 도와준 친구에게 도토리) ─────────────

create function public.lf_home_plot_water_help(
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
          or (plot.water_count = 1 and plot.watered_at <= now() - make_interval(secs => p_grow_ms / 1000.0))) then
    return jsonb_build_object('ok', false, 'code', 'not_thirsty', 'plot', public.lf_home_plot_json(plot));
  end if;
  update public.home_plots set water_count = water_count + 1, watered_at = now()
  where home_id = home.id and plot_id = p_plot
  returning * into plot;
  -- 도와준 친구의 하루 보상 한도(모든 집 합계)를 넘으면 물만 주고 도토리는 없다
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

-- ───────────── 실행 권한: 게임 서버(service_role)만 ─────────────

revoke all on function
  public.lf_home_plots(uuid),
  public.lf_home_plot_plant(uuid, uuid, text, text, text),
  public.lf_home_plot_water(uuid, uuid, text, integer),
  public.lf_home_plot_harvest(uuid, uuid, text, jsonb, integer),
  public.lf_home_plot_fertilize(uuid, uuid, text, integer),
  public.lf_home_balcony_fence(uuid, text),
  public.lf_home_set_help(uuid, boolean),
  public.lf_home_balcony_item(uuid, uuid, integer, text, integer),
  public.lf_home_balcony_expand(uuid, uuid, integer, integer),
  public.lf_home_plot_water_help(uuid, uuid, uuid, text, integer, integer, integer, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_home_plots(uuid),
  public.lf_home_plot_plant(uuid, uuid, text, text, text),
  public.lf_home_plot_water(uuid, uuid, text, integer),
  public.lf_home_plot_harvest(uuid, uuid, text, jsonb, integer),
  public.lf_home_plot_fertilize(uuid, uuid, text, integer),
  public.lf_home_balcony_fence(uuid, text),
  public.lf_home_set_help(uuid, boolean),
  public.lf_home_balcony_item(uuid, uuid, integer, text, integer),
  public.lf_home_balcony_expand(uuid, uuid, integer, integer),
  public.lf_home_plot_water_help(uuid, uuid, uuid, text, integer, integer, integer, integer)
to service_role;
