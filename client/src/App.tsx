import { useAuthStore } from './auth/authStore';
import { ForestPanel } from './screens/ForestPanel';
import { AuthScreen } from './screens/AuthScreen';
import { NewPasswordScreen } from './screens/NewPasswordScreen';
import { SignedInApp } from './screens/SignedInApp';

/**
 * 화면 전환:
 *   로그인 확인 → (비밀번호 재설정) → 로그인/회원가입 → 초대 사용·마을 확인 → 캐릭터 → 게임
 * 화면은 안내만 한다. "들어올 수 있는가"는 게임 서버가 매번 다시 확인한다.
 */
export function App() {
  const ready = useAuthStore((s) => s.ready);
  const session = useAuthStore((s) => s.session);
  const recovering = useAuthStore((s) => s.recovering);

  if (!ready) {
    return (
      <ForestPanel title="숲으로 가는 중…">
        <div className="gate-spinner" aria-hidden />
      </ForestPanel>
    );
  }
  if (recovering && session) return <NewPasswordScreen />;
  if (!session) return <AuthScreen />;
  // 계정이 바뀌면 화면 상태를 처음부터
  return <SignedInApp key={session.user.id} />;
}
