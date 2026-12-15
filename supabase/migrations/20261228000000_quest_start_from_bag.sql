-- 퀘스트·오늘의 부탁을 받을 때 가방에 이미 있는 재료부터 세기
--
-- 지금까지 '채집(gather)' 목표는 수락한 뒤 새로 채집한 것만 셌다. 그래서 가방에 재료가 넉넉해도 0 에서 시작해
-- "재료가 있는데 더 구해야 하는" 상황이 생겼다.
-- 이제 수락하는 순간 채집 목표마다 가방 수량(목표 수까지)으로 진행도를 채워 시작한다. 재료는 가져가지 않는다.
-- 그 뒤로는 지금처럼 채집할 때마다 오른다 (lf_quest_record·lf_daily_record 는 그대로).
-- 다른 사건(판매·구매·낚시·소원·사냥)은 지난 일을 셀 수 없으니 0 에서 시작한다. 건네주기(deliver)는 원래대로 보고할 때 가방을 본다.
-- 바로 목표를 다 채우면 시작하자마자 '보고 대기(ready_to_claim)' 가 된다.
--
-- lf_quest_start / lf_daily_start 는 입력·반환 형식을 그대로 두고 create or replace 한다.

-- 목표 하나의 시작 진행도: 아이템이 정해진 채집 목표면 가방 수량(목표 수까지), 아니면 0
create function public.lf_quest_bag_start(p_user uuid, p_event_type text, p_item text, p_target integer) returns integer
language sql stable set search_path = '' as $$
  select case
    when p_event_type = 'gather' and p_item is not null then
      least(coalesce((select i.quantity from public.inventory_items i where i.user_id = p_user and i.item_id = p_item), 0), p_target)
    else 0
  end;
$$;

-- 이 주민에게서 다음 퀘스트 수락 (20261216000000_npc_quests.sql 과 같은 입력·반환)
create or replace function public.lf_quest_start(p_user uuid, p_village uuid, p_giver text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  why text;
  d public.quest_defs;
  prog jsonb;
  done boolean;
begin
  why := public.lf_quest_lock(p_user, p_village);
  if why is not null then
    return jsonb_build_object('ok', false, 'code', why);
  end if;
  if exists (select 1 from public.player_quests where user_id = p_user and status in ('active', 'ready_to_claim')) then
    return jsonb_build_object('ok', false, 'code', 'quest_in_progress');
  end if;
  -- 아직 시작하지 않은 가장 앞 순서 (그 앞은 모두 보상까지 받은 상태 — 진행 중인 게 없으므로)
  select * into d from public.quest_defs dd
  where not exists (select 1 from public.player_quests q where q.user_id = p_user and q.quest_id = dd.quest_id)
  order by dd.quest_order limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'all_done');
  end if;
  if d.giver is distinct from p_giver then
    return jsonb_build_object('ok', false, 'code', 'wrong_npc');
  end if;
  -- 가방에 있는 재료부터 센다 (lf_quest_lock 이 player_progress 를 잠가 같은 사람의 가방 변경과 겹치지 않는다)
  select coalesce(jsonb_object_agg(o.objective_id, public.lf_quest_bag_start(p_user, o.event_type, o.item_id, o.target)), '{}'::jsonb),
         coalesce(bool_and(public.lf_quest_bag_start(p_user, o.event_type, o.item_id, o.target) >= o.target), false)
    into prog, done
  from public.quest_objectives o where o.quest_id = d.quest_id;
  insert into public.player_quests (user_id, quest_id, status, progress, completed_at)
  values (p_user, d.quest_id, case when done then 'ready_to_claim' else 'active' end, prog, case when done then now() else null end);
  return jsonb_build_object('ok', true, 'questId', d.quest_id, 'state', public.lf_quest_state_json(p_user));
end;
$$;

-- 오늘의 부탁 받기 (20261227000000_daily_quests.sql 과 같은 입력·반환)
create or replace function public.lf_daily_start(p_user uuid, p_village uuid, p_day date, p_villager text, p_template text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  why text;
  prog jsonb;
  done boolean;
begin
  if p_day is null or p_villager is null or p_villager !~ '^[a-z]{1,20}$' then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  why := public.lf_quest_lock(p_user, p_village);
  if why is not null then
    return jsonb_build_object('ok', false, 'code', why);
  end if;
  if p_day <> public.lf_daily_today() then
    return jsonb_build_object('ok', false, 'code', 'wrong_day');
  end if;
  if not exists (select 1 from public.daily_quest_templates where template_id = p_template) then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  -- 세는 목표(deliver 제외)만. 세는 목표가 없는 부탁(건네주기만)은 지금처럼 'active' 로 시작한다
  select coalesce(jsonb_object_agg(o.objective_id, public.lf_quest_bag_start(p_user, o.event_type, o.item_id, o.target)), '{}'::jsonb),
         coalesce(bool_and(public.lf_quest_bag_start(p_user, o.event_type, o.item_id, o.target) >= o.target), false)
    into prog, done
  from public.daily_quest_objectives o where o.template_id = p_template and o.event_type <> 'deliver';
  insert into public.player_daily_quests (user_id, day, villager_id, template_id, status, progress, completed_at)
  values (p_user, p_day, p_villager, p_template, case when done then 'ready_to_claim' else 'active' end, prog, case when done then now() else null end)
  on conflict (user_id, day, villager_id) do nothing;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'already_started');
  end if;
  return jsonb_build_object('ok', true, 'templateId', p_template, 'board', public.lf_daily_board_json(p_user, p_day));
end;
$$;

-- ───────────── 실행 권한 ─────────────
-- 도우미는 아무도 직접 부를 수 없다. 두 시작 함수는 create or replace 로 기존 권한(게임 서버만)이 유지되지만 다시 적어 둔다
revoke all on function public.lf_quest_bag_start(uuid, text, text, integer) from public, anon, authenticated, service_role;
revoke all on function
  public.lf_quest_start(uuid, uuid, text),
  public.lf_daily_start(uuid, uuid, date, text, text)
from public, anon, authenticated;
grant execute on function
  public.lf_quest_start(uuid, uuid, text),
  public.lf_daily_start(uuid, uuid, date, text, text)
to service_role;
