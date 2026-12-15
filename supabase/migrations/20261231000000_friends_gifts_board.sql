-- 업데이트 18: 친구와 함께 — 선물 주고받기 · 마을 게시판
--
--   · gift_events      : 선물 한 번(게임 서버가 만든 요청 id)의 기록. 같은 요청 id 가 다시 와도 한 번만 옮긴다.
--                        최근 24시간 횟수(하루 20번)도 이 표로 센다. 7일 지난 기록은 보낸 사람 것만 정리한다.
--   · lf_send_gift     : 보낸 사람 가방에서 빼고 받는 사람 가방·도감에 넣기를 한 트랜잭션으로.
--                        두 사람 모두 같은 마을 구성원이어야 한다. 거리·공간은 게임 서버가 먼저 확인한다.
--   · board_posts      : 마을 게시판 쪽지 (마을마다 최근 40장만 남긴다).
--   · board_post_hearts: 쪽지 하트 (한 사람이 한 쪽지에 하나).
--   · lf_board_list / lf_board_post / lf_board_delete / lf_board_heart
--
-- 숫자(선물 1~10개, 하루 20번, 쪽지 40자 · 80자, 하루 5장, 40장)는 shared/src/data/friends.ts 와 같다.
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only). 기존 표·데이터는 건드리지 않는다.

-- ───────────── 선물 ─────────────

create table public.gift_events (
  sender_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  village_id uuid not null references public.villages (id) on delete cascade,
  receiver_id uuid not null references public.profiles (id) on delete cascade,
  item_id text not null check (item_id ~ '^[a-z0-9_]{1,40}$'),
  quantity integer not null check (quantity between 1 and 10),
  note text not null default '' check (char_length(note) <= 40),
  created_at timestamptz not null default now(),
  primary key (sender_id, request_id)
);
create index gift_events_sender_time_idx on public.gift_events (sender_id, created_at);

alter table public.gift_events enable row level security;
revoke all on public.gift_events from public, anon, authenticated;
grant all on public.gift_events to service_role;

create function public.lf_send_gift(
  p_from uuid, p_to uuid, p_village uuid, p_request uuid, p_item text, p_qty integer, p_note text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  have integer;
  sent_today integer;
  prev public.gift_events;
  note text := coalesce(p_note, '');
  fresh jsonb := '[]'::jsonb;
begin
  if p_from is null or p_to is null or p_village is null or p_request is null or p_item is null or p_qty is null
     or p_item !~ '^[a-z0-9_]{1,40}$' or p_qty not between 1 and 10 or char_length(note) > 40 then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if p_from = p_to then
    return jsonb_build_object('ok', false, 'code', 'self_gift');
  end if;
  if not public.lf_is_member(p_from, p_village) or not public.lf_is_member(p_to, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;

  -- 같은 요청은 한 번만: 이미 처리한 요청이면 앞 결과처럼 성공만 알린다 (다시 옮기지 않는다)
  select * into prev from public.gift_events where sender_id = p_from and request_id = p_request;
  if found then
    if prev.receiver_id <> p_to or prev.item_id <> p_item or prev.quantity <> p_qty then
      return jsonb_build_object('ok', false, 'code', 'request_conflict');
    end if;
    return jsonb_build_object(
      'ok', true, 'duplicate', true, 'newEntries', '[]'::jsonb,
      'giftsToday', (select count(*) from public.gift_events where sender_id = p_from and created_at > now() - interval '24 hours'),
      'senderProgress', public.lf_progress_json(p_from),
      'receiverProgress', public.lf_progress_json(p_to)
    );
  end if;

  -- 보낸 사람 가방을 잠그고 (같은 사람의 선물·판매가 겹쳐도 개수가 틀리지 않게) 하루 횟수를 센다
  select quantity into have from public.inventory_items where user_id = p_from and item_id = p_item for update;
  select count(*) into sent_today from public.gift_events where sender_id = p_from and created_at > now() - interval '24 hours';
  if sent_today >= 20 then
    return jsonb_build_object('ok', false, 'code', 'daily_limit');
  end if;
  if coalesce(have, 0) < p_qty then
    return jsonb_build_object('ok', false, 'code', 'not_enough_items');
  end if;

  insert into public.gift_events (sender_id, request_id, village_id, receiver_id, item_id, quantity, note)
  values (p_from, p_request, p_village, p_to, p_item, p_qty, note);

  if have = p_qty then
    delete from public.inventory_items where user_id = p_from and item_id = p_item;
  else
    update public.inventory_items set quantity = quantity - p_qty where user_id = p_from and item_id = p_item;
  end if;
  fresh := public.lf_grant_reward(p_to, jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('itemId', p_item, 'quantity', p_qty)), 'currency', 0));

  -- 7일 지난 기록은 정리 (보낸 사람 것만)
  delete from public.gift_events where sender_id = p_from and created_at < now() - interval '7 days';
  return jsonb_build_object(
    'ok', true,
    'newEntries', fresh,
    'giftsToday', sent_today + 1,
    'senderProgress', public.lf_progress_json(p_from),
    'receiverProgress', public.lf_progress_json(p_to)
  );
end;
$$;

revoke all on function public.lf_send_gift(uuid, uuid, uuid, uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.lf_send_gift(uuid, uuid, uuid, uuid, text, integer, text) to service_role;

-- ───────────── 마을 게시판 ─────────────

create table public.board_posts (
  id uuid primary key default gen_random_uuid(),
  village_id uuid not null references public.villages (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null,
  body text not null check (char_length(body) between 1 and 80),
  color text not null check (color in ('yellow', 'pink', 'mint', 'sky', 'lilac')),
  created_at timestamptz not null default now(),
  unique (user_id, request_id)
);
create index board_posts_village_time_idx on public.board_posts (village_id, created_at desc);
create index board_posts_user_time_idx on public.board_posts (user_id, created_at);

create table public.board_post_hearts (
  post_id uuid not null references public.board_posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

alter table public.board_posts enable row level security;
alter table public.board_post_hearts enable row level security;
revoke all on public.board_posts, public.board_post_hearts from public, anon, authenticated;
grant all on public.board_posts, public.board_post_hearts to service_role;

-- 마을 게시판 쪽지 목록 (최신 40장, 새것부터). 구성원 확인은 부르는 함수가 한다
create function public.lf_board_posts_json(p_village uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.j order by x.created_at desc, x.id), '[]'::jsonb)
  from (
    select b.id, b.created_at, jsonb_build_object(
      'id', b.id,
      'userId', b.user_id,
      'name', coalesce((select coalesce(pr.character_name, pr.display_name) from public.profiles pr where pr.id = b.user_id), ''),
      'text', b.body,
      'color', b.color,
      'createdAt', floor(extract(epoch from b.created_at) * 1000)::bigint,
      'hearts', coalesce((select jsonb_agg(h.user_id order by h.created_at) from public.board_post_hearts h where h.post_id = b.id), '[]'::jsonb)
    ) as j
    from public.board_posts b
    where b.village_id = p_village
    order by b.created_at desc, b.id
    limit 40
  ) x;
$$;
revoke all on function public.lf_board_posts_json(uuid) from public, anon, authenticated;

create function public.lf_board_list(p_user uuid, p_village uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  return jsonb_build_object('ok', true, 'posts', public.lf_board_posts_json(p_village));
end;
$$;

create function public.lf_board_post(p_user uuid, p_village uuid, p_request uuid, p_body text, p_color text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  body text := btrim(coalesce(p_body, ''));
  recent integer;
begin
  if p_user is null or p_village is null or p_request is null
     or char_length(body) not between 1 and 80 or p_color is null
     or p_color not in ('yellow', 'pink', 'mint', 'sky', 'lilac') then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  if exists (select 1 from public.board_posts where user_id = p_user and request_id = p_request) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'posts', public.lf_board_posts_json(p_village));
  end if;
  -- 같은 사람의 쪽지 붙이기를 한 줄로 세운다 (하루 개수를 동시에 넘지 않게)
  perform 1 from public.player_progress where user_id = p_user for update;
  select count(*) into recent from public.board_posts where user_id = p_user and created_at > now() - interval '24 hours';
  if recent >= 5 then
    return jsonb_build_object('ok', false, 'code', 'daily_limit');
  end if;
  insert into public.board_posts (village_id, user_id, request_id, body, color)
  values (p_village, p_user, p_request, body, p_color);
  -- 마을마다 최근 40장만 남긴다
  delete from public.board_posts
  where village_id = p_village
    and id not in (select id from public.board_posts where village_id = p_village order by created_at desc, id limit 40);
  return jsonb_build_object('ok', true, 'posts', public.lf_board_posts_json(p_village));
end;
$$;

-- 쪽지 떼기: 붙인 사람 또는 마을 관리자(소유자)만
create function public.lf_board_delete(p_user uuid, p_village uuid, p_post uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  author uuid;
begin
  if p_user is null or p_village is null or p_post is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  select user_id into author from public.board_posts where id = p_post and village_id = p_village;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found', 'posts', public.lf_board_posts_json(p_village));
  end if;
  if author <> p_user and not exists (
    select 1 from public.villages v where v.id = p_village and v.owner_id = p_user
  ) then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  delete from public.board_posts where id = p_post;
  return jsonb_build_object('ok', true, 'posts', public.lf_board_posts_json(p_village));
end;
$$;

-- 하트 누르기·거두기 (누른 상태면 거둔다)
create function public.lf_board_heart(p_user uuid, p_village uuid, p_post uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  hearted boolean;
begin
  if p_user is null or p_village is null or p_post is null then
    return jsonb_build_object('ok', false, 'code', 'bad_request');
  end if;
  if not public.lf_is_member(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;
  if not exists (select 1 from public.board_posts where id = p_post and village_id = p_village) then
    return jsonb_build_object('ok', false, 'code', 'not_found', 'posts', public.lf_board_posts_json(p_village));
  end if;
  delete from public.board_post_hearts where post_id = p_post and user_id = p_user;
  hearted := not found;
  if hearted then
    insert into public.board_post_hearts (post_id, user_id) values (p_post, p_user) on conflict do nothing;
  end if;
  return jsonb_build_object('ok', true, 'hearted', hearted, 'posts', public.lf_board_posts_json(p_village));
end;
$$;

-- 실행 권한: 게임 서버(service_role)만. 브라우저는 부를 수 없다
revoke all on function public.lf_board_list(uuid, uuid) from public, anon, authenticated;
revoke all on function public.lf_board_post(uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.lf_board_delete(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.lf_board_heart(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.lf_board_posts_json(uuid) to service_role;
grant execute on function public.lf_board_list(uuid, uuid) to service_role;
grant execute on function public.lf_board_post(uuid, uuid, uuid, text, text) to service_role;
grant execute on function public.lf_board_delete(uuid, uuid, uuid) to service_role;
grant execute on function public.lf_board_heart(uuid, uuid, uuid) to service_role;
