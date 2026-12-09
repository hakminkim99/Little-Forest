-- LITTLE FOREST 개인 집 시스템 3단계 (선행 수정): 가구 목록 순서를 DB 가 명시적으로 보장한다
--
-- 문제: 20261211000000 의 처음 버전은 템플릿 가구를 한 문장으로 넣어 모든 행의 created_at 이 같았다.
--       배치 목록은 "order by created_at, id" 라서, 같은 시각이면 무작위 uuid 순서가 되어
--       템플릿 순서와 다르게 보였다 (위치·종류 자체는 정상).
-- 해결: created_at 에 기대지 않고 정렬 전용 칸 sort_order 를 둔다.
--  · 새 집: 템플릿 순서(0, 1, 2 …)를 그대로 저장
--  · 이미 있는 집: 지금 목록 순서(created_at, id)대로 0부터 번호를 매긴다.
--    → 행을 지우거나 위치·종류를 바꾸지 않는다. 순서를 "추측"해서 바꾸지도 않는다.
--  · 나중에 가구를 하나씩 더할 때(sort_order 를 안 주면) 그 집의 마지막 번호 + 1
--  · 같은 집 안에서 번호는 겹치지 않는다 (unique) → 몇 번을 읽어도 순서가 같다
--
-- 20261211000000 파일은 이미 적용된 곳이 있으므로 고치지 않고, 이 파일에서 함수를 바꿔 끼운다
-- (create or replace 는 기존 실행 권한을 그대로 둔다. 아래에서 한 번 더 확실히 정리한다).

alter table public.home_furniture add column sort_order integer;

update public.home_furniture f
   set sort_order = r.n
  from (select id, (row_number() over (partition by home_id order by created_at, id) - 1)::integer as n
          from public.home_furniture) r
 where r.id = f.id;

alter table public.home_furniture
  alter column sort_order set not null,
  add constraint home_furniture_sort_order_range check (sort_order between 0 and 9999),
  add constraint home_furniture_sort_order_unique unique (home_id, sort_order);

-- 개수 제한 trigger 가 집 행을 잠근 뒤에 번호를 매긴다 → 동시에 넣어도 번호가 겹치지 않는다
create or replace function public.lf_home_furniture_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.personal_homes where id = new.home_id for update;
  if (select count(*) from public.home_furniture where home_id = new.home_id) >= 40 then
    raise exception '집 하나에 가구는 40개까지예요' using errcode = 'check_violation';
  end if;
  if new.sort_order is null then
    new.sort_order := coalesce((select max(sort_order) + 1 from public.home_furniture where home_id = new.home_id), 0);
  end if;
  return new;
end;
$$;

-- 배치 목록: sort_order 순서 (id 는 혹시 모를 경우의 두 번째 기준)
create or replace function public.lf_home_layout_json(p_home uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'homeId', h.id,
    'template', h.template,
    'templateVersion', h.template_version,
    'name', h.name,
    'revision', h.revision,
    'createdAt', h.created_at,
    'updatedAt', h.updated_at,
    'furniture', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'x', f.x, 'z', f.z,
                                                               'rotY', f.rot_y, 'variant', f.variant)
                                            order by f.sort_order, f.id)
                             from public.home_furniture f where f.home_id = h.id), '[]'::jsonb)
  )
  from public.personal_homes h where h.id = p_home;
$$;

-- 집 만들기: 템플릿 순서를 sort_order 에 그대로 (0부터)
create or replace function public.lf_home_get_or_create(
  p_user uuid, p_template text, p_template_version integer, p_furniture jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_home uuid;
  created boolean := false;
begin
  if p_user is null or not exists (select 1 from public.profiles where id = p_user) then
    return jsonb_build_object('ok', false, 'code', 'no_profile');
  end if;

  select h.id into v_home from public.personal_homes h where h.owner_id = p_user;
  if v_home is null then
    if p_template is null or p_furniture is null or jsonb_typeof(p_furniture) <> 'array'
       or jsonb_array_length(p_furniture) > 40 or octet_length(p_furniture::text) > 16384 then
      return jsonb_build_object('ok', false, 'code', 'invalid_template');
    end if;
    insert into public.personal_homes (owner_id, template, template_version)
    values (p_user, p_template, coalesce(p_template_version, 1))
    on conflict (owner_id) do nothing
    returning id into v_home;
    if v_home is not null then
      created := true;
      insert into public.home_furniture (home_id, kind, x, z, rot_y, variant, sort_order)
      select v_home, e ->> 'kind', (e ->> 'x')::real, (e ->> 'z')::real,
             coalesce((e ->> 'rotY')::real, 0), nullif(e ->> 'variant', ''),
             (n - 1)::integer
        from jsonb_array_elements(p_furniture) with ordinality as t (e, n)
       order by n;
    else
      select h.id into v_home from public.personal_homes h where h.owner_id = p_user;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'created', created, 'home', public.lf_home_layout_json(v_home));
end;
$$;

-- 실행 권한 다시 확인: 게임 서버는 두 함수만, 나머지는 아무도 직접 못 부른다
revoke all on function
  public.lf_home_furniture_limit(),
  public.lf_home_layout_json(uuid),
  public.lf_home_get_or_create(uuid, text, integer, jsonb)
from public, anon, authenticated, service_role;

grant execute on function public.lf_home_get_or_create(uuid, text, integer, jsonb) to service_role;
