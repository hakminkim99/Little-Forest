import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, gameApi, type InvitePeek } from '../api/gameApi';
import { getPendingInvite } from '../auth/pendingInvite';
import { IS_LOCAL_AUTH, authErrorMessage, getRememberLogin, setRememberLogin, supabase } from '../auth/supabaseClient';
import { ForestPanel, Notice } from './ForestPanel';
import { WakingNote } from './WakingForest';

type Mode = 'login' | 'signup' | 'forgot';

const STATUS_TEXT: Record<InvitePeek['status'], string> = {
  active: '',
  expired: '유효 기간이 지난 초대 링크예요. 마을 관리자에게 새 링크를 받아 주세요.',
  revoked: '관리자가 취소한 초대 링크예요.',
  used_up: '사용 횟수를 모두 쓴 초대 링크예요.',
};

/**
 * 로그인 · 회원가입 · 비밀번호 찾기.
 * 초대 링크로 들어왔다면 위에 어느 마을의 초대인지 보여 준다 (진짜인지는 로그인 뒤 서버가 다시 확인).
 */
export function AuthScreen() {
  const inviteToken = getPendingInvite();
  const [invite, setInvite] = useState<InvitePeek | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(inviteToken ? 'signup' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [remember, setRemember] = useState(getRememberLogin);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (!inviteToken) return;
    gameApi
      .peekInvite(inviteToken)
      .then(setInvite)
      .catch((e) => setInviteError(e instanceof ApiError ? e.message : '초대 링크를 확인하지 못했어요.'));
  }, [inviteToken]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setInfo(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      setRememberLogin(remember);
      if (mode === 'login') {
        const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (err) setError(authErrorMessage(err));
      } else if (mode === 'signup') {
        const name = displayName.trim();
        if (name.length < 1 || name.length > 20) {
          setError('닉네임은 1~20글자로 해 주세요.');
          return;
        }
        if (password.length < 8) {
          setError('비밀번호는 8자 이상으로 해 주세요.');
          return;
        }
        const { data, error: err } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { display_name: name }, emailRedirectTo: window.location.origin },
        });
        if (err) setError(authErrorMessage(err));
        else if (!data.session) {
          // Supabase 에서 이메일 확인을 켜 둔 경우: 메일의 링크를 누르면 로그인된다
          setInfo('가입 확인 메일을 보냈어요. 메일의 링크를 누르면 바로 이어서 들어갈 수 있어요.');
        }
      } else {
        const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/`,
        });
        if (err) setError(authErrorMessage(err));
        else
          setInfo(
            IS_LOCAL_AUTH
              ? '로컬 개발 모드예요: 재설정 링크가 메일 대신 게임 서버 콘솔에 찍혔어요.'
              : '가입된 이메일이라면 비밀번호 재설정 링크를 보냈어요. 메일함을 확인해 주세요.',
          );
      }
    } finally {
      setBusy(false);
    }
  };

  const title = mode === 'login' ? '숲으로 돌아오기' : mode === 'signup' ? '처음 오셨나요?' : '비밀번호 찾기';

  return (
    <ForestPanel
      title={title}
      subtitle={mode === 'forgot' ? '가입한 이메일로 재설정 링크를 보내 드려요.' : '초대받은 친구들만 들어올 수 있는 작은 숲이에요.'}
    >
      {inviteToken && (
        <div className="invite-banner">
          {invite ? (
            invite.status === 'active' ? (
              <>
                💌 <b>{invite.villageName}</b> 에서 초대장이 왔어요!
                <small>로그인하거나 가입하면 바로 마을로 들어가요.</small>
              </>
            ) : (
              <Notice tone="error">{STATUS_TEXT[invite.status]}</Notice>
            )
          ) : inviteError ? (
            <Notice tone="error">{inviteError}</Notice>
          ) : (
            <span>💌 초대장을 확인하는 중…</span>
          )}
        </div>
      )}

      {mode !== 'forgot' && (
        <div className="gate-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'login'} onClick={() => switchMode('login')}>
            로그인
          </button>
          <button type="button" role="tab" aria-selected={mode === 'signup'} onClick={() => switchMode('signup')}>
            회원가입
          </button>
        </div>
      )}

      <form className="gate-form" onSubmit={submit}>
        {mode === 'signup' && (
          <label>
            닉네임
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={20} placeholder="예: 모모" required />
          </label>
        )}
        <label>
          이메일
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        {mode !== 'forgot' && (
          <label>
            비밀번호
            <input
              type="password"
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={mode === 'signup' ? 8 : undefined}
              placeholder={mode === 'signup' ? '8자 이상' : undefined}
              required
            />
          </label>
        )}
        {mode !== 'forgot' && (
          <label className="gate-check">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            로그인 상태 유지
          </label>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {info && <Notice tone="ok">{info}</Notice>}
        <button type="submit" className="start-button" disabled={busy}>
          {busy ? '잠시만요…' : mode === 'login' ? '로그인' : mode === 'signup' ? '가입하고 들어가기' : '재설정 링크 받기'}
        </button>
      </form>
      <WakingNote />

      <div className="gate-links">
        {mode === 'forgot' ? (
          <button type="button" onClick={() => switchMode('login')}>
            ← 로그인으로
          </button>
        ) : (
          <button type="button" onClick={() => switchMode('forgot')}>
            비밀번호를 잊었어요
          </button>
        )}
      </div>
      {IS_LOCAL_AUTH && <p className="temp-note">※ 로컬 개발 모드: Supabase 대신 게임 서버의 로그인 흉내를 쓰고 있어요.</p>}
    </ForestPanel>
  );
}
