-- [개발·테스트 전용] Supabase 가 원래 만들어 두는 것들의 최소 흉내.
-- 실제 Supabase 에는 이미 있으므로 이 파일은 절대 Supabase 에 적용하지 않는다.
-- 로컬 PGlite(진짜 Postgres 를 WebAssembly 로 돌린 것)에서 migrations/*.sql 을 그대로 실행해 보기 위해 쓴다.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  encrypted_password text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  email_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Supabase 의 auth.uid(): 요청에 담긴 JWT 의 sub
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;

-- Supabase 는 public 스키마에 새로 만든 테이블·함수를 anon/authenticated 에게도 기본으로 열어 준다.
-- 같은 조건에서 마이그레이션의 revoke 가 제대로 막는지 확인하려고 똑같이 설정한다.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

-- 로컬 인증 흉내(localAuth.ts)용 갱신 토큰 보관
create table auth.lf_local_refresh_tokens (
  token_hash text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);
