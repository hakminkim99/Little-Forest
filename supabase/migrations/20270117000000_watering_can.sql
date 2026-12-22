-- 업데이트 26-A: 구리 물뿌리개 — 물을 한 번 줄 때 옆 칸 하나에도 같이
--
--   · smith_make_items / smith_make_costs : 도구 한 가지를 더한다 (shared/src/data/oreCrafts.ts 와 같아야 한다 — 테스트로 확인).
--     만들기는 기존 lf_smith_make 그대로.
--   · lf_garden_water_pair          : 마을 텃밭 두 칸
--   · lf_home_plot_water_pair       : 발코니 두 칸 (주인)
--   · lf_home_plot_water_help_pair  : 발코니 두 칸 (친구가 대신)
--
-- 세 함수 모두
--   - 고른 칸은 기존 함수(lf_garden_water_help · lf_home_plot_water · lf_home_plot_water_help)로 처리한다. 거절되면 옆 칸도 그대로.
--   - 옆 칸은 게임 서버가 골라 넘긴다. DB 는 물뿌리개가 있는지, 같은 밭의 다른 칸인지, 지금 물이 필요한지 다시 본다.
--     하나라도 아니면 고른 칸에만 준다 (neighbor = null).
--   - 보상과 하루 횟수는 두 칸을 합쳐 한 번만.
-- 기존 함수의 입력·반환 형식은 바꾸지 않는다 (forward-only).

-- ───────────── 만드는 법 ─────────────
insert into public.smith_make_items (item_id, kind) values
  ('copper_watering_can', 'tool')
on conflict (item_id) do update set kind = excluded.kind;

delete from public.smith_make_costs where item_id = 'copper_watering_can';
insert into public.smith_make_costs (item_id, material_id, qty) values
  ('copper_watering_can', 'copper_ore', 8),
  ('copper_watering_can', 'branch', 4),
  ('copper_watering_can', 'silver_coin', 10);

-- ───────────── 마을 텃밭 두 칸 ─────────────
create or replace function public.lf_garden_water_pair(
  p_user uuid, p_village uuid, p_plot text, p_neighbor text, p_grow_ms integer, p_reward integer, p_help_cap integer, p_reward_cap integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pair boolean := false;
  planter uuid;
  main jsonb;
  side jsonb;
begin
  -- 같은 밭(6칸씩)의 다른 칸이고, 물뿌리개가 있을 때만 두 칸
  -- (모양을 먼저 확인한 다음에 숫자로 바꾼다 — 한 조건식에 넣으면 순서가 보장되지 않는다)
  if coalesce(p_plot, '') ~ '^plot-[0-9]{1,2}$' and coalesce(p_neighbor, '') ~ '^plot-[0-9]{1,2}$' and p_plot <> p_neighbor then
    if substring(p_plot from 6)::integer / 6 = substring(p_neighbor from 6)::integer / 6 then
      pair := exists (select 1 from public.player_tools where user_id = p_user and tool_id = 'copper_watering_can');
    end if;
  end if;
  if pair then
    -- 두 사람이 같은 두 칸을 서로 반대로 골라도 멈추지 않게 언제나 번호 순서로 잠근다
    perform 1 from public.garden_plots
      where village_id = p_village and plot_id in (p_plot, p_neighbor)
      order by substring(plot_id from 6)::integer
      for update;
  end if;

  main := public.lf_garden_water_help(p_user, p_village, p_plot, p_grow_ms, p_reward, p_help_cap, p_reward_cap);
  if not (main ->> 'ok')::boolean or not pair then
    return main || jsonb_build_object('neighbor', null);
  end if;

  -- 고른 칸이 남의 칸이면 보상·횟수는 거기서 끝났다 → 옆 칸은 보상 없이. 내 칸이면 옆 칸이 남의 칸일 때 한 번
  select planted_by into planter from public.garden_plots where village_id = p_village and plot_id = p_plot;
  if planter is not null and planter <> p_user then
    side := public.lf_garden_water(p_user, p_village, p_neighbor, p_grow_ms);
  else
    side := public.lf_garden_water_help(p_user, p_village, p_neighbor, p_grow_ms, p_reward, p_help_cap, p_reward_cap);
  end if;
  if not (side ->> 'ok')::boolean then
    return main || jsonb_build_object('neighbor', null);
  end if;
  return main || jsonb_build_object(
    'neighbor', side -> 'plot',
    'rewarded', (main ->> 'rewarded')::integer + (side ->> 'rewarded')::integer,
    'progress', public.lf_progress_json(p_user)
  );
end;
$$;

-- ───────────── 발코니 옆 칸 (안에서만 쓴다) ─────────────
-- 부르는 쪽이 personal_homes 행을 이미 잠갔다 (한 집의 밭 일은 그 행으로 차례를 지킨다). 물을 줬으면 칸, 아니면 null.
create or replace function public.lf_home_plot_water_side(p_user uuid, p_owner uuid, p_plot text, p_neighbor text, p_grow_ms integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  home public.personal_homes;
  plot public.home_plots;
begin
  if coalesce(p_neighbor, '') !~ '^hp-[0-9]$' or p_neighbor = p_plot
     or not exists (select 1 from public.player_tools where user_id = p_user and tool_id = 'copper_watering_can') then
    return null;
  end if;
  select * into home from public.personal_homes where owner_id = p_owner for update;
  if not found or substring(p_neighbor from 4)::integer >= home.balcony_plots then
    return null;
  end if;
  update public.home_plots set water_count = water_count + 1, watered_at = now()
  where home_id = home.id and plot_id = p_neighbor
    and (water_count = 0
         or (water_count = 1
             and watered_at <= now() - make_interval(secs => public.lf_crop_grow_ms(p_grow_ms, in_season) / 1000.0)))
  returning * into plot;
  if not found then
    return null;
  end if;
  return public.lf_home_plot_json(plot);
end;
$$;

-- ───────────── 발코니 두 칸 (주인) ─────────────
create or replace function public.lf_home_plot_water_pair(p_user uuid, p_request uuid, p_plot text, p_neighbor text, p_grow_ms integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  main jsonb;
  side jsonb;
begin
  main := public.lf_home_plot_water(p_user, p_request, p_plot, p_grow_ms);
  if not (main ->> 'ok')::boolean then
    return main;
  end if;
  -- 같은 요청이 다시 왔다: 옆 칸 결과는 기록의 neighbor 에 있다 (물은 다시 주지 않는다)
  if coalesce((main ->> 'duplicate')::boolean, false) then
    return main || jsonb_build_object('plot', (main -> 'plot') - 'neighbor', 'neighbor', main -> 'plot' -> 'neighbor');
  end if;
  side := public.lf_home_plot_water_side(p_user, p_user, p_plot, p_neighbor, p_grow_ms);
  if side is not null then
    update public.home_farm_events set result = result || jsonb_build_object('neighbor', side)
    where user_id = p_user and request_id = p_request;
  end if;
  return main || jsonb_build_object('neighbor', side);
end;
$$;

-- ───────────── 발코니 두 칸 (친구가 대신) ─────────────
create or replace function public.lf_home_plot_water_help_pair(
  p_helper uuid, p_owner uuid, p_request uuid, p_plot text, p_neighbor text, p_grow_ms integer, p_reward integer, p_help_cap integer, p_reward_cap integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  main jsonb;
  side jsonb;
begin
  -- 허용·한도·보상·횟수는 고른 칸에서 한 번만
  main := public.lf_home_plot_water_help(p_helper, p_owner, p_request, p_plot, p_grow_ms, p_reward, p_help_cap, p_reward_cap);
  if not (main ->> 'ok')::boolean then
    return main;
  end if;
  if coalesce((main ->> 'duplicate')::boolean, false) then
    select result -> 'neighbor' into side from public.home_farm_events where user_id = p_helper and request_id = p_request;
    return main || jsonb_build_object('neighbor', side);
  end if;
  side := public.lf_home_plot_water_side(p_helper, p_owner, p_plot, p_neighbor, p_grow_ms);
  if side is not null then
    update public.home_farm_events set result = result || jsonb_build_object('neighbor', side)
    where user_id = p_helper and request_id = p_request;
  end if;
  return main || jsonb_build_object('neighbor', side);
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)만 ─────────────
revoke all on function
  public.lf_garden_water_pair(uuid, uuid, text, text, integer, integer, integer, integer),
  public.lf_home_plot_water_side(uuid, uuid, text, text, integer),
  public.lf_home_plot_water_pair(uuid, uuid, text, text, integer),
  public.lf_home_plot_water_help_pair(uuid, uuid, uuid, text, text, integer, integer, integer, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_garden_water_pair(uuid, uuid, text, text, integer, integer, integer, integer),
  public.lf_home_plot_water_pair(uuid, uuid, text, text, integer),
  public.lf_home_plot_water_help_pair(uuid, uuid, uuid, text, text, integer, integer, integer, integer)
to service_role;
