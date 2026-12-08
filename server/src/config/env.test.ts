import { describe, expect, it } from 'vitest';
import { loadEnv } from './env';

/** 실제 키가 아닌 형식만 맞춘 가짜 값 */
const prod = {
  NODE_ENV: 'production',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'placeholder-not-a-real-key',
  CLIENT_ORIGINS: 'https://little-forest.example.com',
  PUBLIC_CLIENT_URL: 'https://little-forest.example.com',
};

describe('운영(production) 환경변수 검사', () => {
  it('올바른 운영 설정은 통과', () => {
    const env = loadEnv({ ...prod, TRUST_PROXY: '1' });
    expect(env.CLIENT_ORIGINS).toEqual(['https://little-forest.example.com']);
    expect(env.TRUST_PROXY).toBe(1);
  });

  it('운영에서 가짜 로그인(LOCAL_SUPABASE)은 거부', () => {
    expect(() => loadEnv({ ...prod, LOCAL_SUPABASE: 'true' })).toThrow(/LOCAL_SUPABASE/);
  });

  it('비밀 키가 없으면 거부', () => {
    expect(() => loadEnv({ ...prod, SUPABASE_SECRET_KEY: '' })).toThrow(/SUPABASE_SECRET_KEY/);
  });

  it('운영에서 http:// 또는 localhost 주소는 거부, 끝의 / 도 거부', () => {
    expect(() => loadEnv({ ...prod, CLIENT_ORIGINS: 'http://little-forest.example.com' })).toThrow(/https/);
    expect(() => loadEnv({ ...prod, PUBLIC_CLIENT_URL: 'https://localhost:5173' })).toThrow(/https/);
    expect(() => loadEnv({ ...prod, CLIENT_ORIGINS: 'https://little-forest.example.com/' })).toThrow(/\//);
  });

  it('개발에서는 localhost 허용', () => {
    expect(loadEnv({ NODE_ENV: 'development', LOCAL_SUPABASE: 'true' }).CLIENT_ORIGINS).toEqual(['http://localhost:5173']);
  });
});
