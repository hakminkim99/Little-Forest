-- Stage 5-6: 채집 저장 결과 확인 (응답을 못 받아도 결과를 확실히 알 수 있게)
--
-- 문제: 게임 서버가 lf_gather_tracked 를 불렀는데 응답이 끊기면(시간 초과·연결 끊김) 저장됐는지 알 수 없다.
--       quest_events 는 퀘스트를 진행 중인 사람만 기록되므로 결과 확인에 쓸 수 없다.
--
--   · gather_events : 채집 시도 하나(서버가 만든 사건 id)의 최종 결과. 'saved' = 지급함, 'void' = 지급하지 않음(앞으로도 안 함)
--   · lf_gather_tracked (다시 정의, 이름·인자·권한 그대로): 맨 먼저 사건 id 를 기록한다.
--       같은 사건 id 가 다시 오면 아무것도 다시 지급하지 않고 앞 결과만 돌려준다 (duplicate).
--   · lf_gather_resolve : 결과를 모를 때 게임 서버가 부른다. 그 사건 id 에 'void' 를 먼저 적어 본다.
--       - 원래 요청이 이미 저장됐으면 → 'saved'
--       - 원래 요청이 아직 처리 중이면 → 그 트랜잭션이 끝날 때까지 기다린 뒤 결과
--       - 원래 요청이 저장되지 않았으면(또는 아직 도착하지 않았으면) → 'void' 가 기록되고, 늦게 도착한 원래 요청은 지급하지 않는다
--
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only). 기존 표·데이터는 건드리지 않는다.

create table public.gather_events (
  user_id uuid not null references public.profiles (id) on delete cascade,
  event_id uuid not null,
  spot_id text not null check (char_length(spot_id) between 1 and 80),
  status text not null check (status in ('saved', 'void')),
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

-- 브라우저(anon/authenticated)는 아무것도 못 읽고 못 쓴다. 게임 서버(service_role)만
alter table public.gather_events enable row level security;
revoke all on public.gather_events from public, anon, authenticated;
grant all on public.gather_events to service_role;

-- 채집 + 퀘스트 기록 (한 트랜잭션) + 사건 결과 기록. 반환은 이전과 같고, 같은 사건이 다시 오면 duplicate
create or replace function public.lf_gather_tracked(
  p_user uuid, p_village uuid, p_spot text, p_reward jsonb, p_cooldown_s integer, p_event uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  q jsonb;
  prev text;
begin
  if p_user is null or p_event is null or p_spot is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  -- 같은 사건은 한 번만. 같은 사건을 처리 중인 트랜잭션이 있으면 여기서 그 결과를 기다린다
  insert into public.gather_events (user_id, event_id, spot_id, status)
  values (p_user, p_event, p_spot, 'saved')
  on conflict (user_id, event_id) do nothing;
  if not found then
    select status into prev from public.gather_events where user_id = p_user and event_id = p_event;
    if prev = 'saved' then
      -- 이미 지급한 사건: 다시 지급하지 않고(퀘스트 진행도 그대로) 지금 진행 상태만 돌려준다
      return jsonb_build_object(
        'ok', true,
        'duplicate', true,
        'newEntries', '[]'::jsonb,
        'progress', public.lf_progress_json(p_user)
      );
    end if;
    return jsonb_build_object('ok', false, 'code', 'void');
  end if;

  r := public.lf_gather(p_user, p_village, p_spot, p_reward, p_cooldown_s);
  if coalesce((r ->> 'ok')::boolean, false) then
    q := public.lf_quest_record(p_user, p_event, 'gather', p_reward -> 'items');
    if q is not null then
      r := r || jsonb_build_object('quest', q);
    end if;
  else
    -- 거절(쿨타임·구성원 아님): 이 사건으로는 지급하지 않았다
    update public.gather_events set status = 'void' where user_id = p_user and event_id = p_event;
  end if;
  -- 결과 확인은 몇 분 안에 끝나므로 하루 지난 기록은 정리한다 (이 사람 것만)
  delete from public.gather_events where user_id = p_user and created_at < now() - interval '1 day';
  return r;
end;
$$;

-- 결과를 모르는 채집 시도의 최종 결과 (없으면 'void' 로 확정한다)
create function public.lf_gather_resolve(p_user uuid, p_event uuid, p_spot text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s text;
begin
  if p_user is null or p_event is null or p_spot is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  insert into public.gather_events (user_id, event_id, spot_id, status)
  values (p_user, p_event, p_spot, 'void')
  on conflict (user_id, event_id) do nothing;
  select status into s from public.gather_events where user_id = p_user and event_id = p_event;
  if s = 'saved' then
    return jsonb_build_object(
      'ok', true,
      'status', 'saved',
      'progress', public.lf_progress_json(p_user),
      'quest', public.lf_quest_state_json(p_user)
    );
  end if;
  return jsonb_build_object('ok', true, 'status', 'void');
end;
$$;

-- 실행 권한: 게임 서버(service_role)만. 브라우저는 부를 수 없다
-- (lf_gather_tracked 는 create or replace 라 기존 권한이 그대로지만, 같은 상태를 다시 분명히 적어 둔다)
revoke all on function
  public.lf_gather_tracked(uuid, uuid, text, jsonb, integer, uuid),
  public.lf_gather_resolve(uuid, uuid, text)
from public, anon, authenticated;
grant execute on function
  public.lf_gather_tracked(uuid, uuid, text, jsonb, integer, uuid),
  public.lf_gather_resolve(uuid, uuid, text)
to service_role;
