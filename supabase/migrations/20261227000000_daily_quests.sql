-- 업데이트 8-2: 오늘의 부탁 — 주민마다 매일 바뀌는 랜덤 퀘스트 (플레이어별 진행)
--
--  · daily_quest_templates / daily_quest_objectives : 부탁 템플릿의 보상·목표.
--        shared/src/data/dailyQuests.ts 와 같아야 한다 (server/src/db/dailyQuestRepo.test.ts 가 비교).
--  · player_daily_quests : 사용자·날짜(한국 시간)·주민별 부탁 진행. 연속 퀘스트의 "진행 중 하나" 제한과 상관없이
--        하루 여러 개를 동시에 할 수 있다. 지난날의 active 부탁은 그냥 끝난다 (조회는 오늘 날짜만, 지우지 않음).
--  · daily_quest_events : 진행도에 반영한 사건 (사용자·사건 id·주민마다 한 번만).
--
-- 어느 주민이 오늘 어떤 부탁을 하는지는 게임 서버(service_role)가 pickDailyBoard(마을 id, 날짜)로 정해 넘긴다.
-- 진행도는 모든 사건이 지나가는 lf_quest_record 에서 함께 센다: 그 함수를 create or replace 해서
-- 맨 앞에서 lf_daily_record 를 부르고, 아래는 기존 연속 퀘스트 처리를 그대로 둔다 (입력·반환 형식 동일).
-- 'deliver' 목표는 세지 않는다. 보상 받을 때(lf_daily_claim) 가방에서 확인·차감한다.
--
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only).

-- ───────────── 템플릿 ─────────────

create table public.daily_quest_templates (
  template_id text primary key check (template_id ~ '^[a-z_]{1,40}$'),
  reward_currency integer not null check (reward_currency between 1 and 1000),
  reward_coins integer not null check (reward_coins between 0 and 99)
);

create table public.daily_quest_objectives (
  template_id text not null references public.daily_quest_templates (template_id) on delete cascade,
  objective_id text not null check (objective_id ~ '^[a-z_]{1,40}$'),
  event_type text not null check (event_type in ('gather', 'sell', 'fish', 'wish', 'hunt', 'deliver')),
  -- null = 그 사건 전부 (deliver 는 반드시 아이템)
  item_id text check (item_id is null or item_id ~ '^[A-Za-z0-9_]{1,40}$'),
  target integer not null check (target between 1 and 99),
  primary key (template_id, objective_id),
  constraint daily_quest_objectives_deliver_item check (event_type <> 'deliver' or item_id is not null)
);

insert into public.daily_quest_templates (template_id, reward_currency, reward_coins) values
  ('d_fish_any', 25, 2),
  ('d_wildflower', 20, 2),
  ('d_branch', 25, 2),
  ('d_copper', 30, 3),
  ('d_sell', 20, 2),
  ('d_wish', 30, 3),
  ('d_apple_deliver', 25, 3),
  ('d_peach_deliver', 30, 3),
  ('d_lemon_deliver', 30, 3),
  ('d_hunt_jelly', 30, 4),
  ('d_hunt_any', 35, 5),
  ('d_hunt_pebble', 45, 6),
  ('d_mushroom', 25, 2),
  ('d_cosmos_tulip', 25, 2),
  ('d_iron_deliver', 35, 5),
  ('d_raspberry', 20, 2);

insert into public.daily_quest_objectives (template_id, objective_id, event_type, item_id, target) values
  ('d_fish_any', 'fish', 'fish', null, 3),
  ('d_wildflower', 'wildflower', 'gather', 'wildflower', 4),
  ('d_branch', 'branch', 'gather', 'branch', 10),
  ('d_copper', 'copper_ore', 'gather', 'copper_ore', 3),
  ('d_sell', 'sold', 'sell', null, 5),
  ('d_wish', 'wish', 'wish', null, 1),
  ('d_apple_deliver', 'apple', 'deliver', 'apple', 3),
  ('d_peach_deliver', 'peach', 'deliver', 'peach', 2),
  ('d_lemon_deliver', 'lemon', 'deliver', 'lemon', 2),
  ('d_hunt_jelly', 'jelly', 'hunt', 'jelly', 5),
  ('d_hunt_any', 'monster', 'hunt', null, 8),
  ('d_hunt_pebble', 'pebblem', 'hunt', 'pebblem', 2),
  ('d_mushroom', 'mushroom', 'gather', 'mushroom', 4),
  ('d_cosmos_tulip', 'cosmos', 'gather', 'cosmos', 2),
  ('d_cosmos_tulip', 'tulip', 'gather', 'tulip', 2),
  ('d_iron_deliver', 'iron_ore', 'deliver', 'iron_ore', 2),
  ('d_raspberry', 'raspberry', 'gather', 'raspberry', 5);

-- ───────────── 사용자별 진행 ─────────────

create table public.player_daily_quests (
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- 한국 시간 날짜
  day date not null,
  villager_id text not null check (villager_id ~ '^[a-z]{1,20}$'),
  template_id text not null references public.daily_quest_templates (template_id),
  status text not null check (status in ('active', 'ready_to_claim', 'completed')),
  -- 목표 id → 센 수 (목표 수를 넘지 않는다. deliver 목표는 세지 않는다)
  progress jsonb not null default '{}'::jsonb check (jsonb_typeof(progress) = 'object' and pg_column_size(progress) <= 2048),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  claimed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, day, villager_id),
  constraint player_daily_quests_claimed_iff_completed check ((status = 'completed') = (claimed_at is not null))
);
create index player_daily_quests_open_idx on public.player_daily_quests (user_id, day) where status = 'active';

create table public.daily_quest_events (
  user_id uuid not null references public.profiles (id) on delete cascade,
  event_id uuid not null,
  day date not null,
  villager_id text not null,
  event_type text not null check (event_type in ('gather', 'sell', 'fish', 'wish', 'hunt')),
  amount integer not null check (amount between 1 and 10000),
  created_at timestamptz not null default now(),
  primary key (user_id, event_id, villager_id)
);

-- 브라우저(anon/authenticated)는 아무것도 못 읽고 못 쓴다. 게임 서버(service_role)만
alter table public.daily_quest_templates enable row level security;
alter table public.daily_quest_objectives enable row level security;
alter table public.player_daily_quests enable row level security;
alter table public.daily_quest_events enable row level security;
revoke all on public.daily_quest_templates, public.daily_quest_objectives, public.player_daily_quests, public.daily_quest_events
  from public, anon, authenticated;
grant all on public.daily_quest_templates, public.daily_quest_objectives, public.player_daily_quests, public.daily_quest_events
  to service_role;

-- ───────────── 도우미 ─────────────

-- 한국 시간 오늘 날짜 (DB 시계 기준. 서버가 넘긴 날짜가 이것과 다르면 자정 경계라 거절한다)
create function public.lf_daily_today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Seoul')::date;
$$;

-- 그날 내 부탁 행들 [{villagerId, templateId, status, progress}]
create function public.lf_daily_board_json(p_user uuid, p_day date) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'villagerId', q.villager_id,
    'templateId', q.template_id,
    'status', q.status,
    'progress', q.progress
  ) order by q.villager_id), '[]'::jsonb)
  from public.player_daily_quests q
  where q.user_id = p_user and q.day = p_day;
$$;

-- 성공한 사건 하나를 오늘 진행 중인 부탁들에 반영한다 (lf_quest_record 안에서, 사건을 저장한 같은 트랜잭션).
-- 같은 사건은 주민마다 한 번만 센다. 반환 없음.
create function public.lf_daily_record(p_user uuid, p_event uuid, p_type text, p_items jsonb) returns void
language plpgsql set search_path = '' as $$
declare
  today date := public.lf_daily_today();
  q public.player_daily_quests;
  o record;
  it jsonb;
  add_n integer;
  total integer;
  prog jsonb;
  done boolean;
begin
  if p_event is null or p_type is null or p_type = 'deliver' then
    return;
  end if;
  for q in
    select * from public.player_daily_quests
    where user_id = p_user and day = today and status = 'active'
    order by villager_id
    for update
  loop
    prog := q.progress;
    total := 0;
    for o in select * from public.daily_quest_objectives where template_id = q.template_id and event_type = p_type loop
      add_n := 0;
      for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
        if o.item_id is null or o.item_id = it ->> 'itemId' then
          add_n := add_n + greatest(least(coalesce((it ->> 'quantity')::integer, 0), 99), 0);
        end if;
      end loop;
      if add_n > 0 then
        prog := jsonb_set(prog, array[o.objective_id], to_jsonb(least(coalesce((prog ->> o.objective_id)::integer, 0) + add_n, o.target)));
        total := total + add_n;
      end if;
    end loop;
    continue when total = 0;
    insert into public.daily_quest_events (user_id, event_id, day, villager_id, event_type, amount)
    values (p_user, p_event, today, q.villager_id, p_type, least(total, 10000))
    on conflict do nothing;
    continue when not found;
    select coalesce(bool_and(coalesce((prog ->> objective_id)::integer, 0) >= target), true) into done
    from public.daily_quest_objectives where template_id = q.template_id and event_type <> 'deliver';
    update public.player_daily_quests
    set progress = prog,
        status = case when done then 'ready_to_claim' else 'active' end,
        completed_at = case when done then now() else null end,
        updated_at = now()
    where user_id = p_user and day = q.day and villager_id = q.villager_id;
  end loop;
end;
$$;

-- 연속 퀘스트 사건 기록: 입력·반환은 20261216000000_npc_quests.sql 그대로.
-- 바뀐 점은 맨 앞에서 오늘의 부탁을 먼저 기록하는 것뿐 (진행 중 연속 퀘스트가 없으면 아래에서 바로 null 을 돌려주므로 그 앞에서).
create or replace function public.lf_quest_record(p_user uuid, p_event uuid, p_type text, p_items jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  q public.player_quests;
  o record;
  it jsonb;
  add_n integer;
  total integer := 0;
  prog jsonb;
  done boolean;
begin
  if p_event is null then
    raise exception 'quest event id is required';
  end if;
  -- 업데이트 8-2: 오늘의 부탁
  perform public.lf_daily_record(p_user, p_event, p_type, p_items);

  select * into q from public.player_quests where user_id = p_user and status = 'active' for update;
  if not found then
    return null;
  end if;
  prog := q.progress;
  for o in select * from public.quest_objectives where quest_id = q.quest_id and event_type = p_type loop
    add_n := 0;
    for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
      if o.item_id is null or o.item_id = it ->> 'itemId' then
        add_n := add_n + greatest(least(coalesce((it ->> 'quantity')::integer, 0), 99), 0);
      end if;
    end loop;
    if add_n > 0 then
      prog := jsonb_set(prog, array[o.objective_id], to_jsonb(least(coalesce((prog ->> o.objective_id)::integer, 0) + add_n, o.target)));
      total := total + add_n;
    end if;
  end loop;
  if total = 0 then
    return null;
  end if;
  -- 같은 사건은 한 번만
  insert into public.quest_events (user_id, event_id, quest_id, event_type, amount)
  values (p_user, p_event, q.quest_id, p_type, least(total, 10000))
  on conflict do nothing;
  if not found then
    return null;
  end if;
  select coalesce(bool_and(coalesce((prog ->> objective_id)::integer, 0) >= target), false) into done
  from public.quest_objectives where quest_id = q.quest_id;
  update public.player_quests
  set progress = prog,
      status = case when done then 'ready_to_claim' else 'active' end,
      completed_at = case when done then now() else null end,
      updated_at = now()
  where user_id = p_user and quest_id = q.quest_id;
  return public.lf_quest_state_json(p_user);
end;
$$;

-- ───────────── 서버가 부르는 함수 ─────────────

-- 그날 내 부탁 상태 {ok, day, board}
create function public.lf_daily_get_state(p_user uuid, p_day date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', true, 'day', p_day::text, 'board', public.lf_daily_board_json(p_user, p_day));
$$;

-- 오늘의 부탁 받기. 어느 주민에게 어떤 템플릿인지는 서버가 정해 넘긴다 (pickDailyBoard)
create function public.lf_daily_start(p_user uuid, p_village uuid, p_day date, p_villager text, p_template text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  why text;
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
  insert into public.player_daily_quests (user_id, day, villager_id, template_id, status, progress)
  values (
    p_user, p_day, p_villager, p_template, 'active',
    (select coalesce(jsonb_object_agg(objective_id, 0), '{}'::jsonb)
     from public.daily_quest_objectives where template_id = p_template and event_type <> 'deliver')
  )
  on conflict (user_id, day, villager_id) do nothing;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'already_started');
  end if;
  return jsonb_build_object('ok', true, 'templateId', p_template, 'board', public.lf_daily_board_json(p_user, p_day));
end;
$$;

-- 보고하기: 세는 목표를 다시 확인하고, deliver 아이템을 가방에서 건네받고(차감), 도토리·은색 동전 지급과 완료 표시를
-- 한 트랜잭션에서. 이미 받았으면 다시 주지 않는다.
create function public.lf_daily_claim(p_user uuid, p_village uuid, p_day date, p_villager text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  why text;
  q public.player_daily_quests;
  t public.daily_quest_templates;
  o record;
  have integer;
  fresh jsonb := '[]'::jsonb;
begin
  if p_day is null or p_villager is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  why := public.lf_quest_lock(p_user, p_village);
  if why is not null then
    return jsonb_build_object('ok', false, 'code', why);
  end if;
  if p_day <> public.lf_daily_today() then
    return jsonb_build_object('ok', false, 'code', 'wrong_day');
  end if;
  select * into q from public.player_daily_quests where user_id = p_user and day = p_day and villager_id = p_villager for update;
  if not found or q.status = 'completed' then
    return jsonb_build_object('ok', false, 'code', 'nothing_to_claim');
  end if;
  select * into t from public.daily_quest_templates where template_id = q.template_id;
  if exists (
    select 1 from public.daily_quest_objectives ob
    where ob.template_id = q.template_id and ob.event_type <> 'deliver'
      and coalesce((q.progress ->> ob.objective_id)::integer, 0) < ob.target
  ) then
    return jsonb_build_object('ok', false, 'code', 'not_ready');
  end if;
  -- 건네줄 아이템이 가방에 다 있는지 먼저 (모자라면 아무것도 바꾸지 않는다)
  for o in select * from public.daily_quest_objectives where template_id = q.template_id and event_type = 'deliver' loop
    select quantity into have from public.inventory_items where user_id = p_user and item_id = o.item_id for update;
    if coalesce(have, 0) < o.target then
      return jsonb_build_object('ok', false, 'code', 'not_enough_items', 'itemId', o.item_id);
    end if;
  end loop;
  begin
    for o in select * from public.daily_quest_objectives where template_id = q.template_id and event_type = 'deliver' loop
      update public.inventory_items set quantity = quantity - o.target
      where user_id = p_user and item_id = o.item_id and quantity > o.target;
      if not found then
        delete from public.inventory_items where user_id = p_user and item_id = o.item_id;
      end if;
    end loop;
    update public.player_progress set currency = currency + t.reward_currency, updated_at = now() where user_id = p_user;
    if t.reward_coins > 0 then
      fresh := public.lf_grant_reward(p_user, jsonb_build_object(
        'items', jsonb_build_array(jsonb_build_object('itemId', 'silver_coin', 'quantity', t.reward_coins)),
        'currency', 0));
    end if;
    update public.player_daily_quests
    set status = 'completed', completed_at = coalesce(completed_at, now()), claimed_at = now(), updated_at = now()
    where user_id = p_user and day = p_day and villager_id = p_villager;
  exception when check_violation then
    return jsonb_build_object('ok', false, 'code', 'currency_full');
  end;
  return jsonb_build_object(
    'ok', true,
    'templateId', q.template_id,
    'reward', jsonb_build_object('currency', t.reward_currency, 'coins', t.reward_coins),
    'newEntries', fresh,
    'progress', public.lf_progress_json(p_user),
    'board', public.lf_daily_board_json(p_user, p_day)
  );
end;
$$;

-- ───────────── 실행 권한 ─────────────
-- 게임 서버(service_role)는 세 함수만. 도우미는 아무도 직접 부를 수 없다
revoke all on function
  public.lf_daily_today(),
  public.lf_daily_board_json(uuid, date),
  public.lf_daily_record(uuid, uuid, text, jsonb),
  public.lf_daily_get_state(uuid, date),
  public.lf_daily_start(uuid, uuid, date, text, text),
  public.lf_daily_claim(uuid, uuid, date, text)
from public, anon, authenticated, service_role;
-- create or replace 는 기존 권한을 유지하지만, 혹시 몰라 도우미 권한을 다시 막는다
revoke all on function public.lf_quest_record(uuid, uuid, text, jsonb) from public, anon, authenticated, service_role;

grant execute on function
  public.lf_daily_get_state(uuid, date),
  public.lf_daily_start(uuid, uuid, date, text, text),
  public.lf_daily_claim(uuid, uuid, date, text)
to service_role;
