-- 업데이트 2: 여울·모모·곰돌의 새 퀘스트 (기존 연속 퀘스트 4개 뒤에 order 5~10 으로 이어 붙인다)
--
--   · quest_defs / quest_objectives 에 6개 퀘스트와 목표 9개를 더한다. shared/src/data/quests.ts 와 같아야 한다 (테스트로 확인).
--   · 진행을 세는 사건에 'fish'(낚시 성공)·'wish'(분수에 동전 던지기 성공)를 더한다. 광석 캐기는 기존 'gather' 로 센다.
--   · lf_grant_catch_tracked / lf_throw_coin_tracked : 기존 함수를 그대로 부르고, 성공했을 때만 같은 트랜잭션에서 퀘스트를 기록한다.
--     (사건 id 는 게임 서버가 만든다. 같은 사건이 다시 와도 진행도는 한 번만 오른다 — lf_quest_record 의 quest_events)
--   · 기존 함수·기존 플레이어의 퀘스트 기록은 바꾸지 않는다. 4개를 끝낸 사람은 모모에게 말을 걸면 5번을 받을 수 있다.
--   · 같은 스크립트를 두 번 실행해도 결과가 같다.
--
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only).

-- ───────────── 사건 종류 넓히기 ─────────────
-- (기존 열 제한은 Postgres 가 붙인 기본 이름 <표>_<열>_check)
alter table public.quest_objectives drop constraint if exists quest_objectives_event_type_check;
alter table public.quest_objectives add constraint quest_objectives_event_type_check
  check (event_type in ('gather', 'sell', 'buy', 'fish', 'wish'));
alter table public.quest_events drop constraint if exists quest_events_event_type_check;
alter table public.quest_events add constraint quest_events_event_type_check
  check (event_type in ('gather', 'sell', 'buy', 'fish', 'wish'));

-- ───────────── 새 퀘스트 정의 ─────────────
insert into public.quest_defs (quest_id, quest_order, giver, reward_currency) values
  ('momo_flower_bouquet', 5, 'momo', 40),
  ('yeoul_pond_catch', 6, 'yeoul', 45),
  ('gomdol_wood_bundle', 7, 'gomdol', 50),
  ('momo_fountain_wish', 8, 'momo', 40),
  ('yeoul_shiny_stones', 9, 'yeoul', 60),
  ('gomdol_golden_gift', 10, 'gomdol', 80)
on conflict (quest_id) do update set quest_order = excluded.quest_order, giver = excluded.giver, reward_currency = excluded.reward_currency;

insert into public.quest_objectives (quest_id, objective_id, event_type, item_id, target) values
  ('momo_flower_bouquet', 'tulip', 'gather', 'tulip', 3),
  ('momo_flower_bouquet', 'daisy', 'gather', 'daisy', 3),
  ('yeoul_pond_catch', 'fish', 'fish', null, 3),
  ('gomdol_wood_bundle', 'branch', 'gather', 'branch', 20),
  ('momo_fountain_wish', 'wish', 'wish', null, 3),
  ('yeoul_shiny_stones', 'copper', 'gather', 'copper_ore', 5),
  ('yeoul_shiny_stones', 'iron', 'gather', 'iron_ore', 3),
  ('gomdol_golden_gift', 'gold', 'gather', 'gold_ore', 1)
on conflict (quest_id, objective_id) do update set event_type = excluded.event_type, item_id = excluded.item_id, target = excluded.target;

-- ───────────── 낚시 + 퀘스트 기록 (한 트랜잭션) ─────────────
-- 반환은 lf_grant_catch 그대로 + 진행도가 바뀌었으면 quest
create or replace function public.lf_grant_catch_tracked(p_user uuid, p_village uuid, p_reward jsonb, p_event uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  q jsonb;
begin
  if p_event is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  r := public.lf_grant_catch(p_user, p_village, p_reward);
  if coalesce((r ->> 'ok')::boolean, false) then
    q := public.lf_quest_record(p_user, p_event, 'fish', p_reward -> 'items');
    if q is not null then
      r := r || jsonb_build_object('quest', q);
    end if;
  end if;
  return r;
end;
$$;

-- ───────────── 동전 던지기 + 퀘스트 기록 (한 트랜잭션) ─────────────
-- 실제로 동전이 줄어든 던지기만 센다 (같은 사건 id 의 다시 보내기 = duplicate 는 세지 않음). 사건 id = 던지기 사건 id
create or replace function public.lf_throw_coin_tracked(
  p_user uuid, p_village uuid, p_event uuid, p_gift_kind text, p_gift_acorns integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  q jsonb;
begin
  r := public.lf_throw_coin(p_user, p_village, p_event, p_gift_kind, p_gift_acorns);
  if coalesce((r ->> 'ok')::boolean, false) and not coalesce((r ->> 'duplicate')::boolean, false) then
    q := public.lf_quest_record(p_user, p_event, 'wish', jsonb_build_array(jsonb_build_object('itemId', 'silver_coin', 'quantity', 1)));
    if q is not null then
      r := r || jsonb_build_object('quest', q);
    end if;
  end if;
  return r;
end;
$$;

-- ───────────── 실행 권한: 게임 서버(service_role)만. 브라우저는 부를 수 없다 ─────────────
revoke all on function
  public.lf_grant_catch_tracked(uuid, uuid, jsonb, uuid),
  public.lf_throw_coin_tracked(uuid, uuid, uuid, text, integer)
from public, anon, authenticated;
grant execute on function
  public.lf_grant_catch_tracked(uuid, uuid, jsonb, uuid),
  public.lf_throw_coin_tracked(uuid, uuid, uuid, text, integer)
to service_role;
