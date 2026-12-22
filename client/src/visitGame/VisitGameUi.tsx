import { useHudPopup } from '../ui/hudPopup';
import { useEffect, useState, type ReactNode } from 'react';
import { VISIT_GAME_LABELS, VISIT_GAME_REWARD, homeSpaceId, type VisitGameKind } from '@little-forest/shared';
import { useGuestHomeStore } from '../net/guestHomeStore';
import { useHomeStore } from '../net/homeStore';
import { useNetworkStore } from '../net/networkStore';
import { getVillageConnection } from '../net/villageConnection';
import { playSfx } from '../sound/soundscape';
import {
  canOfferVisitGame,
  describeValue,
  inviteText,
  noRewardText,
  playStatusText,
  resultText,
  rpsButtons,
  secondsLeft,
} from './visitGameModel';
import { useVisitGameStore, visitGameNow } from './visitGameStore';

/**
 * 업데이트 21-C: 방문 놀이 화면 (가위바위보 · 주사위).
 * - VisitGameButton: 내 집에 손님이 한 명 있거나 친구 집에 놀러 가 있을 때만 보이는 "🎲 같이 놀기" (놀이를 고르는 작은 메뉴).
 * - VisitGameWindow: 신청 기다리기·받은 신청([좋아요/다음에])·고르기/굴리기·결과 (한 판 더 / 그만하기).
 * 새 키 없음 — 모두 버튼 (휴대폰도 같다). 보내는 것은 의도뿐이고 판정·눈·보상은 서버가 정한다.
 */

export function VisitGameButton() {
  const connected = useNetworkStore((s) => s.status === 'connected');
  const selfSpace = useNetworkStore((s) => s.selfSpace);
  const homeId = useHomeStore((s) => s.home?.homeId ?? null);
  const ownVisitors = useHomeStore((s) => s.visitors.length);
  const guestSpace = useGuestHomeStore((s) => s.space);
  const playing = useVisitGameStore((s) => s.view !== null);
  const [menu, setMenu] = useHudPopup('visit');
  const show = canOfferVisitGame({ connected, selfSpace, ownHomeSpace: homeId ? homeSpaceId(homeId) : null, ownVisitors, guestSpace });
  useEffect(() => {
    if (!show || playing) setMenu(false);
  }, [show, playing]);
  if (!show || playing) return null;
  const start = (kind: VisitGameKind) => {
    setMenu(false);
    getVillageConnection()?.visitGameInvite(kind);
  };
  return (
    <div className="visit-game-launch" data-hud-popup="visit">
      <button type="button" className="hud-card guest-button" aria-expanded={menu} aria-label="같이 놀기" onClick={() => setMenu(!menu)}>
        <span aria-hidden>🎲</span> 같이 놀기
      </button>
      {menu && (
        <div className="hud-card visit-game-menu" role="menu">
          {(['rps', 'dice'] as const).map((kind) => (
            <button key={kind} type="button" role="menuitem" className="small-button" onClick={() => start(kind)}>
              {VISIT_GAME_LABELS[kind].emoji} {VISIT_GAME_LABELS[kind].name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 결과를 잠깐 뜸 들였다가 보여 준다 (똑딱… → 공개). 같은 화면에서 다시 그리는 동안은 바뀌지 않는다 */
function useReveal(key: string, ms: number): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    setShown(false);
    const t = setTimeout(() => {
      setShown(true);
      playSfx('hideTick');
    }, ms);
    return () => clearTimeout(t);
  }, [key, ms]);
  return shown;
}

/** 초 표시용: 1초마다 다시 그린다 */
function useSecondTick(active: boolean) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setN((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [active]);
}

export function VisitGameWindow() {
  const view = useVisitGameStore((s) => s.view);
  const chosen = useVisitGameStore((s) => s.chosen);
  const online = useNetworkStore((s) => s.status === 'connected');
  useSecondTick(!!view && view.phase !== 'result');
  const resultKey = view && view.phase === 'result' ? `${view.round}:${view.kind}:${String(view.mine)}:${String(view.theirs)}` : '';
  const revealed = useReveal(resultKey, 700);
  const conn = () => getVillageConnection();
  const leave = () => {
    // 결과를 다 본 뒤에는 창만 닫는다. 진행 중이면 서버에 그만둔다고 알린다 (상대 화면도 정리됨)
    if (view && view.phase === 'result' && view.final) useVisitGameStore.getState().dismiss();
    else {
      conn()?.visitGameLeave();
      useVisitGameStore.getState().dismiss();
    }
  };
  useEffect(() => {
    if (!view) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      leave();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);
  if (!view || view.phase === 'ended') return null;
  const label = VISIT_GAME_LABELS[view.kind];
  const now = visitGameNow();

  let body: ReactNode;
  if (view.phase === 'invited') {
    body = (
      <>
        <p className="admin-hint">{inviteText(view)}</p>
        <p className="visit-game-timer">{secondsLeft(view.expiresAt, now)}초</p>
        <div className="visit-game-actions">
          {view.mine ? (
            <button type="button" className="small-button" onClick={leave}>
              신청 취소
            </button>
          ) : (
            <>
              <button type="button" className="small-button" disabled={!online} onClick={() => conn()?.visitGameAccept()}>
                좋아요
              </button>
              <button type="button" className="small-button" disabled={!online} onClick={() => { conn()?.visitGameDecline(); useVisitGameStore.getState().dismiss(); }}>
                다음에
              </button>
            </>
          )}
        </div>
      </>
    );
  } else if (view.phase === 'play') {
    body = (
      <>
        <p className="admin-hint">
          {view.round}번째 · {playStatusText(view)}
        </p>
        <p className="visit-game-timer">{secondsLeft(view.expiresAt, now)}초</p>
        {view.kind === 'rps' ? (
          <div className="visit-game-picks">
            {rpsButtons(view.myDone, chosen).map((b) => (
              <button
                key={b.pick}
                type="button"
                className={`visit-game-pick${b.chosen ? ' chosen' : ''}`}
                disabled={!online || b.locked}
                aria-label={b.name}
                onClick={() => {
                  if (useVisitGameStore.getState().chosen) return;
                  useVisitGameStore.getState().choose(b.pick);
                  playSfx('hideTick');
                  conn()?.visitGamePick(b.pick);
                }}
              >
                <span aria-hidden>{b.emoji}</span>
                <small>{b.name}</small>
              </button>
            ))}
          </div>
        ) : (
          <div className="visit-game-actions">
            <button type="button" className={`visit-game-pick${view.myDone ? ' chosen' : ''}`} disabled={!online || view.myDone} onClick={() => { playSfx('hideTick'); conn()?.visitGameRoll(); }}>
              <span aria-hidden className={view.myDone ? 'visit-dice-spin' : ''}>🎲</span>
              <small>{view.myDone ? '기다려요…' : '굴리기'}</small>
            </button>
          </div>
        )}
        <div className="visit-game-actions">
          <button type="button" className="small-button" onClick={leave}>
            그만하기
          </button>
        </div>
      </>
    );
  } else {
    const rewardNote = view.final ? noRewardText(view.noReward) : null;
    body = (
      <>
        <div className={`visit-game-reveal${revealed ? ' shown' : ''}`} aria-live="polite">
          <div className="visit-game-side">
            <small>나</small>
            <span className={!revealed && view.kind === 'dice' ? 'visit-dice-spin' : ''}>{revealed ? describeValue(view.kind, view.mine) : '❔'}</span>
          </div>
          <div className="visit-game-vs" aria-hidden>
            VS
          </div>
          <div className="visit-game-side">
            <small>{view.partnerName}</small>
            <span className={!revealed && view.kind === 'dice' ? 'visit-dice-spin' : ''}>{revealed ? describeValue(view.kind, view.theirs) : '❔'}</span>
          </div>
        </div>
        {revealed && <p className="visit-game-result">{resultText(view)}</p>}
        {revealed && view.final && (
          <p className="admin-hint">{rewardNote ?? `끝까지 놀았어요! 둘 다 🌰 ${VISIT_GAME_REWARD}개를 받아요.`}</p>
        )}
        {revealed && view.final && (
          <div className="visit-game-actions">
            <button type="button" className="small-button" disabled={!online} onClick={() => conn()?.visitGameInvite(view.kind)}>
              한 판 더
            </button>
            <button type="button" className="small-button" onClick={leave}>
              그만하기
            </button>
          </div>
        )}
        {revealed && !view.final && <p className="admin-hint">잠시 뒤에 다시 시작해요…</p>}
      </>
    );
  }

  return (
    <div className="menu-backdrop visit-game-backdrop">
      <div className="hud-card admin-panel visit-game-panel" role="dialog" aria-modal="true" aria-label={label.name}>
        <header className="admin-head">
          <h2>
            {label.emoji} {label.name}
          </h2>
          <button type="button" className="message-close" onClick={leave} aria-label="닫기">
            ✕
          </button>
        </header>
        {body}
      </div>
    </div>
  );
}
