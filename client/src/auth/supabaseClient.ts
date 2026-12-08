/**
 * 브라우저용 Supabase 연결 (로그인·회원가입·비밀번호 재설정).
 * 여기에는 "공개용" 키만 쓴다. 비밀 키(service_role)는 게임 서버에만 있다.
 * 데이터 읽기·쓰기 권한은 브라우저가 아니라 게임 서버와 DB 의 RLS 가 정한다.
 *
 * VITE_SUPABASE_URL 이 비어 있으면 게임 서버의 [개발 전용] 로그인 흉내(LOCAL_SUPABASE)에 붙는다.
 */
import { createClient, type SupportedStorage } from '@supabase/supabase-js';
import { GAME_SERVER_URL } from '../net/config';

const url = import.meta.env.VITE_SUPABASE_URL || GAME_SERVER_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'local-dev-publishable-key';
export const IS_LOCAL_AUTH = !import.meta.env.VITE_SUPABASE_URL;

/**
 * "로그인 상태 유지"
 * - 켬: localStorage 에 저장 → 브라우저를 닫았다 열어도 로그인 유지
 * - 끔: sessionStorage 에 저장 → 이 탭을 닫으면 로그아웃 (같은 브라우저에서 탭마다 다른 계정으로 시험할 때도 사용)
 */
const REMEMBER_KEY = 'little-forest:remember-login';

export function getRememberLogin(): boolean {
  try {
    return localStorage.getItem(REMEMBER_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setRememberLogin(remember: boolean) {
  try {
    localStorage.setItem(REMEMBER_KEY, String(remember));
  } catch {
    // 저장 불가 환경은 무시
  }
}

const storage: SupportedStorage = {
  getItem: (k) => sessionStorage.getItem(k) ?? localStorage.getItem(k),
  setItem: (k, v) => {
    if (getRememberLogin()) {
      sessionStorage.removeItem(k);
      localStorage.setItem(k, v);
    } else {
      localStorage.removeItem(k);
      sessionStorage.setItem(k, v);
    }
  },
  removeItem: (k) => {
    sessionStorage.removeItem(k);
    localStorage.removeItem(k);
  },
};

/** 비밀번호 재설정 메일의 링크로 들어왔는지 (supabase-js 가 주소를 지우기 전에 확인) */
export const OPENED_FROM_RECOVERY_LINK = /(^|[#&])type=recovery(&|$)/.test(window.location.hash);

export const supabase = createClient(url, key, {
  auth: {
    storage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'implicit',
  },
});

/** 지금 로그인 토큰 (만료가 가까우면 supabase-js 가 자동으로 갱신한 값) */
export async function getAccessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Supabase 오류 메시지 → 한국어 */
export function authErrorMessage(error: { message?: string; code?: string } | null | undefined): string {
  const code = error?.code ?? '';
  const msg = error?.message ?? '';
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return '이메일 또는 비밀번호가 맞지 않아요.';
  if (code === 'user_already_exists' || /already registered/i.test(msg)) return '이미 가입된 이메일이에요. 로그인해 주세요.';
  if (code === 'weak_password' || /password should be/i.test(msg)) return '비밀번호는 8자 이상으로 해 주세요.';
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(msg)) return '이메일 인증이 아직이에요. 메일함의 확인 링크를 눌러 주세요.';
  if (code === 'over_email_send_rate_limit' || /rate limit/i.test(msg)) return '잠시 후 다시 시도해 주세요. (요청이 너무 많아요)';
  if (code === 'signup_disabled') return '지금은 회원가입을 받지 않아요.';
  if (/fetch|network/i.test(msg)) return '로그인 서버에 연결할 수 없어요.';
  return msg ? `문제가 생겼어요: ${msg}` : '문제가 생겼어요. 다시 시도해 주세요.';
}
