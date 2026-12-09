import { homeSpaceId } from '@little-forest/shared';
import { useNetworkStore, type NetPlayer } from './networkStore';
import { useHomeStore } from './homeStore';
import { useHomeInviteStore } from './homeInviteStore';
import { useUiStore } from '../store/uiStore';

/**
 * 초대 화면 상태를 연결·공간 변화에 맞춰 정리한다 (개인 집 4-8단계).
 *  - 연결이 끊기면(다시 연결 중·혼자 걷기·다른 창) 요청 중 상태와 초대를 비운다
 *  - 내 집에서 나가면 보낸 초대·관리 창을 정리한다 (서버도 보낸 초대를 취소한다)
 * 돌려준 함수를 부르면 구독을 끊는다.
 */
export function attachHomeInviteSync(): () => void {
  // 관리 창이 닫히면(✕·Esc·바깥 누르기·자동 닫힘) 열려 있던 내보내기 확인도 닫는다 — 다시 열었을 때 예전 확인창이 남지 않게
  const offUi = useUiStore.subscribe((s, prev) => {
    if (prev.guestPanelOpen && !s.guestPanelOpen && useHomeInviteStore.getState().confirmKick) useHomeInviteStore.getState().cancelKick();
  });
  const offNet = useNetworkStore.subscribe((s, prev) => {
    if (prev.status === 'connected' && s.status !== 'connected') {
      useHomeInviteStore.getState().onDisconnect();
      useUiStore.getState().setGuestPanelOpen(false);
    }
    if (s.selfSpace !== prev.selfSpace) {
      const home = useHomeStore.getState().home;
      const mine = home ? homeSpaceId(home.homeId) : null;
      if (mine && prev.selfSpace === mine && s.selfSpace !== mine) {
        useHomeInviteStore.getState().onLeftOwnHome();
        useUiStore.getState().setGuestPanelOpen(false);
      }
    }
  });
  return () => {
    offUi();
    offNet();
  };
}

/**
 * 손님 관리 창이 열려 있을 때의 Esc (한 번에 한 겹만 닫는다):
 * 내보내기 확인이 떠 있으면 그 확인만 닫고, 아니면 관리 창을 닫는다.
 */
export function escapeGuestPanel(): 'confirm' | 'panel' {
  const inv = useHomeInviteStore.getState();
  if (inv.confirmKick) {
    inv.cancelKick();
    return 'confirm';
  }
  useUiStore.getState().setGuestPanelOpen(false);
  return 'panel';
}

/**
 * 초대할 수 있어 보이는 사람: 방 상태로 지금 보이는 사람 중 마을에 있고(공간 ''), 연결돼 있고, 내가 아닌 사람.
 * 보이지 않는 사람(다른 사람 집 안)은 목록에 없다 — 이름·과거 목록으로 추측하지 않는다.
 * 공용 집 안·다른 집 방문 중인 사람은 공간 값이 '' 가 아니므로 빠진다. 최종 확인은 서버.
 */
export function invitablePlayers(players: readonly NetPlayer[]): NetPlayer[] {
  return players.filter((p) => !p.isSelf && p.connected && p.space === '');
}

/** 손님 관리(초대 버튼·관리 창)를 보여 줄 수 있는지: 내 집 정보를 받았고 + 지금 내 집 안 + 연결됨 + 편집 중 아님 */
export function canManageGuests(v: {
  selfSpace: string;
  homeId: string | null;
  homeReady: boolean;
  connected: boolean;
  editing: boolean;
}): boolean {
  return Boolean(v.homeId && v.homeReady && v.connected && !v.editing && v.selfSpace === homeSpaceId(v.homeId));
}

/** 손님 안내(○○ 님의 집)를 보여 줄지: 서버가 보낸 방문 공간에 내가 실제로 있을 때만 */
export function guestBannerOwner(v: { guestSpace: string; ownerName: string; selfSpace: string }): string | null {
  if (!v.guestSpace || v.selfSpace !== v.guestSpace) return null;
  return v.ownerName || '이웃';
}
