import { useState, type FormEvent } from 'react';
import { useAuthStore } from '../auth/authStore';
import { authErrorMessage, supabase } from '../auth/supabaseClient';
import { ForestPanel, Notice } from './ForestPanel';

/** 비밀번호 재설정 메일의 링크로 들어왔을 때: 새 비밀번호 정하기 */
export function NewPasswordScreen() {
  const finish = useAuthStore((s) => s.finishRecovery);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError('비밀번호는 8자 이상으로 해 주세요.');
    if (password !== confirm) return setError('두 비밀번호가 달라요.');
    setBusy(true);
    const { error: err } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (err) setError(authErrorMessage(err));
    else setDone(true);
  };

  if (done) {
    return (
      <ForestPanel title="비밀번호를 바꿨어요 🌱">
        <Notice tone="ok">새 비밀번호로 로그인되어 있어요.</Notice>
        <button type="button" className="start-button" onClick={finish}>
          숲으로 가기
        </button>
      </ForestPanel>
    );
  }

  return (
    <ForestPanel title="새 비밀번호 정하기">
      <form className="gate-form" onSubmit={submit}>
        <label>
          새 비밀번호
          <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="8자 이상" required />
        </label>
        <label>
          한 번 더
          <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </label>
        {error && <Notice tone="error">{error}</Notice>}
        <button type="submit" className="start-button" disabled={busy}>
          {busy ? '바꾸는 중…' : '비밀번호 바꾸기'}
        </button>
      </form>
      <div className="gate-links">
        <button type="button" onClick={() => void supabase.auth.signOut()}>
          취소하고 로그아웃
        </button>
      </div>
    </ForestPanel>
  );
}
