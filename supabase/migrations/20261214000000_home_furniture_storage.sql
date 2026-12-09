-- LITTLE FOREST 개인 집 시스템 4-3단계: 가구 보관함 읽기 + 편집 결과에 보관함을 함께 돌려주기
--
--  · lf_home_storage(p_user): 그 사용자의 보관함 (수량 1 이상인 종류만, 종류 이름 순). 게임 서버(service_role) 전용.
--    p_user 는 게임 서버가 JWT 로 검증한 사용자 id 만 넣는다 — 클라이언트가 다른 사람을 지정할 수 없다.
--  · lf_home_finish_edit 를 바꿔 끼운다: 편집 성공 결과에 같은 트랜잭션 안의 보관함(storage)을 더한다.
--    → 서버가 배치·보관함을 한 번에 같은 시점 값으로 받는다 (따로 읽다가 어긋나는 일이 없다).
--
-- 표 구조·기존 데이터는 바꾸지 않는다. 20261211·20261212·20261213 파일도 고치지 않는다.

-- 보관함 목록 (도우미 — 직접 부를 수 없음)
create function public.lf_home_storage_json(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', o.kind, 'quantity', o.quantity) order by o.kind), '[]'::jsonb)
    from public.owned_furniture o
   where o.user_id = p_user and o.quantity > 0;
$$;

-- 게임 서버용: 내 보관함
create function public.lf_home_storage(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is null or not exists (select 1 from public.profiles where id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'storage', public.lf_home_storage_json(p_user));
end;
$$;

-- 편집 마무리: revision + 1, 최신 배치 + 그 집 주인의 보관함
create or replace function public.lf_home_finish_edit(p_home uuid, p_extra jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_owner uuid;
begin
  update public.personal_homes set revision = revision + 1, updated_at = now() where id = p_home returning owner_id into v_owner;
  return jsonb_build_object('ok', true, 'home', public.lf_home_layout_json(p_home), 'storage', public.lf_home_storage_json(v_owner))
         || coalesce(p_extra, '{}'::jsonb);
end;
$$;

-- 실행 권한: 게임 서버는 lf_home_storage 만 더 부를 수 있다. 도우미는 아무도 직접 못 부른다
revoke all on function
  public.lf_home_storage_json(uuid),
  public.lf_home_storage(uuid),
  public.lf_home_finish_edit(uuid, jsonb)
from public, anon, authenticated, service_role;

grant execute on function public.lf_home_storage(uuid) to service_role;
