-- 업데이트 19-B: 반려동물 보물 찾기
--
--  · pet_care_events.reward : 보물 요청이 이미 처리됐을 때 앞 결과(보상)를 그대로 돌려주기 위해
--  · lf_pets_json           : create or replace — 같은 키에 digsToday·playsToday 만 더한다 (옛 코드가 읽어도 괜찮다)
--  · lf_pet_treasure        : 하루 줍기 한도 확인 → 보상 지급(lf_grant_reward, 도감 포함) → 친밀도 올림 → 기록을 한 트랜잭션에서
--
-- 공놀이는 19-A 의 lf_pet_touch(..., 'play', ...) 를 그대로 쓴다. 보상을 뽑는 것은 게임 서버(shared 의 보상표)이고,
-- 여기서는 터무니없는 보상만 거른다. 한도를 넘거나 같은 요청이면 아무것도 바뀌지 않는다.
-- 운영 DB 는 이미 돌아가고 있다: 칸을 더하고 함수를 바꾸기만 한다 (기존 함수의 입력·반환은 그대로).

alter table public.pet_care_events add column reward jsonb;

create or replace function public.lf_pets_json(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'pets', coalesce((
      select jsonb_agg(jsonb_build_object(
               'kind', o.pet_kind,
               'nickname', o.nickname,
               'acquiredAt', o.acquired_at,
               'affinity', o.affinity,
               'treatsToday', coalesce(d.treats, 0),
               'touchToday', coalesce(d.pets, 0),
               'playsToday', coalesce(d.plays, 0),
               'digsToday', coalesce(d.digs, 0)
             ) order by o.acquired_at, o.pet_kind)
        from public.owned_pets o
        left join public.pet_care_daily d
          on d.user_id = o.user_id and d.pet_kind = o.pet_kind and d.day = public.lf_daily_today()
       where o.user_id = p_user
    ), '[]'::jsonb),
    'activePet', (select pp.active_pet from public.player_progress pp where pp.user_id = p_user)
  );
$$;

-- 보물 줍기. p_reward = {items:[{itemId, quantity}], currency}, p_cap = 오늘 줍기 한도, p_gain = 오르는 친밀도.
create function public.lf_pet_treasure(p_user uuid, p_request uuid, p_pet text, p_reward jsonb, p_cap integer, p_gain integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.pet_care_events;
  today date := public.lf_daily_today();
  cur integer;
  used integer;
  next_affinity integer;
  fresh jsonb;
  items jsonb;
  it jsonb;
  cur_reward integer;
begin
  if p_user is null or p_request is null or p_pet is null or p_reward is null or jsonb_typeof(p_reward) <> 'object'
     or p_gain is null or p_gain not between 1 and 10 or p_cap is null or p_cap not between 1 and 20 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  -- 보상 모양: 아이템은 한 가지, 수량·도토리는 작은 값만
  items := coalesce(p_reward -> 'items', '[]'::jsonb);
  cur_reward := coalesce((p_reward ->> 'currency')::integer, 0);
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) > 1 or cur_reward not between 0 and 50
     or (jsonb_array_length(items) = 0 and cur_reward = 0) then
    return jsonb_build_object('ok', false, 'code', 'bad_reward');
  end if;
  for it in select * from jsonb_array_elements(items) loop
    if coalesce(it ->> 'itemId', '') !~ '^[a-z0-9_]{1,40}$' or coalesce((it ->> 'quantity')::integer, 0) not between 1 and 5 then
      return jsonb_build_object('ok', false, 'code', 'bad_reward');
    end if;
  end loop;

  -- 반려동물 행을 잠근다 (같은 반려동물의 간식·쓰다듬기·보물이 차례로)
  select affinity into cur from public.owned_pets where user_id = p_user and pet_kind = p_pet for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_owned');
  end if;

  select * into prev from public.pet_care_events where user_id = p_user and request_id = p_request;
  if found then
    if prev.pet_kind <> p_pet or prev.item_id <> 'treasure' then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'reward', coalesce(prev.reward, '{}'::jsonb), 'fresh', '[]'::jsonb,
                              'gain', prev.gain, 'pets', public.lf_pets_json(p_user), 'progress', public.lf_progress_json(p_user));
  end if;

  select digs into used from public.pet_care_daily where user_id = p_user and pet_kind = p_pet and day = today;
  if coalesce(used, 0) >= p_cap then
    return jsonb_build_object('ok', false, 'code', 'full');
  end if;

  -- 여기부터는 모두 한 트랜잭션: 하나라도 실패하면 함께 취소된다
  fresh := public.lf_grant_reward(p_user, p_reward);
  next_affinity := least(100000, cur + p_gain);
  update public.owned_pets set affinity = next_affinity where user_id = p_user and pet_kind = p_pet;
  insert into public.pet_care_daily (user_id, pet_kind, day, digs, gain)
  values (p_user, p_pet, today, 1, next_affinity - cur)
  on conflict (user_id, pet_kind, day)
  do update set digs = public.pet_care_daily.digs + 1,
                gain = public.pet_care_daily.gain + excluded.gain,
                updated_at = now();
  insert into public.pet_care_events (user_id, request_id, pet_kind, item_id, gain, reward)
  values (p_user, p_request, p_pet, 'treasure', next_affinity - cur, p_reward);

  return jsonb_build_object('ok', true, 'reward', p_reward, 'fresh', fresh, 'gain', next_affinity - cur,
                            'pets', public.lf_pets_json(p_user), 'progress', public.lf_progress_json(p_user));
end;
$$;

-- ───────────── 실행 권한 ─────────────
revoke all on function
  public.lf_pets_json(uuid),
  public.lf_pet_treasure(uuid, uuid, text, jsonb, integer, integer)
from public, anon, authenticated, service_role;

grant execute on function public.lf_pet_treasure(uuid, uuid, text, jsonb, integer, integer) to service_role;
