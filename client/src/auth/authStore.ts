import { create } from 'zustand';
import type { Session } from '@supabase/supabase-js';
import { OPENED_FROM_RECOVERY_LINK, supabase } from './supabaseClient';

interface AuthState {
  /** 저장된 로그인 확인이 끝났는지 */
  ready: boolean;
  session: Session | null;
  /** 비밀번호 재설정 링크로 들어와 새 비밀번호를 정해야 함 */
  recovering: boolean;
  finishRecovery: () => void;
}

export const useAuthStore = create<AuthState>()((set) => ({
  ready: false,
  session: null,
  recovering: OPENED_FROM_RECOVERY_LINK,
  finishRecovery: () => set({ recovering: false }),
}));

/**
 * 이 탭에 실제로 저장된 로그인만 믿는다.
 *
 * supabase-js 는 다른 탭의 로그인 이벤트를 BroadcastChannel 로 받아 그 탭의 session 을
 * 그대로 onAuthStateChange 에 넘겨 준다 (이 탭 저장소에는 쓰지 않음).
 * "로그인 상태 유지"를 끄면 탭마다 다른 계정일 수 있으므로, 이벤트의 session 대신
 * 이 탭 저장소를 다시 읽어 화면 상태를 정한다. (화면만 다른 계정으로 바뀌고
 * API 는 토큰 없이 나가던 문제 수정)
 */
async function syncFromStorage() {
  const { data } = await supabase.auth.getSession();
  const next = data.session;
  const prev = useAuthStore.getState().session;
  if (prev?.access_token === next?.access_token && useAuthStore.getState().ready) return;
  if (!next) useAuthStore.setState({ recovering: false });
  useAuthStore.setState({ session: next, ready: true });
}

supabase.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') useAuthStore.setState({ recovering: true });
  // 콜백 안에서 supabase 함수를 바로 await 하면 잠금이 걸릴 수 있어 다음 틱으로 미룬다
  setTimeout(() => void syncFromStorage(), 0);
});
void syncFromStorage();

export function useSession() {
  return useAuthStore((s) => s.session);
}
