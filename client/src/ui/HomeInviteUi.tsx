import { useEffect, useState } from 'react';
import { HOME_INVITE_POLICY, SPECIES_INFO } from '@little-forest/shared';
import { useGuestHomeStore } from '../net/guestHomeStore';
import { useHomeStore } from '../net/homeStore';
import {
  activeSentCount,
  canAnswer,
  homeInviteEnv,
  isInvitePending,
  secondsLeft,
  stackPosition,
  useHomeInviteStore,
  type ReceivedInvite,
  type SentInvite,
} from '../net/homeInviteStore';
import { attachHomeInviteSync, canManageGuests, guestBannerOwner, invitablePlayers } from '../net/homeInviteSync';
import { useNetworkStore } from '../net/networkStore';
import { getVillageConnection } from '../net/villageConnection';
import { useHomeEditStore } from '../game/homeEdit/homeEditStore';
import { useSocialStore } from '../social/socialStore';
import { useUiStore } from '../store/uiStore';

/**
 * 개인 집 초대·방문 화면 (개인 집 4-8단계).
 *  - HomeInviteController: 서버 보내기 연결, 연결·공간 변화에 맞춘 정리, 시간 지난 것 정리 (화면 없음)
 *  - HomeGuestButton: 내 집 안(편집 중 아님)에서만 보이는 "손님 초대" 버튼 (손님 수 배지)
 *  - HomeGuestPanel: 마을 사람 초대 · 보낸 초대 · 놀러 온 손님 (내보내기)
 *  - InvitePopup: 받은 초대 (수락·거절)
 *  - GuestVisitBanner: 남의 집에 놀러 갔을 때 "○○ 님의 집" 안내
 * 버튼을 숨기는 것은 화면 정리일 뿐 — 권한·정원·만료는 서버가 다시 확인한다.
 */

export function HomeInviteController() {
  useEffect(() => {
    homeInviteEnv.sender = {
      invite: (id) => getVillageConnection()?.inviteToHome(id) ?? false,
      accept: (id) => getVillageConnection()?.acceptHomeInvite(id) ?? Promise.resolve(false),
      decline: (id) => getVillageConnection()?.declineHomeInvite(id) ?? false,
      cancel: (id) => getVillageConnection()?.cancelHomeInvite(id) ?? false,
      kick: (id) => getVillageConnection()?.kickHomeVisitor(id) ?? false,
    };
    homeInviteEnv.toast = (text, tone) => useSocialStore.getState().toast(text, tone);
    const off = attachHomeInviteSync();
    const timer = setInterval(() => useHomeInviteStore.getState().tick(), 500);
    return () => {
      off();
      clearInterval(timer);
      homeInviteEnv.sender = null;
      homeInviteEnv.toast = () => undefined;
    };
  }, []);
  // 위쪽 HUD(제목·마을 사람 목록·버튼 줄)의 아래 끝을 CSS 변수로 알려 준다 → 좁은 세로 화면에서
  // 받은 초대·알림을 그 아래에 둔다 (사람 수에 따라 목록 높이가 바뀌어 고정 값으로는 가린다)
  useEffect(() => {
    const top = document.querySelector<HTMLElement>('.hud-top');
    const hud = top?.closest<HTMLElement>('.hud');
    if (!top || !hud || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      hud.style.setProperty('--hud-top-bottom', `${Math.round(top.getBoundingClientRect().bottom)}px`);
      const pos = stackPosition(top.querySelector('.hud-top-left')?.getBoundingClientRect() ?? null, top.querySelector('.hud-top-right')?.getBoundingClientRect() ?? null);
      hud.style.setProperty('--hud-stack-top', `${pos.top}px`);
      hud.style.setProperty('--hud-stack-pad-left', `${pos.padLeft}px`);
    };
    // 줄이 바뀌어 위치만 옮겨지는 경우(.hud-top 크기는 그대로)도 잡도록 두 줄과 창 크기 변화도 본다
    const ro = new ResizeObserver(update);
    ro.observe(top);
    for (const el of top.querySelectorAll('.hud-top-left, .hud-top-right')) ro.observe(el);
    window.addEventListener('resize', update);
    update();
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);
  // 가구 편집을 시작하면 관리 창을 닫는다 (편집 조작판과 겹치지 않게)
  const editing = useHomeEditStore((s) => s.target !== null);
  useEffect(() => {
    if (editing) useUiStore.getState().setGuestPanelOpen(false);
  }, [editing]);
  return null;
}

/** 손님 관리 화면을 보여 줄 수 있는지: 내 집 안 + 연결됨 + 편집 중 아님 */
function useCanManageGuests(): boolean {
  const selfSpace = useNetworkStore((s) => s.selfSpace);
  const connected = useNetworkStore((s) => s.status === 'connected');
  const homeId = useHomeStore((s) => s.home?.homeId ?? null);
  const homeReady = useHomeStore((s) => s.status === 'ready');
  const editing = useHomeEditStore((s) => s.target !== null);
  return canManageGuests({ selfSpace, homeId, homeReady, connected, editing });
}

export function HomeGuestButton() {
  const show = useCanManageGuests();
  const visitors = useHomeStore((s) => s.visitors.length);
  const open = useUiStore((s) => s.guestPanelOpen);
  const setOpen = useUiStore((s) => s.setGuestPanelOpen);
  if (!show) return null;
  return (
    <button
      type="button"
      className="hud-card guest-button"
      aria-label={`손님 초대${visitors > 0 ? ` (놀러 온 손님 ${visitors}명)` : ''}`}
      aria-expanded={open}
      onClick={() => setOpen(!open)}
    >
      <span aria-hidden>💌</span> 손님 초대
      {visitors > 0 && <span className="guest-badge">{visitors}</span>}
    </button>
  );
}

const SENT_LABEL: Record<SentInvite['status'], string> = {
  pending: '수락 대기 중',
  cancelling: '취소하는 중…',
  entered: '방문 입장 완료',
  declined: '상대가 거절했어요',
  withdrawn: '상대가 수락을 취소했어요',
  cancelled: '초대를 취소했어요',
  expired: '초대가 만료됐어요',
};

export function HomeGuestPanel() {
  const open = useUiStore((s) => s.guestPanelOpen);
  const show = useCanManageGuests();
  if (!open || !show) return null;
  return <GuestPanelBody />;
}

function GuestPanelBody() {
  const setOpen = useUiStore((s) => s.setGuestPanelOpen);
  const players = useNetworkStore((s) => s.players);
  const visitors = useHomeStore((s) => s.visitors);
  const sent = useHomeInviteStore((s) => s.sent);
  const sending = useHomeInviteStore((s) => s.sending);
  const confirmKick = useHomeInviteStore((s) => s.confirmKick);
  const kicking = useHomeInviteStore((s) => s.kicking);
  const notice = useHomeInviteStore((s) => s.notice);
  const store = useHomeInviteStore.getState();
  const close = () => setOpen(false);

  const candidates = invitablePlayers(players);
  // 정원 = 방문 중 손님 + 활성 초대. 활성 초대 수는 이 화면이 서버 결과로 받은 것만 안다 → 버튼을 끄는 참고용, 최종은 서버
  const full = visitors.length + activeSentCount(sent) >= HOME_INVITE_POLICY.maxGuests;

  return (
    <div className="menu-backdrop" onClick={close}>
      <div className="hud-card admin-panel guest-panel" role="dialog" aria-modal="true" aria-label="손님 초대" onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <h2>💌 손님 초대</h2>
          <button type="button" className="message-close" onClick={close} aria-label="닫기">
            ✕
          </button>
        </header>
        {notice && (
          <div className="gate-notice error" role="alert">
            {notice}
          </div>
        )}
        <div className="guest-panel-body">
          <section aria-label="놀러 온 손님">
            <h3 className="guest-section-title">
              놀러 온 손님 <b>{visitors.length}</b>
              <small>/{HOME_INVITE_POLICY.maxGuests}명</small>
            </h3>
            {visitors.length === 0 ? (
              <p className="admin-empty">아직 놀러 온 손님이 없어요.</p>
            ) : (
              <ul className="guest-list">
                {visitors.map((v) => (
                  <li key={v.visitorId} className="bag-row guest-row">
                    <span className="guest-name">{v.name}</span>
                    <span className="guest-state">방문 중</span>
                    {kicking?.visitorId === v.visitorId ? (
                      <span className="guest-state">내보내는 중…</span>
                    ) : (
                      <button type="button" className="small-button guest-action" disabled={kicking !== null} onClick={() => store.askKick(v)}>
                        내보내기
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {confirmKick && (
              <div className="guest-confirm" role="alertdialog" aria-label="손님 내보내기 확인">
                <p>{confirmKick.name} 님을 집에서 내보낼까요?</p>
                <div className="guest-confirm-actions">
                  <button type="button" className="start-button guest-danger" onClick={() => store.confirmKickNow()}>
                    내보내기
                  </button>
                  <button type="button" className="small-button" onClick={() => store.cancelKick()}>
                    취소
                  </button>
                </div>
              </div>
            )}
          </section>

          {sent.length > 0 && (
            <section aria-label="보낸 초대">
              <h3 className="guest-section-title">보낸 초대</h3>
              <ul className="guest-list">
                {sent.map((s) => (
                  <li key={s.inviteId} className={`bag-row guest-row sent-${s.status}`}>
                    <span className="guest-name">{s.targetName}</span>
                    <span className="guest-state">{SENT_LABEL[s.status]}</span>
                    {s.status === 'pending' && (
                      <button type="button" className="small-button guest-action" onClick={() => store.cancel(s.inviteId)}>
                        초대 취소
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-label="초대할 수 있는 마을 사람">
            <h3 className="guest-section-title">지금 마을에 있는 사람</h3>
            {full && <p className="guest-hint">집 방문자가 가득 찼어요. (초대 포함 {HOME_INVITE_POLICY.maxGuests}명까지)</p>}
            {candidates.length === 0 ? (
              <p className="admin-empty">지금 마을에서 초대할 수 있는 사람이 없어요.</p>
            ) : (
              <ul className="guest-list">
                {candidates.map((p) => {
                  const pending = isInvitePending({ sent, sending }, p.sessionId);
                  const isSending = sending?.targetSessionId === p.sessionId;
                  return (
                    <li key={p.sessionId} className="bag-row guest-row">
                      <span className="guest-avatar" aria-hidden>
                        {SPECIES_INFO[p.species]?.emoji ?? '🙂'}
                      </span>
                      <span className="guest-name">{p.name}</span>
                      <button
                        type="button"
                        className="small-button guest-action"
                        disabled={pending || sending !== null || full}
                        onClick={() => store.invite(p.sessionId, p.name)}
                        aria-label={`${p.name} 초대하기`}
                      >
                        {isSending ? '보내는 중…' : pending ? '초대함' : '초대'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

/** 남은 시간 (이 기기 시계 기준, 참고용) */
function useSecondsLeft(invite: ReceivedInvite | null): number {
  // 상태는 다시 그리기 신호로만 쓰고, 시각은 그릴 때마다 새로 읽는다
  // (처음 그린 때의 시각을 들고 있으면 새 초대가 와도 첫 화면에 지난 시간이 더해져 "62초"처럼 보였다)
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!invite) return;
    const t = setInterval(() => setTick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [invite]);
  return invite ? secondsLeft(invite, homeInviteEnv.now()) : 0;
}

const RECEIVED_STATE: Partial<Record<ReceivedInvite['status'], string>> = {
  accepting: '수락하는 중…',
  entering: '집에 들어가는 중…',
  declining: '거절하는 중…',
  expired: '초대가 만료됐어요.',
  cancelled: '초대가 취소됐어요.',
  declined: '초대를 거절했어요.',
  handled: '이미 처리된 초대예요.',
};

export function InvitePopup() {
  const invite = useHomeInviteStore((s) => s.received);
  const online = useNetworkStore((s) => s.status === 'connected');
  const seconds = useSecondsLeft(invite);
  if (!invite) return null;
  const store = useHomeInviteStore.getState();
  const answerable = online && canAnswer(invite);
  const ended = invite.status === 'expired' || invite.status === 'cancelled' || invite.status === 'declined' || invite.status === 'handled';
  const state = RECEIVED_STATE[invite.status];

  return (
    <div className="invite-popup-wrap">
      <div className="hud-card invite-popup" role="alertdialog" aria-label="집 초대" aria-live="polite">
        <div className="invite-popup-head">
          <span aria-hidden>💌</span>
          <strong>초대를 받았어요</strong>
          {invite.status === 'pending' && <span className="invite-timer">{seconds}초</span>}
          {ended && (
            <button type="button" className="message-close" onClick={() => store.dismissReceived()} aria-label="닫기">
              ✕
            </button>
          )}
        </div>
        <p className="invite-popup-text">
          <b>{invite.fromName}</b> 님의 집에 놀러 가시겠어요?
        </p>
        {state && <div className="invite-popup-state">{state}</div>}
        {invite.error && invite.error !== state && (
          <div className="invite-popup-error" role="alert">
            {invite.error}
          </div>
        )}
        {!ended && (
          <div className="invite-popup-actions">
            <button type="button" className="start-button" disabled={!answerable} onClick={() => void store.accept()}>
              {invite.status === 'accepting' || invite.status === 'entering' ? '들어가는 중…' : '수락'}
            </button>
            <button type="button" className="small-button invite-decline" disabled={!answerable} onClick={() => store.decline()}>
              {invite.status === 'declining' ? '거절하는 중…' : '거절'}
            </button>
          </div>
        )}
        {!online && !ended && <div className="invite-popup-error">연결이 끊어졌어요. 다시 연결해 주세요.</div>}
      </div>
    </div>
  );
}

/** 남의 집에 손님으로 있을 때 위쪽 안내 (주인 전용 화면은 보이지 않는다) */
export function GuestVisitBanner() {
  const guestSpace = useGuestHomeStore((s) => s.space);
  const ownerName = useGuestHomeStore((s) => s.ownerName);
  const selfSpace = useNetworkStore((s) => s.selfSpace);
  const owner = guestBannerOwner({ guestSpace, ownerName, selfSpace });
  if (owner === null) return null;
  return (
    <div className="hud-card guest-visit-banner" role="status">
      <span aria-hidden>🏠</span>
      <span>
        <b>{owner}</b> 님의 집에 놀러 왔어요
      </span>
      <small>현관으로 나가면 마을로 돌아가요</small>
    </div>
  );
}
