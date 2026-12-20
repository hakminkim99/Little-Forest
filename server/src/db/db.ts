/**
 * 게임 서버 → 데이터베이스 연결.
 * 서버는 테이블을 직접 읽고 쓰지 않고, supabase/migrations 의 lf_* 함수만 부른다.
 * 그래서 "실제 Supabase" 와 "로컬 PGlite"(개발·테스트) 가 같은 SQL 을 실행한다.
 */
import { createClient } from '@supabase/supabase-js';

export interface Db {
  /** lf_* 함수 호출. 인자 이름은 SQL 의 p_* 그대로 */
  rpc<T>(fn: string, args: Record<string, unknown>): Promise<T>;
}

export const RPC_NAME = /^lf_[a-z0-9_]+$/;

/** 실제 Supabase: 비밀 키(service_role 권한)로 PostgREST RPC 호출. 이 키는 서버 밖으로 나가지 않는다 */
export function createSupabaseDb(url: string, secretKey: string): Db {
  const supabase = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return {
    async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
      if (!RPC_NAME.test(fn)) throw new Error(`허용되지 않은 함수 이름: ${fn}`);
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw new Error(`DB 함수 ${fn} 실패: ${error.message}`);
      return data as T;
    },
  };
}
