import { useEffect, useState } from 'react';
import { HIDE_NAME, isHideSeekSpace } from '@little-forest/shared';
import { useNetworkStore } from '../net/networkStore';
import { getVillageConnection } from '../net/villageConnection';
import { useHideSeekStore } from '../hideseek/hideSeekStore';
import { hideBanner, isRoundActive, lobbyView, remainingSeconds, resultView, showBlindOverlay, showHiddenSelf } from '../hideseek/hideSeekModel';
import { runSpaceTransition } from '../game/space/spaceTransition';
import { playSfx } from '../sound/soundscape';

/**
 * 업데이트 20-C: 숨바꼭질 화면 (숨바꼭질 숲 안에서만). 서버가 나에게만 보낸 상태로 그린다.
 * - HideSeekBanner: 위쪽 단계·남은 시간 안내 (HUD 위 가운데 줄에 들어간다)
 * - HideSeekLobby: 대기 정자 패널 (시작 / 술래 할래요 / 혼자 놀기 / 나가기)
 * - HideSeekOverlay: 술래가 세는 동안 화면 가리기 · 숨어 있을 때의 가장자리 · 결과 창
 * 숨은 사람이 어디 있는지는 화면에 오는 값에 없다 — 여기서도 알 수 없다.
 */

function useInHideSeek(): boolean {
  return useNetworkStore((s) => isHideSeekSpace(s.selfSpace));
}

/** 남은 초를 0.25초마다 다시 계산 (판 중에만 돈다) */
function useSeconds(): number | null {
  const state = useHideSeekStore((s) => s.state);
  const receivedAt = useHideSeekStore((s) => s.receivedAt);
  const [, tick] = useState(0);
  const running = !!state && state.remainingMs !== null && state.phase !== 'lobby';
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [running]);
  return remainingSeconds(state, receivedAt, performance.now());
}

export function HideSeekBanner() {
  const inForest = useInHideSeek();
  const state = useHideSeekStore((s) => s.state);
  const seconds = useSeconds();
  // 세는 동안 마지막 몇 초는 똑딱 소리
  useEffect(() => {
    if (state?.phase === 'counting' && seconds !== null && seconds > 0 && seconds <= 5) playSfx('hideTick');
  }, [state?.phase, seconds]);
  if (!inForest || !state) return null;
  const banner = hideBanner(state, seconds);
  if (!banner) return null;
  return (
    <div className="hud-card hide-banner" role="status" aria-live="polite">
      <span className="hide-banner-emoji" aria-hidden>
        {banner.emoji}
      </span>
      <div className="hide-banner-text">
        <strong>{banner.title}</strong>
        {banner.hint && <span>{banner.hint}</span>}
      </div>
    </div>
  );
}

export function HideSeekLobby() {
  const inForest = useInHideSeek();
  const state = useHideSeekStore((s) => s.state);
  const view = lobbyView(state);
  if (!inForest || !view) return null;
  const conn = () => getVillageConnection();
  return (
    <div className="hud-card hide-lobby" role="group" aria-label={`${HIDE_NAME} 대기 정자`}>
      <div className="hide-lobby-title">🙈 {HIDE_NAME} · 정자</div>
      <ul className="hide-lobby-people" aria-label="함께 있는 친구">
        {view.people.map((p) => (
          <li key={p.sessionId}>
            {p.name}
            {p.volunteer && <span title="술래를 하고 싶어요"> 🙋</span>}
          </li>
        ))}
      </ul>
      <div className="hide-lobby-actions">
        {view.canStart && (
          <button type="button" className="dialogue-next" onClick={() => conn()?.hideStart(false)}>
            {view.startLabel}
          </button>
        )}
        {view.canSolo && (
          <button type="button" className="dialogue-next" onClick={() => conn()?.hideStart(true)}>
            {view.soloLabel}
          </button>
        )}
        <button type="button" className="small-button" onClick={() => conn()?.hideVolunteer()}>
          {view.volunteerLabel}
        </button>
        <button type="button" className="small-button" onClick={() => void runSpaceTransition(() => conn()?.hideLeave() ?? false)}>
          🚪 나가기
        </button>
      </div>
      <p className="hide-lobby-hint">{view.canStart ? '친구가 모였어요! 술래는 손든 친구 중에서, 없으면 랜덤으로 정해요.' : view.canSolo ? '혼자라면 두리와 놀 수 있어요. 친구가 오면 같이 해요!' : '친구를 기다리고 있어요…'} 출구(🚪)는 숲 아래쪽이에요.</p>
    </div>
  );
}

export function HideSeekOverlay() {
  const inForest = useInHideSeek();
  const state = useHideSeekStore((s) => s.state);
  const result = useHideSeekStore((s) => s.result);
  const dismiss = useHideSeekStore((s) => s.dismissResult);
  const seconds = useSeconds();
  // 결과가 오면 팡파르 (소리 끄기를 따른다)
  useEffect(() => {
    if (result) playSfx(result.acorns > 0 ? 'hideFanfare' : 'hideDing');
  }, [result]);
  if (!inForest || !state) return null;
  const blind = showBlindOverlay(state);
  const hidden = showHiddenSelf(state);
  const view = result && state.phase !== 'counting' && state.phase !== 'seeking' ? resultView(result, state.role) : null;
  return (
    <>
      {blind && (
        <div className="hide-blind" role="status" aria-live="polite">
          <div className="hide-blind-count">{seconds !== null && seconds > 0 ? ['하나…', '둘…', '셋…'][seconds % 3] : '찾으러 가요!'}</div>
          <div className="hide-blind-sub">눈을 감고 세는 중이에요 🙈</div>
        </div>
      )}
      {hidden && <div className="hide-vignette" aria-hidden />}
      {isRoundActive(state) && state.role === 'spectator' && <div className="hide-spectator" aria-hidden />}
      {view && result && (
        <div className="hide-result-wrap">
          <div className="hud-card hide-result" role="dialog" aria-label="숨바꼭질 결과">
            <div className="hide-result-title">{view.title}</div>
            {view.lines.map((l) => (
              <p key={l}>{l}</p>
            ))}
            <button type="button" className="dialogue-next" onClick={dismiss}>
              좋아요!
            </button>
          </div>
        </div>
      )}
    </>
  );
}
