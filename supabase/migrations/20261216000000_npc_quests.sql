-- LITTLE FOREST Stage 5-4: 주민 연속 퀘스트 (보리 → 나루 → 포근이 → 포근이), 플레이어별 진행 저장
--
--  · quest_defs        : 퀘스트 순서·주는 주민·보상 도토리. shared/src/data/quests.ts 와 같아야 한다 (테스트로 확인).
--  · quest_objectives  : 퀘스트별 목표 (채집/판매/구매 · 어떤 아이템 · 몇 개)
--  · player_quests     : 사용자별 퀘스트 진행 (행이 없으면 not_started). 완료한 퀘스트 행도 지우지 않아 이력이 남는다.
--                        사용자마다 진행 중(active/ready_to_claim)인 퀘스트는 하나뿐 (부분 고유 인덱스).
--  · quest_events      : 진행도에 반영한 사건 (사용자별 사건 id 로 한 번만). 상점은 거래 요청 id, 채집은 서버가 만든 id.
--
-- 진행도는 "실제로 성공한 사건"과 같은 트랜잭션에서만 오른다:
--  · lf_gather_tracked      = lf_gather(기존, 그대로) + 성공하면 퀘스트 기록
--  · lf_shop_sell_tracked   = lf_shop_sell(Stage 5-3, 그대로) + 새로 반영된 거래면 퀘스트 기록
--  · lf_shop_buy_tracked    = lf_shop_buy(Stage 5-3, 그대로) + 새로 반영된 거래면 퀘스트 기록
--  퀘스트 기록이 실패하면 채집·거래까지 함께 취소된다 (한 문장 = 한 트랜잭션).
-- 보상(도토리)과 "완료" 표시는 lf_quest_claim 한 트랜잭션에서 함께 바뀐다. 두 번 불러도 한 번만 지급된다.
--
-- 기존 함수(lf_gather, lf_shop_sell, lf_shop_buy)의 입력·반환 형식은 바꾸지 않는다. 기존 마이그레이션 파일도 고치지 않는다 (forward-only).
-- p_user 는 게임 서버가 JWT 로 검증한 사용자 id 만 넣는다. 함수는 게임 서버(service_role)만 부를 수 있다.

-- ───────────── 퀘스트 정의 ─────────────

create table public.quest_defs (
  quest_id text primary key check (quest_id ~ '^[a-z_]{1,40}$'),
  quest_order integer not null unique check (quest_order >= 1),
  giver text not null check (giver ~ '^[a-z]{1,20}$'),
  reward_currency integer not null check (reward_currency between 1 and 1000)
);

create table public.quest_objectives (
  quest_id text not null references public.quest_defs (quest_id) on delete cascade,
  objective_id text not null check (objective_id ~ '^[a-z_]{1,40}$'),
  event_type text not null check (event_type in ('gather', 'sell', 'buy')),
  -- null = 그 사건의 모든 상품 (판매: 채집물 3종, 구매: 가구 전부)
  item_id text check (item_id is null or item_id ~ '^[A-Za-z0-9_]{1,40}$'),
  target integer not null check (target between 1 and 999),
  primary key (quest_id, objective_id)
);

insert into public.quest_defs (quest_id, quest_order, giver, reward_currency) values
  ('gather_wildflowers', 1, 'bori', 20),
  ('gather_forest_materials', 2, 'naru', 30),
  ('sell_gathered_items', 3, 'pogeun', 40),
  ('purchase_home_furniture', 4, 'pogeun', 50);

insert into public.quest_objectives (quest_id, objective_id, event_type, item_id, target) values
  ('gather_wildflowers', 'wildflower', 'gather', 'wildflower', 5),
  ('gather_forest_materials', 'mushroom', 'gather', 'mushroom', 3),
  ('gather_forest_materials', 'branch', 'gather', 'branch', 3),
  ('sell_gathered_items', 'sold', 'sell', null, 3),
  ('purchase_home_furniture', 'furniture', 'buy', null, 1);

-- ───────────── 사용자별 진행 ─────────────

create table public.player_quests (
  user_id uuid not null references public.profiles (id) on delete cascade,
  quest_id text not null references public.quest_defs (quest_id),
  status text not null check (status in ('active', 'ready_to_claim', 'completed')),
  -- 목표 id → 센 수 (목표 수를 넘지 않는다)
  progress jsonb not null default '{}'::jsonb check (jsonb_typeof(progress) = 'object' and pg_column_size(progress) <= 2048),
  started_at timestamptz not null default now(),
  -- 목표를 모두 채운 시각
  completed_at timestamptz,
  -- 보상을 받은 시각
  claimed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, quest_id),
  constraint player_quests_claimed_iff_completed check ((status = 'completed') = (claimed_at is not null)),
  constraint player_quests_done_has_time check (status = 'active' or completed_at is not null)
);
-- 진행 중(또는 보상 대기)인 퀘스트는 사용자당 하나
create unique index player_quests_one_open on public.player_quests (user_id) where status in ('active', 'ready_to_claim');

create table public.quest_events (
  user_id uuid not null references public.profiles (id) on delete cascade,
  event_id uuid not null,
  quest_id text not null references public.quest_defs (quest_id),
  event_type text not null check (event_type in ('gather', 'sell', 'buy')),
  amount integer not null check (amount between 1 and 10000),
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);
create index quest_events_user_quest_idx on public.quest_events (user_id, quest_id);

-- 브라우저(anon/authenticated)는 아무것도 못 읽고 못 쓴다. 게임 서버(service_role)만
alter table public.quest_defs enable row level security;
alter table public.quest_objectives enable row level security;
alter table public.player_quests enable row level security;
alter table public.quest_events enable row level security;
revoke all on public.quest_defs, public.quest_objectives, public.player_quests, public.quest_events from public, anon, authenticated;
grant all on public.quest_defs, public.quest_objectives, public.player_quests, public.quest_events to service_role;

-- ───────────── 도우미 (다른 lf_quest_* 함수 안에서만) ─────────────

-- 내 퀘스트 상태 {current, completed, next}
create function public.lf_quest_state_json(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'current', (
      select jsonb_build_object(
        'questId', q.quest_id,
        'status', q.status,
        'progress', q.progress,
        'startedAt', floor(extract(epoch from q.started_at) * 1000)::bigint,
        'completedAt', case when q.completed_at is null then null else floor(extract(epoch from q.completed_at) * 1000)::bigint end,
        'claimedAt', null
      )
      from public.player_quests q
      where q.user_id = p_user and q.status in ('active', 'ready_to_claim')
    ),
    'completed', coalesce((
      select jsonb_agg(q.quest_id order by d.quest_order)
      from public.player_quests q join public.quest_defs d on d.quest_id = q.quest_id
      where q.user_id = p_user and q.status = 'completed'
    ), '[]'::jsonb),
    'next', case
      when exists (select 1 from public.player_quests where user_id = p_user and status in ('active', 'ready_to_claim')) then null
      else (
        select d.quest_id from public.quest_defs d
        where not exists (select 1 from public.player_quests q where q.user_id = p_user and q.quest_id = d.quest_id)
        order by d.quest_order limit 1
      )
    end
  );
$$;

-- 성공한 사건 하나를 진행 중인 퀘스트에 반영한다. 바뀐 게 없으면 null (진행 중 퀘스트 없음·상관없는 사건·이미 센 사건).
-- p_items = [{itemId, quantity}] (채집 보상 / 판매·구매 상품). 반드시 사건을 저장한 같은 트랜잭션 안에서 부른다.
create function public.lf_quest_record(p_user uuid, p_event uuid, p_type text, p_items jsonb) returns jsonb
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

-- 시작·보상 공통 확인: 마을 구성원이고 진행 데이터가 있는지 (있으면 그 행을 잠가 같은 사람의 퀘스트 처리를 한 줄로 세운다)
create function public.lf_quest_lock(p_user uuid, p_village uuid) returns text
language plpgsql set search_path = '' as $$
begin
  if p_user is null or p_village is null then
    return 'bad_request';
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return 'not_member';
  end if;
  perform 1 from public.player_progress where user_id = p_user for update;
  if not found then
    return 'no_progress';
  end if;
  return null;
end;
$$;

-- ───────────── 서버가 부르는 함수 ─────────────

-- 내 퀘스트 상태 (입장·재접속 때)
create function public.lf_quest_get_state(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', true, 'state', public.lf_quest_state_json(p_user));
$$;

-- 이 주민에게서 다음 퀘스트 수락. 어떤 퀘스트인지는 DB 가 순서로 정한다 (클라가 고르지 않는다)
create function public.lf_quest_start(p_user uuid, p_village uuid, p_giver text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  why text;
  d public.quest_defs;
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
  insert into public.player_quests (user_id, quest_id, status, progress)
  values (
    p_user, d.quest_id, 'active',
    (select coalesce(jsonb_object_agg(objective_id, 0), '{}'::jsonb) from public.quest_objectives where quest_id = d.quest_id)
  );
  return jsonb_build_object('ok', true, 'questId', d.quest_id, 'state', public.lf_quest_state_json(p_user));
end;
$$;

-- 보상 받기: 목표를 다시 확인하고, 도토리 지급과 완료 표시를 한 트랜잭션에서. 이미 받았으면 다시 주지 않는다
create function public.lf_quest_claim(p_user uuid, p_village uuid, p_giver text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  why text;
  q public.player_quests;
  d public.quest_defs;
begin
  why := public.lf_quest_lock(p_user, p_village);
  if why is not null then
    return jsonb_build_object('ok', false, 'code', why);
  end if;
  select * into q from public.player_quests where user_id = p_user and status in ('active', 'ready_to_claim') for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nothing_to_claim');
  end if;
  select * into d from public.quest_defs where quest_id = q.quest_id;
  if d.giver is distinct from p_giver then
    return jsonb_build_object('ok', false, 'code', 'wrong_npc');
  end if;
  if q.status <> 'ready_to_claim' or exists (
    select 1 from public.quest_objectives o
    where o.quest_id = q.quest_id and coalesce((q.progress ->> o.objective_id)::integer, 0) < o.target
  ) then
    return jsonb_build_object('ok', false, 'code', 'not_ready');
  end if;
  begin
    update public.player_progress set currency = currency + d.reward_currency, updated_at = now() where user_id = p_user;
    update public.player_quests set status = 'completed', claimed_at = now(), updated_at = now()
    where user_id = p_user and quest_id = q.quest_id;
  exception when check_violation then
    return jsonb_build_object('ok', false, 'code', 'currency_full');
  end;
  return jsonb_build_object(
    'ok', true,
    'questId', q.quest_id,
    'reward', d.reward_currency,
    'progress', public.lf_progress_json(p_user),
    'state', public.lf_quest_state_json(p_user)
  );
end;
$$;

-- 채집 + 퀘스트 기록 (한 트랜잭션). 반환은 lf_gather 그대로 + 진행도가 바뀌었으면 quest
create function public.lf_gather_tracked(
  p_user uuid, p_village uuid, p_spot text, p_reward jsonb, p_cooldown_s integer, p_event uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  q jsonb;
begin
  r := public.lf_gather(p_user, p_village, p_spot, p_reward, p_cooldown_s);
  if coalesce((r ->> 'ok')::boolean, false) then
    q := public.lf_quest_record(p_user, coalesce(p_event, gen_random_uuid()), 'gather', p_reward -> 'items');
    if q is not null then
      r := r || jsonb_build_object('quest', q);
    end if;
  end if;
  return r;
end;
$$;

-- 판매 + 퀘스트 기록 (한 트랜잭션). 같은 요청 id 의 다시 보내기(duplicate)는 세지 않는다. 사건 id = 거래 요청 id
create function public.lf_shop_sell_tracked(p_user uuid, p_village uuid, p_request uuid, p_item text, p_quantity integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  q jsonb;
begin
  r := public.lf_shop_sell(p_user, p_village, p_request, p_item, p_quantity);
  if coalesce((r ->> 'ok')::boolean, false) and not coalesce((r -> 'trade' ->> 'duplicate')::boolean, true) then
    q := public.lf_quest_record(p_user, p_request, 'sell',
      jsonb_build_array(jsonb_build_object('itemId', r -> 'trade' ->> 'productId', 'quantity', (r -> 'trade' ->> 'quantity')::integer)));
    if q is not null then
      r := r || jsonb_build_object('quest', q);
    end if;
  end if;
  return r;
end;
$$;

-- 구매 + 퀘스트 기록 (한 트랜잭션). 보관함에 실제로 들어간 구매만 센다
create function public.lf_shop_buy_tracked(p_user uuid, p_village uuid, p_request uuid, p_kind text, p_quantity integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  q jsonb;
begin
  r := public.lf_shop_buy(p_user, p_village, p_request, p_kind, p_quantity);
  if coalesce((r ->> 'ok')::boolean, false) and not coalesce((r -> 'trade' ->> 'duplicate')::boolean, true) then
    q := public.lf_quest_record(p_user, p_request, 'buy',
      jsonb_build_array(jsonb_build_object('itemId', r -> 'trade' ->> 'productId', 'quantity', (r -> 'trade' ->> 'quantity')::integer)));
    if q is not null then
      r := r || jsonb_build_object('quest', q);
    end if;
  end if;
  return r;
end;
$$;

-- ───────────── 실행 권한 ─────────────
-- 게임 서버(service_role)는 아래 여섯 함수만. 도우미는 아무도 직접 부를 수 없다 (브라우저 역할은 전부 불가)
revoke all on function
  public.lf_quest_state_json(uuid),
  public.lf_quest_record(uuid, uuid, text, jsonb),
  public.lf_quest_lock(uuid, uuid),
  public.lf_quest_get_state(uuid),
  public.lf_quest_start(uuid, uuid, text),
  public.lf_quest_claim(uuid, uuid, text),
  public.lf_gather_tracked(uuid, uuid, text, jsonb, integer, uuid),
  public.lf_shop_sell_tracked(uuid, uuid, uuid, text, integer),
  public.lf_shop_buy_tracked(uuid, uuid, uuid, text, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.lf_quest_get_state(uuid),
  public.lf_quest_start(uuid, uuid, text),
  public.lf_quest_claim(uuid, uuid, text),
  public.lf_gather_tracked(uuid, uuid, text, jsonb, integer, uuid),
  public.lf_shop_sell_tracked(uuid, uuid, uuid, text, integer),
  public.lf_shop_buy_tracked(uuid, uuid, uuid, text, integer)
to service_role;
