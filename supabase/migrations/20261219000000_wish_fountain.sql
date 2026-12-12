-- 업데이트 1: 광장 분수에 은색 동전 던지기 (소원 빌기)
--
--   · 은색 동전(silver_coin)은 공용 집 안에서 줍는다 → 기존 채집 흐름(lf_gather_tracked) 그대로라 여기서 바꿀 것이 없다.
--     상품표(shop_products)에 넣지 않으므로 팔 수 없다.
--   · wish_events : 던지기 한 번(게임 서버가 만든 사건 id)의 기록. 같은 사건 id 가 다시 와도 동전은 한 번만 줄어든다.
--   · lf_throw_coin : 동전 1개 차감 + (가끔) "분수의 선물" 지급을 한 트랜잭션으로.
--       선물 종류·개수는 게임 서버가 정해서 넘기고, 여기서는 정해진 범위(도토리 3~8개 또는 네잎클로버 1개)인지 다시 확인한다.
--
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only). 기존 표·데이터는 건드리지 않는다.

create table public.wish_events (
  user_id uuid not null references public.profiles (id) on delete cascade,
  event_id uuid not null,
  village_id uuid not null references public.villages (id) on delete cascade,
  gift_kind text not null check (gift_kind in ('none', 'acorn', 'clover')),
  gift_acorns integer not null default 0 check (gift_acorns between 0 and 8),
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

-- 브라우저(anon/authenticated)는 아무것도 못 읽고 못 쓴다. 게임 서버(service_role)만
alter table public.wish_events enable row level security;
revoke all on public.wish_events from public, anon, authenticated;
grant all on public.wish_events to service_role;

create function public.lf_throw_coin(
  p_user uuid, p_village uuid, p_event uuid, p_gift_kind text, p_gift_acorns integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  have integer;
  prev public.wish_events;
  acorns integer := coalesce(p_gift_acorns, 0);
  reward jsonb;
  fresh jsonb := '[]'::jsonb;
begin
  if p_user is null or p_village is null or p_event is null or p_gift_kind is null
     or p_gift_kind not in ('none', 'acorn', 'clover')
     or (p_gift_kind = 'acorn' and acorns not between 3 and 8)
     or (p_gift_kind <> 'acorn' and acorns <> 0) then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;

  begin
    -- 같은 사건은 한 번만. 같은 사건을 처리 중인 트랜잭션이 있으면 여기서 그 결과를 기다린다
    insert into public.wish_events (user_id, event_id, village_id, gift_kind, gift_acorns)
    values (p_user, p_event, p_village, p_gift_kind, acorns)
    on conflict (user_id, event_id) do nothing;
    if not found then
      -- 이미 처리한 사건: 다시 차감·지급하지 않고 앞 결과와 지금 진행 상태만 돌려준다
      select * into prev from public.wish_events where user_id = p_user and event_id = p_event;
      return jsonb_build_object(
        'ok', true,
        'duplicate', true,
        'gift', jsonb_build_object('kind', prev.gift_kind, 'amount', prev.gift_acorns),
        'newEntries', '[]'::jsonb,
        'progress', public.lf_progress_json(p_user)
      );
    end if;

    select quantity into have from public.inventory_items where user_id = p_user and item_id = 'silver_coin' for update;
    if coalesce(have, 0) < 1 then
      -- 이 블록 안의 기록(사건 id)도 함께 되돌린다
      raise exception using errcode = 'P0001', message = 'no_coin';
    end if;
    if have = 1 then
      delete from public.inventory_items where user_id = p_user and item_id = 'silver_coin';
    else
      update public.inventory_items set quantity = quantity - 1 where user_id = p_user and item_id = 'silver_coin';
    end if;

    if p_gift_kind = 'acorn' then
      reward := jsonb_build_object('items', '[]'::jsonb, 'currency', acorns);
    elsif p_gift_kind = 'clover' then
      reward := jsonb_build_object('items', jsonb_build_array(jsonb_build_object('itemId', 'clover', 'quantity', 1)), 'currency', 0);
    end if;
    if reward is not null then
      fresh := public.lf_grant_reward(p_user, reward);
    end if;
  exception
    when sqlstate 'P0001' then
      return jsonb_build_object('ok', false, 'code', sqlerrm);
  end;

  -- 중복 확인은 몇 초 안에 끝나므로 하루 지난 기록은 정리한다 (이 사람 것만)
  delete from public.wish_events where user_id = p_user and created_at < now() - interval '1 day';
  return jsonb_build_object(
    'ok', true,
    'gift', jsonb_build_object('kind', p_gift_kind, 'amount', acorns),
    'newEntries', fresh,
    'progress', public.lf_progress_json(p_user)
  );
end;
$$;

-- 실행 권한: 게임 서버(service_role)만. 브라우저는 부를 수 없다
revoke all on function public.lf_throw_coin(uuid, uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.lf_throw_coin(uuid, uuid, uuid, text, integer) to service_role;
