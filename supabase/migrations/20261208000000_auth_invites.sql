-- LITTLE FOREST 6단계: 프로필 · 마을 · 구성원 · 초대
--
-- 보안 원칙
--  1) 브라우저(anon / authenticated 역할)는 이 테이블들에 "쓰기"를 전혀 할 수 없다.
--     읽기도 RLS 로 "내 것 / 내가 속한 마을 것"만. 초대(invites)는 읽기조차 불가.
--  2) 초대 생성·사용·취소, 구성원 추가·해제는 모두 아래 lf_* 함수로만 한다.
--     이 함수들은 service_role(게임 서버의 비밀 키)만 실행할 수 있고,
--     게임 서버가 로그인 토큰을 검증한 뒤 "검증된 사용자 ID"를 넘겨 호출한다.
--  3) 초대 토큰 원문은 저장하지 않는다. SHA-256 해시(16진수 64자)만 저장.

-- ───────────── 테이블 ─────────────

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.villages (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 20),
  owner_id uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.village_members (
  village_id uuid not null references public.villages (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (village_id, user_id)
);
create index village_members_user_idx on public.village_members (user_id);
-- 마을마다 소유자(관리자)는 정확히 한 명
create unique index village_members_one_owner on public.village_members (village_id) where role = 'owner';

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  village_id uuid not null references public.villages (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  label text not null default '' check (char_length(label) <= 30),
  created_by uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  max_uses integer not null check (max_uses between 1 and 100),
  use_count integer not null default 0 check (use_count >= 0),
  revoked_at timestamptz,
  check (use_count <= max_uses)
);
create index invites_village_idx on public.invites (village_id);

create table public.invite_redemptions (
  invite_id uuid not null references public.invites (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  redeemed_at timestamptz not null default now(),
  primary key (invite_id, user_id)
);

-- ───────────── 회원가입 → 프로필 자동 생성 ─────────────

create function public.lf_handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  wanted text := btrim(coalesce(new.raw_user_meta_data ->> 'display_name', ''));
begin
  -- 이름이 없거나 규칙에 안 맞으면 이메일 앞부분으로 대신한다
  wanted := regexp_replace(wanted, '[[:cntrl:]]', '', 'g');
  if char_length(wanted) < 1 or char_length(wanted) > 20 then
    wanted := left(coalesce(split_part(new.email, '@', 1), ''), 20);
  end if;
  if char_length(wanted) < 1 then
    wanted := '주민';
  end if;
  insert into public.profiles (id, display_name) values (new.id, wanted);
  return new;
end;
$$;

create trigger lf_on_auth_user_created
  after insert on auth.users
  for each row execute function public.lf_handle_new_user();

-- ───────────── RLS (브라우저가 직접 API 를 불러도 이 규칙이 적용됨) ─────────────

alter table public.profiles enable row level security;
alter table public.villages enable row level security;
alter table public.village_members enable row level security;
alter table public.invites enable row level security;
alter table public.invite_redemptions enable row level security;

-- 정책 안에서 village_members 를 다시 읽으면 무한 반복이 되므로, 검사용 함수를 따로 둔다
create function public.lf_is_member_of(p_village uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.village_members m
    where m.village_id = p_village and m.user_id = (select auth.uid())
  );
$$;
revoke all on function public.lf_is_member_of(uuid) from public;
grant execute on function public.lf_is_member_of(uuid) to authenticated;

create function public.lf_shares_village_with(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.village_members a
    join public.village_members b on a.village_id = b.village_id
    where a.user_id = (select auth.uid()) and b.user_id = p_user
  );
$$;
revoke all on function public.lf_shares_village_with(uuid) from public;
grant execute on function public.lf_shares_village_with(uuid) to authenticated;

-- 프로필: 내 것 + 같은 마을 친구 것만 읽기
create policy "profiles: read self and village mates" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or public.lf_shares_village_with(id));
-- 프로필: 내 이름만 수정 (다른 칸·다른 사람은 불가)
create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- 마을·구성원: 내가 속한 마을만 읽기
create policy "villages: members read" on public.villages
  for select to authenticated using (public.lf_is_member_of(id));
create policy "village_members: members read" on public.village_members
  for select to authenticated using (public.lf_is_member_of(village_id));

-- invites / invite_redemptions: 정책 없음 = 브라우저는 읽기·쓰기 모두 불가

-- 테이블 권한: 기본으로 주어지는 권한을 걷어 내고 필요한 것만 다시 준다
revoke all on public.profiles, public.villages, public.village_members, public.invites, public.invite_redemptions
  from anon, authenticated;
grant select on public.profiles, public.villages, public.village_members to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant all on public.profiles, public.villages, public.village_members, public.invites, public.invite_redemptions
  to service_role;

-- ───────────── 게임 서버 전용 함수 (service_role 만 실행) ─────────────
-- 모두 jsonb 를 돌려준다: { "ok": true, ... } 또는 { "ok": false, "code": "forbidden" | ... }

create function public.lf_is_owner(p_user uuid, p_village uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.village_members
    where village_id = p_village and user_id = p_user and role = 'owner'
  );
$$;

-- 내 정보 + 내가 속한 마을 목록 + 새 마을을 만들 수 있는지
create function public.lf_get_me(p_user uuid, p_allow_create boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  prof public.profiles;
begin
  select * into prof from public.profiles where id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_profile');
  end if;
  return jsonb_build_object(
    'ok', true,
    'userId', prof.id,
    'displayName', prof.display_name,
    'villages', coalesce((
      select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'role', m.role) order by m.joined_at)
      from public.village_members m join public.villages v on v.id = m.village_id
      where m.user_id = p_user
    ), '[]'::jsonb),
    -- 마을 만들기: 서버가 허용한 사람(p_allow_create) 이거나, 아직 마을이 하나도 없을 때(최초 사용자)
    'canCreateVillage', not exists (select 1 from public.villages where owner_id = p_user)
      and (p_allow_create or not exists (select 1 from public.villages))
  );
end;
$$;

-- 마을 만들기: 만든 사람이 소유자(관리자)
create function public.lf_create_village(p_user uuid, p_name text, p_allow_create boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  clean text := btrim(coalesce(p_name, ''));
begin
  if char_length(clean) < 1 or char_length(clean) > 20 then
    return jsonb_build_object('ok', false, 'code', 'invalid_name');
  end if;
  -- 동시에 두 명이 "최초 마을"을 만들지 못하도록 잠근다
  lock table public.villages in share row exclusive mode;
  if exists (select 1 from public.villages where owner_id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'already_owner');
  end if;
  if not p_allow_create and exists (select 1 from public.villages) then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  insert into public.villages (name, owner_id) values (clean, p_user) returning id into v_id;
  insert into public.village_members (village_id, user_id, role) values (v_id, p_user, 'owner')
    on conflict (village_id, user_id) do update set role = 'owner';
  return jsonb_build_object('ok', true, 'villageId', v_id, 'name', clean);
end;
$$;

-- 입장 확인 (Colyseus onAuth)
create function public.lf_check_membership(p_user uuid, p_village uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('ok', true, 'role', m.role, 'displayName', p.display_name)
       from public.village_members m join public.profiles p on p.id = m.user_id
      where m.village_id = p_village and m.user_id = p_user),
    jsonb_build_object('ok', false, 'code', 'not_member')
  );
$$;

-- 초대 만들기 (소유자만)
create function public.lf_create_invite(
  p_user uuid, p_village uuid, p_token_hash text, p_label text, p_expires_at timestamptz, p_max_uses integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invites;
begin
  if not public.lf_is_owner(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  if p_expires_at <= now() or p_expires_at > now() + interval '31 days' then
    return jsonb_build_object('ok', false, 'code', 'invalid_expiry');
  end if;
  if p_max_uses is null or p_max_uses < 1 or p_max_uses > 100 then
    return jsonb_build_object('ok', false, 'code', 'invalid_max_uses');
  end if;
  if (select count(*) from public.invites
       where village_id = p_village and revoked_at is null and expires_at > now() and use_count < max_uses) >= 50 then
    return jsonb_build_object('ok', false, 'code', 'too_many_invites');
  end if;
  insert into public.invites (village_id, token_hash, label, created_by, expires_at, max_uses)
  values (p_village, p_token_hash, left(btrim(coalesce(p_label, '')), 30), p_user, p_expires_at, p_max_uses)
  returning * into inv;
  return jsonb_build_object('ok', true, 'inviteId', inv.id, 'expiresAt', inv.expires_at, 'maxUses', inv.max_uses);
end;
$$;

-- 초대 목록 (소유자만, 해시는 돌려주지 않음)
create function public.lf_list_invites(p_user uuid, p_village uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.lf_is_owner(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  return jsonb_build_object('ok', true, 'invites', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', i.id, 'label', i.label, 'createdAt', i.created_at, 'expiresAt', i.expires_at,
      'maxUses', i.max_uses, 'useCount', i.use_count, 'revokedAt', i.revoked_at,
      'status', case
        when i.revoked_at is not null then 'revoked'
        when i.expires_at <= now() then 'expired'
        when i.use_count >= i.max_uses then 'used_up'
        else 'active' end
    ) order by i.created_at desc)
    from public.invites i where i.village_id = p_village
  ), '[]'::jsonb));
end;
$$;

-- 초대 취소 (소유자만)
create function public.lf_revoke_invite(p_user uuid, p_village uuid, p_invite uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.lf_is_owner(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  update public.invites set revoked_at = coalesce(revoked_at, now())
   where id = p_invite and village_id = p_village;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- 초대 상태 미리 보기 (로그인 전 안내용. 최종 판단은 lf_redeem_invite 가 다시 한다)
create function public.lf_peek_invite(p_token_hash text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object(
       'ok', true,
       'villageName', v.name,
       'expiresAt', i.expires_at,
       'remainingUses', greatest(i.max_uses - i.use_count, 0),
       'status', case
         when i.revoked_at is not null then 'revoked'
         when i.expires_at <= now() then 'expired'
         when i.use_count >= i.max_uses then 'used_up'
         else 'active' end)
     from public.invites i join public.villages v on v.id = i.village_id
     where i.token_hash = p_token_hash),
    jsonb_build_object('ok', false, 'code', 'not_found')
  );
$$;

-- 초대 사용: 검증 + 사용 횟수 증가 + 구성원 등록을 한 트랜잭션으로 (동시에 눌러도 횟수 초과 불가)
create function public.lf_redeem_invite(p_user uuid, p_token_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invites;
  v_name text;
begin
  if not exists (select 1 from public.profiles where id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_profile');
  end if;
  select * into inv from public.invites where token_hash = p_token_hash for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  select name into v_name from public.villages where id = inv.village_id;
  -- 이미 구성원이면 횟수를 쓰지 않고 그대로 입장
  if exists (select 1 from public.village_members where village_id = inv.village_id and user_id = p_user) then
    return jsonb_build_object('ok', true, 'villageId', inv.village_id, 'villageName', v_name, 'alreadyMember', true);
  end if;
  if inv.revoked_at is not null then
    return jsonb_build_object('ok', false, 'code', 'revoked');
  end if;
  if inv.expires_at <= now() then
    return jsonb_build_object('ok', false, 'code', 'expired');
  end if;
  if inv.use_count >= inv.max_uses then
    return jsonb_build_object('ok', false, 'code', 'used_up');
  end if;
  update public.invites set use_count = use_count + 1 where id = inv.id;
  insert into public.village_members (village_id, user_id, role) values (inv.village_id, p_user, 'member');
  insert into public.invite_redemptions (invite_id, user_id) values (inv.id, p_user)
    on conflict do nothing;
  return jsonb_build_object('ok', true, 'villageId', inv.village_id, 'villageName', v_name, 'alreadyMember', false);
end;
$$;

-- 구성원 목록 (소유자만)
create function public.lf_list_members(p_user uuid, p_village uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.lf_is_owner(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  return jsonb_build_object('ok', true, 'members', coalesce((
    select jsonb_agg(jsonb_build_object(
      'userId', m.user_id, 'displayName', p.display_name, 'role', m.role, 'joinedAt', m.joined_at
    ) order by (m.role = 'owner') desc, m.joined_at)
    from public.village_members m join public.profiles p on p.id = m.user_id
    where m.village_id = p_village
  ), '[]'::jsonb));
end;
$$;

-- 구성원 접근 권한 해제 (소유자만, 소유자 자신은 해제 불가)
create function public.lf_remove_member(p_user uuid, p_village uuid, p_target uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.lf_is_owner(p_user, p_village) then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  if p_target = p_user then
    return jsonb_build_object('ok', false, 'code', 'cannot_remove_owner');
  end if;
  delete from public.village_members where village_id = p_village and user_id = p_target and role <> 'owner';
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- 함수 실행 권한: 게임 서버(service_role)만
revoke all on function
  public.lf_handle_new_user(),
  public.lf_is_owner(uuid, uuid),
  public.lf_get_me(uuid, boolean),
  public.lf_create_village(uuid, text, boolean),
  public.lf_check_membership(uuid, uuid),
  public.lf_create_invite(uuid, uuid, text, text, timestamptz, integer),
  public.lf_list_invites(uuid, uuid),
  public.lf_revoke_invite(uuid, uuid, uuid),
  public.lf_peek_invite(text),
  public.lf_redeem_invite(uuid, text),
  public.lf_list_members(uuid, uuid),
  public.lf_remove_member(uuid, uuid, uuid)
from public, anon, authenticated;

grant execute on function
  public.lf_is_owner(uuid, uuid),
  public.lf_get_me(uuid, boolean),
  public.lf_create_village(uuid, text, boolean),
  public.lf_check_membership(uuid, uuid),
  public.lf_create_invite(uuid, uuid, text, text, timestamptz, integer),
  public.lf_list_invites(uuid, uuid),
  public.lf_revoke_invite(uuid, uuid, uuid),
  public.lf_peek_invite(text),
  public.lf_redeem_invite(uuid, text),
  public.lf_list_members(uuid, uuid),
  public.lf_remove_member(uuid, uuid, uuid)
to service_role;
