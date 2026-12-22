import { useEffect, useState } from 'react';
import { isHideSeekSpace } from '@little-forest/shared';
import { useEventStore, serverNow } from '../game/event/eventStore';
import { eventView, type StageView } from '../game/event/eventModel';
import { useNetworkStore } from '../net/networkStore';
import { getVillageConnection } from '../net/villageConnection';
import { useCompactHud } from './compactHud';
import { EVENT_BANNER_OPEN_MS } from './compactModel';

/**
 * 업데이트 21-B: 마을 이벤트 화면.
 * - VillageEventBanner: 이벤트가 열려 있는 동안 위쪽 가운데 줄에 뜨는 안내 띠 (누르면 단계 창). 이벤트가 없으면 아무것도 안 그린다.
 * - VillageEventPanel: 단계·보상·남은 시간 + 🎁 받기 버튼. 새 키 없음 — 모두 버튼 (휴대폰도 같다).
 * 점수·단계·보상은 서버가 보낸 값 그대로이고, 보내는 것은 "몇 단계 받을래요" 뿐이다 (받을 수 있는지는 서버·DB 가 한 번 더 확인).
 */

/** 남은 시간·끝 시각 확인용: 30초마다 다시 계산 (이벤트가 열려 있을 때만 돈다) */
function useTick(active: boolean) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setN((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [active]);
}

function useEventView() {
  const event = useEventStore((s) => s.event);
  useTick(!!event);
  return eventView(event, serverNow());
}

export function VillageEventBanner() {
  const view = useEventView();
  // 업데이트 26-0: 휴대폰에서는 처음 4초만 펼치고 그 뒤에는 아이콘 하나로
  const compact = useCompactHud();
  const eventId = view?.event.id ?? null;
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    setFolded(false);
    if (!eventId) return;
    const id = setTimeout(() => setFolded(true), EVENT_BANNER_OPEN_MS);
    return () => clearTimeout(id);
  }, [eventId]);
  const inHide = useNetworkStore((s) => isHideSeekSpace(s.selfSpace));
  if (!view || inHide) return null;
  const open = () => useEventStore.getState().setPanelOpen(true);
  if (compact && folded) {
    return (
      <button
        type="button"
        className="hud-card event-chip"
        onClick={open}
        aria-label={`${view.event.name} 자세히 보기${view.claimableStage ? ' — 받을 선물이 있어요' : ''}`}
      >
        <span aria-hidden>{view.event.emoji}</span>
        {view.claimableStage && (
          <span className="quest-button-dot" aria-hidden>
            ●
          </span>
        )}
      </button>
    );
  }
  return (
    <button type="button" className={`hud-card event-banner${view.claimableStage ? ' ready' : ''}`} onClick={open} aria-label={`${view.event.name} 자세히 보기`}>
      <span className="event-banner-emoji" aria-hidden>
        {view.event.emoji}
      </span>
      <span className="event-banner-text">
        <strong>{view.event.name}</strong>
        <span>
          {view.progressText} · 남은 시간 {view.remainingText}
        </span>
      </span>
      {view.claimableStage && <span className="event-banner-gift">🎁 받을 수 있어요!</span>}
    </button>
  );
}

function stageLabel(s: StageView): string {
  const parts = [`🌰 ${s.acorns}`];
  if (s.decoration) parts.push(`${s.decoration.emoji} ${s.decoration.name}`);
  return parts.join(' + ');
}

export function VillageEventPanel() {
  const open = useEventStore((s) => s.panelOpen);
  const claiming = useEventStore((s) => s.claiming);
  const online = useNetworkStore((s) => s.status === 'connected');
  const view = useEventView();
  const close = () => useEventStore.getState().setPanelOpen(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        useEventStore.getState().setPanelOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);
  if (!open || !view) return null;
  const claim = (stage: number) => {
    const st = useEventStore.getState();
    if (st.claiming) return;
    st.setClaiming(true);
    if (!getVillageConnection()?.eventClaim(stage)) st.setClaiming(false);
  };
  return (
    <div className="menu-backdrop" onClick={close}>
      <div className="hud-card admin-panel event-panel" role="dialog" aria-modal="true" aria-label={view.event.name} onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <h2>
            {view.event.emoji} {view.event.name}
          </h2>
          <button type="button" className="message-close" onClick={close} aria-label="닫기">
            ✕
          </button>
        </header>
        <p className="admin-hint">{view.event.description}</p>
        <div className="event-meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(view.fraction * 100)} aria-label="다음 단계까지">
          <div className="event-meter-fill" style={{ width: `${Math.round(view.fraction * 100)}%` }} />
        </div>
        <p className="event-meter-text">
          {view.progressText} · 남은 시간 {view.remainingText}
        </p>
        {view.dailyFull && <p className="admin-hint">오늘 올릴 수 있는 점수를 모두 채웠어요. 내일 또 해 봐요! 🌙</p>}
        <ul className="admin-list event-stages">
          {view.stages.map((s) => (
            <li key={s.stage} className={`bag-row event-stage ${s.status}`}>
              <span className="bag-emoji" aria-hidden>
                {s.status === 'claimed' ? '✅' : s.status === 'locked' ? '🔒' : '🎁'}
              </span>
              <div className="bag-row-main">
                <strong>
                  {s.stage}단계 · {s.need}점
                </strong>
                <span>{stageLabel(s)}</span>
              </div>
              {s.status === 'claimable' && (
                <button type="button" className="small-button" disabled={!online || claiming} onClick={() => claim(s.stage)}>
                  받기
                </button>
              )}
              {s.status === 'queued' && <span className="admin-hint">앞 단계부터</span>}
              {s.status === 'claimed' && <span className="admin-hint">받았어요</span>}
            </li>
          ))}
        </ul>
        <p className="admin-hint">이벤트가 끝나면 점수는 사라지지만, 받은 선물은 그대로예요. 점수를 못 채워도 잃는 건 없어요.</p>
      </div>
    </div>
  );
}
