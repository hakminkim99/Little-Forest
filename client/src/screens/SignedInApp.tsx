import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import type { AvatarAppearance } from '@little-forest/shared';
import { ApiError, gameApi, type Me, type MyVillage } from '../api/gameApi';
import { clearPendingInvite, getPendingInvite } from '../auth/pendingInvite';
import { supabase } from '../auth/supabaseClient';
import { useServerWakeStore, wakeServer } from '../net/serverWake';
import { ForestPanel, Notice } from './ForestPanel';
import { WakingForest } from './WakingForest';

/**
 * 같은 초대 토큰으로 동시에 두 번 요청하지 않도록 진행 중인 요청을 공유한다.
 * (React StrictMode 의 effect 2회 실행, 빠른 재시도 등. 서버는 두 번째 요청을
 *  alreadyMember 로 안전하게 처리하지만, 안내 문구가 "이미 주민"으로 바뀌는 문제가 있었다)
 */
const redeemInFlight = new Map<string, ReturnType<typeof gameApi.redeemInvite>>();
function redeemOnce(token: string) {
  let p = redeemInFlight.get(token);
  if (!p) {
    p = gameApi.redeemInvite(token).finally(() => {
      setTimeout(() => redeemInFlight.delete(token), 0);
    });
    redeemInFlight.set(token, p);
  }
  return p;
}

// 3D 게임 코드(three.js 등)는 크기가 커서, 로그인·초대 화면을 먼저 빨리 띄우고 마을에 들어갈 때 불러온다
const GameScreen = lazy(() => import('../game/GameScreen').then((m) => ({ default: m.GameScreen })));
const CharacterCreator = lazy(() => import('../character/CharacterCreator').then((m) => ({ default: m.CharacterCreator })));

const gameFallback = (
  <ForestPanel title="숲으로 가는 중…" subtitle="숲속 마을을 준비하고 있어요">
    <div className="gate-spinner" aria-hidden />
  </ForestPanel>
);

type Phase = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; me: Me };

/**
 * 로그인한 뒤의 흐름:
 *  1) 초대 링크로 왔다면 서버에 사용 요청 (토큰·만료·횟수 검증은 서버가 한다)
 *  2) 내 정보·내 마을 목록 받기
 *  3) 마을이 없으면 → 초대 필요 안내 (최초 사용자는 마을 만들기)
 *  4) 마을 고르기 → 캐릭터 → 게임
 */
export function SignedInApp() {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [inviteMessage, setInviteMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [villageId, setVillageId] = useState<string | null>(null);
  // 캐릭터는 계정(DB)에 저장된 값이 기준 — me() 응답으로 채운다
  const [appearance, setAppearance] = useState<AvatarAppearance | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [screen, setScreen] = useState<'create' | 'game' | 'left'>('create');
  const wakeStatus = useServerWakeStore((s) => s.status);

  const load = useCallback(async () => {
    setPhase({ kind: 'loading' });
    // 무료 서버가 잠들어 있으면 먼저 깨운다 (깨어나는 동안 "숲을 깨우는 중" 화면)
    await wakeServer();
    const token = getPendingInvite();
    if (token) {
      try {
        const r = await redeemOnce(token);
        clearPendingInvite();
        setVillageId(r.villageId);
        setInviteMessage({
          tone: 'ok',
          text: r.alreadyMember ? `이미 ${r.villageName} 주민이에요.` : `🎉 ${r.villageName} 의 주민이 되었어요!`,
        });
      } catch (e) {
        if (e instanceof ApiError && e.status !== 0 && e.status !== 401 && e.status < 500) clearPendingInvite();
        setInviteMessage({ tone: 'error', text: e instanceof ApiError ? e.message : '초대 링크를 사용하지 못했어요.' });
      }
    }
    try {
      const me = await gameApi.me();
      if (me.character) {
        // 다시 접속: 저장된 캐릭터로 바로 마을에 들어간다
        setAppearance(me.character);
        setScreen('game');
      }
      setPhase({ kind: 'ready', me });
    } catch (e) {
      setPhase({ kind: 'error', message: e instanceof ApiError ? e.message : '내 정보를 불러오지 못했어요.' });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 로그인 직후 3D 코드를 미리 받아 둔다 (마을에 들어갈 때 기다리지 않도록)
  useEffect(() => {
    if (phase.kind !== 'ready') return;
    void import('../game/GameScreen');
    void import('../character/CharacterCreator');
  }, [phase.kind]);

  const logout = () => void supabase.auth.signOut();

  if (phase.kind === 'loading') {
    if (wakeStatus === 'waking') return <WakingForest />;
    return (
      <ForestPanel title="숲으로 가는 중…">
        <div className="gate-spinner" aria-hidden />
      </ForestPanel>
    );
  }
  if (phase.kind === 'error') {
    return (
      <ForestPanel title="잠깐 문제가 생겼어요">
        <Notice tone="error">{phase.message}</Notice>
        <button type="button" className="start-button" onClick={() => void load()}>
          다시 시도
        </button>
        <div className="gate-links">
          <button type="button" onClick={logout}>
            로그아웃
          </button>
        </div>
      </ForestPanel>
    );
  }

  const { me } = phase;
  const village = me.villages.find((v) => v.id === villageId) ?? (me.villages.length === 1 ? me.villages[0] : null);

  if (me.villages.length === 0) {
    return <NoVillage me={me} inviteMessage={inviteMessage} onCreated={(id) => { setVillageId(id); void load(); }} onLogout={logout} />;
  }

  if (!village) {
    return (
      <ForestPanel title="어느 마을로 갈까요?" subtitle={`${me.displayName} 님이 속한 마을`}>
        {inviteMessage && <Notice tone={inviteMessage.tone}>{inviteMessage.text}</Notice>}
        <div className="village-pick">
          {me.villages.map((v) => (
            <VillageButton key={v.id} village={v} onPick={() => setVillageId(v.id)} />
          ))}
        </div>
        <div className="gate-links">
          <button type="button" onClick={logout}>
            로그아웃
          </button>
        </div>
      </ForestPanel>
    );
  }

  // 저장된 캐릭터가 있으면 바로 마을로 (처음이면 캐릭터 만들기)
  if (screen === 'left') {
    return (
      <ForestPanel title="마을에서 나왔어요 🌙" subtitle={`${village.name} — 다음에 또 만나요!`}>
        <Notice tone="ok">가방·도감·꽃밭·마지막 위치는 모두 저장됐어요. 다시 들어가면 그 자리에서 이어져요.</Notice>
        <button type="button" className="start-button" onClick={() => setScreen(appearance ? 'game' : 'create')}>
          다시 들어가기
        </button>
        <div className="gate-links">
          {me.villages.length > 1 && (
            <button type="button" onClick={() => { setVillageId(null); setScreen('game'); }}>
              다른 마을 고르기
            </button>
          )}
          <button type="button" onClick={logout}>
            로그아웃
          </button>
        </div>
      </ForestPanel>
    );
  }

  if (screen === 'game' && appearance) {
    return (
      <Suspense fallback={gameFallback}>
        <GameScreen
          userId={me.userId}
          appearance={appearance}
          village={village}
          onEditCharacter={() => setScreen('create')}
          onLogout={logout}
          onExit={() => setScreen('left')}
        />
      </Suspense>
    );
  }
  return (
    <Suspense fallback={gameFallback}>
    <CharacterCreator
      initial={appearance}
      notice={saveError ?? inviteMessage?.text}
      onStart={async (next) => {
        // 계정에 저장한 뒤 입장 (서버는 입장할 때 DB 의 캐릭터를 읽는다)
        setSaveError(null);
        try {
          const r = await gameApi.saveCharacter(next);
          setAppearance(r.character);
          setInviteMessage(null);
          setScreen('game');
        } catch (e) {
          setSaveError(`⚠️ 캐릭터를 저장하지 못했어요: ${e instanceof ApiError ? e.message : '다시 시도해 주세요.'}`);
        }
      }}
    />
    </Suspense>
  );
}

function VillageButton({ village, onPick }: { village: MyVillage; onPick: () => void }) {
  return (
    <button type="button" className="menu-item" onClick={onPick}>
      🏡 {village.name} {village.role === 'owner' && <span className="me-badge">관리자</span>}
    </button>
  );
}

/** 아직 어느 마을에도 속하지 않음 */
function NoVillage({
  me,
  inviteMessage,
  onCreated,
  onLogout,
}: {
  me: Me;
  inviteMessage: { tone: 'ok' | 'error'; text: string } | null;
  onCreated: (villageId: string) => void;
  onLogout: () => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await gameApi.createVillage(name.trim());
      onCreated(r.villageId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '마을을 만들지 못했어요.');
    } finally {
      setBusy(false);
    }
  };

  if (me.canCreateVillage) {
    return (
      <ForestPanel title="첫 마을을 만들어요" subtitle="마을을 만든 사람이 관리자가 되어 친구를 초대할 수 있어요.">
        {inviteMessage && <Notice tone={inviteMessage.tone}>{inviteMessage.text}</Notice>}
        <form className="gate-form" onSubmit={create}>
          <label>
            마을 이름
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="예: 작은 숲" required />
          </label>
          {error && <Notice tone="error">{error}</Notice>}
          <button type="submit" className="start-button" disabled={busy || !name.trim()}>
            {busy ? '만드는 중…' : '마을 만들기 🌳'}
          </button>
        </form>
        <div className="gate-links">
          <button type="button" onClick={onLogout}>
            로그아웃
          </button>
        </div>
      </ForestPanel>
    );
  }

  return (
    <ForestPanel title="초대장이 필요해요 💌" subtitle={`${me.displayName} 님, 반가워요!`}>
      {inviteMessage && <Notice tone={inviteMessage.tone}>{inviteMessage.text}</Notice>}
      <p className="gate-text">
        LITTLE FOREST 는 마을 관리자가 초대한 사람만 들어올 수 있어요. 친구에게 받은 초대 링크를 다시 열어 주세요.
      </p>
      <div className="gate-links">
        <button type="button" onClick={onLogout}>
          로그아웃
        </button>
      </div>
    </ForestPanel>
  );
}
