import { create } from 'zustand';
import {
  HOME_INVITE_POLICY,
  type HomeInviteCode,
  type HomeInviteEvent,
  type HomeInvitesSyncEvent,
  type HomeInviteResultEvent,
  type HomeInviteUpdateEvent,
  type HomeVisitResultEvent,
  type HomeVisitorsEvent,
} from '@little-forest/shared';

/**
 * 개인 집 초대·방문 관리 화면의 상태 (개인 집 4-8단계).
 * 내 집 정보(homeStore)·손님용 실내(guestHomeStore)와 따로 둔다 — 화면에 무엇을 보여 줄지만 들고 있다.
 *
 * 원칙
 *  - 서버가 기준. 응답이 오기 전에는 "성공"으로 표시하지 않는다 (보내는 중·처리 중 상태만).
 *  - 보낼 때 쓰는 값은 서버가 준 것뿐: targetSessionId(방 상태의 연결 id), inviteId, visitorId.
 *    userId·ownerId·homeId 는 만들지도 보내지도 않는다. 권한·정원·만료는 서버가 다시 확인한다.
 *  - 서버는 끊겼다 다시 붙어도 초대를 다시 보내 주지 않는다 → 끊기면 초대 화면 상태를 비운다
 *    (오래된 초대를 새 초대처럼 보여 주지 않게).
 */

/** 받은 초대의 화면 상태 */
export type ReceivedStatus =
  /** 답을 기다리는 중 (수락·거절 가능) */
  | 'pending'
  /** 수락 요청을 보냄 → 서버 결과를 기다리는 중 */
  | 'accepting'
  /** 서버가 수락을 받아들임 → 집 안으로 옮겨지는 중 (VISIT_HOME 을 기다림) */
  | 'entering'
  | 'declining'
  /** 끝난 초대 (버튼이 꺼진 채 잠시 보였다가 사라진다) */
  | 'declined'
  | 'cancelled'
  | 'expired'
  | 'handled';

export interface ReceivedInvite {
  inviteId: string;
  fromName: string;
  /** 서버 시각 (그대로 보관만 한다 — 기기 시계는 서버와 다를 수 있다) */
  expiresAt: number;
  /** 이 기기 시계로 본 만료 예상 시각 (받은 때 + 유효 시간). 남은 시간 표시는 참고용, 최종 판단은 서버 */
  localDeadline: number;
  status: ReceivedStatus;
  /** 마지막 실패 안내 (다시 시도할 수 있는 실패면 status 는 pending 으로 돌아간다) */
  error: string | null;
}

/** 보낸 초대의 화면 상태 */
export type SentStatus =
  | 'pending'
  | 'cancelling'
  /** 상대가 수락해서 집에 들어옴 (4-7단계부터 수락 = 입장) */
  | 'entered'
  | 'declined'
  | 'withdrawn'
  | 'cancelled'
  | 'expired';

export interface SentInvite {
  inviteId: string;
  targetName: string;
  /** 같은 사람에게 다시 보내지 않게 버튼을 끄는 데만 쓴다 (서버도 already_invited 로 막는다) */
  targetSessionId: string;
  expiresAt: number;
  status: SentStatus;
  /** 끝난 때 (이 기기 시계). 끝난 초대는 잠시 보였다가 사라진다 */
  endedAt: number | null;
}

export interface Visitor {
  visitorId: string;
  name: string;
}

/** 서버로 보내는 쪽 (villageConnection 이 연결한다. 테스트에서는 가짜로 바꾼다) */
export interface HomeInviteSender {
  invite(targetSessionId: string): boolean;
  /** 화면 전환과 함께 수락. 서버가 받아들이고 실제로 옮겨지면 true */
  accept(inviteId: string): Promise<boolean>;
  decline(inviteId: string): boolean;
  cancel(inviteId: string): boolean;
  kick(visitorId: string): boolean;
}

export const homeInviteEnv: { sender: HomeInviteSender | null; now: () => number; toast: (text: string, tone?: 'info' | 'warn') => void } = {
  sender: null,
  now: () => Date.now(),
  toast: () => undefined,
};

/** 끝난 초대를 화면에 남겨 두는 시간 */
export const ENDED_VISIBLE_MS = 4000;
/** 내보내기 요청의 답을 기다리는 최대 시간 */
export const KICK_TIMEOUT_MS = 5000;
/** 초대 보내기 요청의 답을 기다리는 최대 시간 */
export const SEND_TIMEOUT_MS = 5000;

export const OFFLINE_MESSAGE = '연결이 끊어졌어요. 다시 연결해 주세요.';
const GENERIC_FAIL = '요청을 처리하지 못했어요. 잠시 후에 다시 해 주세요.';

/**
 * 서버 실패 코드 → 화면 안내. 서버가 보내는 코드만 다룬다 (새 코드를 만들지 않는다).
 * 서버는 "다른 집을 방문 중"과 "공용 집 안"을 따로 알려 주지 않으므로 한 문장으로 안내한다.
 */
const CODE_TEXT: Record<HomeInviteCode, string> = {
  not_logged_in: '로그인한 뒤에 할 수 있어요.',
  not_in_own_home: '내 집 안에서만 할 수 있어요.',
  target_not_found: '상대방을 찾을 수 없어요. 마을을 떠났을 수 있어요.',
  self_invite: '나 자신은 초대할 수 없어요.',
  target_not_in_village: '상대방이 마을에 없어요. 다른 집에 있거나 방문 중일 수 있어요.',
  target_unavailable: '상대방의 연결이 잠깐 끊겼어요. 잠시 후에 다시 해 주세요.',
  already_invited: '상대방이 이미 다른 초대를 받았어요.',
  cooldown: '잠시 후에 다시 초대해 주세요.',
  invite_limit: `집 방문자가 가득 찼어요. (초대 포함 ${HOME_INVITE_POLICY.maxGuests}명까지)`,
  invite_not_found: '초대를 찾을 수 없어요.',
  invite_expired: '초대가 만료됐어요.',
  not_invitee: '내가 받은 초대가 아니에요.',
  owner_not_home: '초대한 사람이 지금 집에 없어요.',
  owner_reconnecting: '초대한 사람의 연결이 잠깐 끊겼어요. 잠시 후에 다시 해 주세요.',
  not_inviter: '내가 보낸 초대만 취소할 수 있어요.',
  already_handled: '이미 처리된 초대예요.',
  invalid_message: GENERIC_FAIL,
  house_full: '집 방문자가 가득 찼어요.',
  target_busy: '지금은 놀러 갈 수 없어요. 하던 일을 마치고 다시 해 주세요.',
  spawn_blocked: '집 안에 들어설 자리가 없어요. 잠시 후에 다시 해 주세요.',
  visitor_not_found: '그 손님은 이미 집에 없어요.',
};

/** 실패 안내 문구 (모르는 코드는 일반 안내) */
export function inviteFailText(code: unknown): string {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(CODE_TEXT, code) ? CODE_TEXT[code as HomeInviteCode] : GENERIC_FAIL;
}

/** 받은 초대를 더 이상 쓸 수 없게 된 실패 (다시 수락해도 소용없음) */
const RECEIVED_FINAL: readonly string[] = ['invite_expired', 'already_handled', 'invite_not_found', 'not_invitee'];

interface HomeInviteState {
  /** 지금 보여 줄 받은 초대 (서버 정책상 한 사람에게 활성 초대는 하나 → 하나만) */
  received: ReceivedInvite | null;
  /** 이미 보여 줬다가 끝난 초대 id (같은 id 가 다시 와도 팝업을 다시 띄우지 않는다) */
  seen: string[];
  /** 초대 보내는 중인 대상 (서버 답을 기다리는 동안 다른 초대 버튼도 끈다) */
  sending: { targetSessionId: string; name: string; at: number } | null;
  sent: SentInvite[];
  /** 내보낼지 확인을 기다리는 손님 */
  confirmKick: Visitor | null;
  /** 내보내기 요청을 보내고 답을 기다리는 손님 */
  kicking: { visitorId: string; name: string; at: number } | null;
  /** 관리 창에 보여 줄 마지막 안내 (실패 등) */
  notice: string | null;

  // ── 서버 메시지 ──
  receiveInvite(event: HomeInviteEvent): boolean;
  receiveResult(event: HomeInviteResultEvent): void;
  receiveUpdate(event: HomeInviteUpdateEvent): void;
  /** VISIT_HOME 도착 = 수락한 초대로 들어감 → 팝업 정리 */
  onVisitStarted(): void;
  receiveVisitResult(event: HomeVisitResultEvent): void;
  /** 다시 붙은 뒤 서버가 알려 준, 아직 대기 중인 내가 보낸 초대 (4-9단계) */
  receiveSentSync(event: HomeInvitesSyncEvent): void;
  /** 주인에게 새 손님 목록이 왔을 때 (이전 목록과 비교해 안내만 한다. 목록 자체는 homeStore) */
  onVisitorsChanged(prev: HomeVisitorsEvent['visitors'], next: HomeVisitorsEvent['visitors']): void;

  // ── 화면에서 ──
  invite(targetSessionId: string, name: string): boolean;
  cancel(inviteId: string): boolean;
  accept(): Promise<boolean>;
  decline(): boolean;
  dismissReceived(): void;
  askKick(visitor: Visitor): void;
  cancelKick(): void;
  confirmKickNow(): boolean;
  clearNotice(): void;

  // ── 정리 ──
  /** 시간이 지난 것 정리 (끝난 초대 숨기기, 답 없는 요청 풀기, 이 기기 기준 만료 표시) */
  tick(now?: number): void;
  /** 연결이 끊김 — 요청 중 상태와 서버가 다시 보내 주지 않는 초대를 비운다 */
  onDisconnect(): void;
  /** 내 집에서 나감 — 보낸 초대·확인창 정리 (서버도 보낸 초대를 취소한다) */
  onLeftOwnHome(): void;
  reset(): void;
}

const INITIAL = {
  received: null as ReceivedInvite | null,
  seen: [] as string[],
  sending: null as HomeInviteState['sending'],
  sent: [] as SentInvite[],
  confirmKick: null as Visitor | null,
  kicking: null as HomeInviteState['kicking'],
  notice: null as string | null,
};
const SEEN_LIMIT = 50;

const isActiveSent = (s: SentInvite) => s.status === 'pending' || s.status === 'cancelling';

/** 지금 화면이 아는 활성 초대 수 (서버가 준 결과로만 만든 것. 정원 판단의 참고용 — 최종은 서버) */
export function activeSentCount(sent: readonly SentInvite[]): number {
  return sent.filter(isActiveSent).length;
}

/** 이 사람에게 이미 보낸(활성) 초대가 있거나 보내는 중인지 */
export function isInvitePending(state: Pick<HomeInviteState, 'sent' | 'sending'>, targetSessionId: string): boolean {
  return state.sending?.targetSessionId === targetSessionId || state.sent.some((s) => s.targetSessionId === targetSessionId && isActiveSent(s));
}

/** 받은 초대가 아직 수락할 수 있어 보이는지 (이 기기 시계 기준 — 참고용) */
/**
 * 낮은 가로 화면에서 받은 초대·방문 안내 묶음을 놓을 자리 (위쪽 HUD 두 줄의 실제 위치로 정한다).
 * - 오른쪽 위 버튼 줄(장소·가방·메뉴)이 왼쪽 아래 둘째 줄로 내려왔으면: 왼쪽 묶음 아래 높이에서, 그 줄의 오른쪽 끝보다 오른쪽에만
 * - 첫 줄 오른쪽에 그대로 있으면: 그 줄 아래 (오른쪽 정렬)
 */
export function stackPosition(left: { bottom: number } | null, right: { top: number; bottom: number; right: number } | null): { top: number; padLeft: number } {
  const leftBottom = left ? Math.round(left.bottom) : 0;
  if (!right) return { top: leftBottom + 8, padLeft: 0 };
  const wrapped = left !== null && right.top >= left.bottom - 1;
  return wrapped ? { top: leftBottom + 8, padLeft: Math.round(right.right) + 10 } : { top: Math.round(right.bottom) + 8, padLeft: 0 };
}

/** 받은 초대의 남은 초 (참고용 표시. 최종 만료는 서버가 정한다) */
export function secondsLeft(invite: Pick<ReceivedInvite, 'localDeadline'>, now: number): number {
  return Math.min(Math.ceil(HOME_INVITE_POLICY.ttlMs / 1000), Math.max(0, Math.ceil((invite.localDeadline - now) / 1000)));
}

export function canAnswer(invite: ReceivedInvite | null, now = homeInviteEnv.now()): boolean {
  return Boolean(invite && invite.status === 'pending' && now < invite.localDeadline);
}

export const useHomeInviteStore = create<HomeInviteState>()((set, get) => {
  const markSeen = (inviteId: string) => {
    const seen = get().seen.filter((id) => id !== inviteId);
    seen.push(inviteId);
    set({ seen: seen.slice(-SEEN_LIMIT) });
  };
  const endReceived = (status: ReceivedStatus, error: string | null = null) => {
    const r = get().received;
    if (!r) return;
    markSeen(r.inviteId);
    set({ received: { ...r, status, error } });
  };
  const updateSent = (inviteId: string, patch: Partial<SentInvite>) => {
    set({ sent: get().sent.map((s) => (s.inviteId === inviteId ? { ...s, ...patch } : s)) });
  };
  const endSent = (inviteId: string, status: SentStatus) => updateSent(inviteId, { status, endedAt: homeInviteEnv.now() });

  return {
    ...INITIAL,

    receiveInvite(event) {
      if (!event || typeof event.inviteId !== 'string' || !event.inviteId || typeof event.fromName !== 'string') return false;
      const s = get();
      if (s.seen.includes(event.inviteId) || s.received?.inviteId === event.inviteId) return false;
      // 다른 초대로 놀러 가는 중이면 새 팝업으로 덮지 않는다 (서버는 한 사람에게 활성 초대 하나 → 실제로는 거의 없음)
      if (s.received && (s.received.status === 'accepting' || s.received.status === 'entering')) return false;
      if (s.received) markSeen(s.received.inviteId);
      const now = homeInviteEnv.now();
      const expiresAt = typeof event.expiresAt === 'number' && Number.isFinite(event.expiresAt) ? event.expiresAt : now + HOME_INVITE_POLICY.ttlMs;
      set({
        received: {
          inviteId: event.inviteId,
          fromName: event.fromName,
          expiresAt,
          localDeadline: now + HOME_INVITE_POLICY.ttlMs,
          status: 'pending',
          error: null,
        },
      });
      return true;
    },

    receiveResult(event) {
      if (!event || typeof event !== 'object') return;
      const s = get();
      if (event.action === 'invite') {
        const sending = s.sending;
        set({ sending: null });
        if (!event.ok) {
          const text = inviteFailText(event.code);
          set({ notice: text });
          homeInviteEnv.toast(text, 'warn');
          return;
        }
        if (!sending || s.sent.some((x) => x.inviteId === event.inviteId)) return;
        set({
          notice: null,
          sent: [
            ...s.sent,
            {
              inviteId: event.inviteId,
              targetName: event.targetName ?? sending.name,
              targetSessionId: sending.targetSessionId,
              expiresAt: event.expiresAt,
              status: 'pending',
              endedAt: null,
            },
          ],
        });
        homeInviteEnv.toast(`${event.targetName ?? sending.name} 님에게 초대를 보냈어요.`, 'info');
        return;
      }
      if (event.action === 'cancel') {
        const id = event.inviteId;
        if (!id) {
          if (!event.ok) set({ notice: inviteFailText(event.code) });
          return;
        }
        if (event.ok) {
          endSent(id, 'cancelled');
          homeInviteEnv.toast('초대를 취소했어요.', 'info');
        } else {
          // 이미 끝난 초대면 끝난 것으로, 아니면 그대로 두고 안내만
          if (RECEIVED_FINAL.includes(event.code)) endSent(id, 'expired');
          else updateSent(id, { status: 'pending' });
          set({ notice: inviteFailText(event.code) });
        }
        return;
      }
      // 받은 초대에 대한 내 답 (accept·decline)
      const r = s.received;
      const id = event.inviteId;
      if (!r || (id && id !== r.inviteId)) return;
      if (event.action === 'accept') {
        if (event.ok) {
          set({ received: { ...r, status: 'entering', error: null } });
          return;
        }
        const text = inviteFailText(event.code);
        if (RECEIVED_FINAL.includes(event.code)) endReceived(event.code === 'invite_expired' ? 'expired' : 'handled', text);
        else set({ received: { ...r, status: 'pending', error: text } });
        return;
      }
      if (event.action === 'decline') {
        if (event.ok) {
          markSeen(r.inviteId);
          set({ received: null });
          homeInviteEnv.toast('초대를 거절했어요.', 'info');
          return;
        }
        const text = inviteFailText(event.code);
        if (RECEIVED_FINAL.includes(event.code)) endReceived(event.code === 'invite_expired' ? 'expired' : 'handled', text);
        else set({ received: { ...r, status: 'pending', error: text } });
      }
    },

    receiveUpdate(event) {
      if (!event || typeof event.inviteId !== 'string') return;
      const s = get();
      // 내가 받은 초대
      if (s.received?.inviteId === event.inviteId) {
        if (event.status === 'cancelled') endReceived('cancelled', '초대가 취소됐어요.');
        else if (event.status === 'expired') endReceived('expired', '초대가 만료됐어요.');
        else if (event.status !== 'accepted') endReceived('handled', '이미 처리된 초대예요.');
        return;
      }
      // 끝난 뒤에 도착한 받은 초대의 소식: 같은 id 가 다시 팝업으로 뜨지 않게만
      if (!s.sent.some((x) => x.inviteId === event.inviteId)) {
        markSeen(event.inviteId);
        return;
      }
      // 내가 보낸 초대
      const target = s.sent.find((x) => x.inviteId === event.inviteId)!;
      if (event.status === 'accepted') {
        endSent(event.inviteId, 'entered');
        homeInviteEnv.toast(`${target.targetName} 님이 놀러 왔어요.`, 'info');
      } else {
        endSent(event.inviteId, event.status);
        const text =
          event.status === 'declined'
            ? `${target.targetName} 님이 초대를 거절했어요.`
            : event.status === 'expired'
              ? `${target.targetName} 님에게 보낸 초대가 만료됐어요.`
              : `${target.targetName} 님에게 보낸 초대가 취소됐어요.`;
        homeInviteEnv.toast(text, 'info');
      }
    },

    onVisitStarted() {
      const r = get().received;
      if (!r) return;
      markSeen(r.inviteId);
      set({ received: null });
    },

    receiveVisitResult(event) {
      if (!event || event.action !== 'kick') return;
      const kicking = get().kicking;
      set({ kicking: null });
      if (event.ok) {
        set({ notice: null });
        homeInviteEnv.toast(`${kicking?.name ?? '손님'} 님을 내보냈어요.`, 'info');
        return;
      }
      // 실패: 목록은 서버가 보내는 HOME_VISITORS 로만 바뀐다 (여기서 지우지 않는다)
      const text = inviteFailText(event.code);
      set({ notice: text });
      homeInviteEnv.toast(text, 'warn');
    },

    onVisitorsChanged(prev, next) {
      const ids = new Set(next.map((v) => v.visitorId));
      const kicking = get().kicking;
      for (const v of prev) {
        if (ids.has(v.visitorId)) continue;
        // 내가 내보낸 손님은 결과 안내가 따로 간다
        if (kicking?.visitorId === v.visitorId) continue;
        homeInviteEnv.toast(`${v.name} 님이 집을 나갔어요.`, 'info');
      }
      const confirm = get().confirmKick;
      if (confirm && !ids.has(confirm.visitorId)) set({ confirmKick: null });
    },

    invite(targetSessionId, name) {
      const s = get();
      if (typeof targetSessionId !== 'string' || !targetSessionId || s.sending || isInvitePending(s, targetSessionId)) return false;
      const sender = homeInviteEnv.sender;
      set({ sending: { targetSessionId, name, at: homeInviteEnv.now() }, notice: null });
      if (!sender || !sender.invite(targetSessionId)) {
        set({ sending: null, notice: OFFLINE_MESSAGE });
        return false;
      }
      return true;
    },

    cancel(inviteId) {
      const target = get().sent.find((s) => s.inviteId === inviteId);
      if (!target || target.status !== 'pending') return false;
      const sender = homeInviteEnv.sender;
      if (!sender || !sender.cancel(inviteId)) {
        set({ notice: OFFLINE_MESSAGE });
        return false;
      }
      updateSent(inviteId, { status: 'cancelling' });
      return true;
    },

    async accept() {
      const r = get().received;
      if (!r || !canAnswer(r)) return false;
      const sender = homeInviteEnv.sender;
      if (!sender) {
        set({ received: { ...r, error: OFFLINE_MESSAGE } });
        return false;
      }
      set({ received: { ...r, status: 'accepting', error: null } });
      homeInviteEnv.toast('초대를 수락하고 집에 들어갑니다.', 'info');
      const ok = await sender.accept(r.inviteId);
      const now = get().received;
      // 결과를 모르는 채 끝났으면 (보내지 못함·응답 없음) 성공으로 보지 않고 다시 고를 수 있게
      if (!ok && now?.inviteId === r.inviteId && (now.status === 'accepting' || now.status === 'entering')) {
        set({ received: { ...now, status: 'pending', error: '들어가지 못했어요. 다시 수락해 보거나 거절해 주세요.' } });
      }
      return ok;
    },

    decline() {
      const r = get().received;
      if (!r || r.status !== 'pending') return false;
      const sender = homeInviteEnv.sender;
      if (!sender || !sender.decline(r.inviteId)) {
        set({ received: { ...r, error: OFFLINE_MESSAGE } });
        return false;
      }
      // 서버 답이 오면 닫는다 (receiveResult)
      set({ received: { ...r, status: 'declining', error: null } });
      return true;
    },

    dismissReceived() {
      const r = get().received;
      if (!r) return;
      // 아직 답하지 않은 초대는 닫기만으로 없애지 않는다 (거절은 거절 버튼으로)
      if (r.status === 'pending' || r.status === 'accepting' || r.status === 'entering' || r.status === 'declining') return;
      markSeen(r.inviteId);
      set({ received: null });
    },

    askKick(visitor) {
      if (!visitor || typeof visitor.visitorId !== 'string' || get().kicking) return;
      set({ confirmKick: { visitorId: visitor.visitorId, name: visitor.name } });
    },
    cancelKick() {
      set({ confirmKick: null });
    },
    confirmKickNow() {
      const v = get().confirmKick;
      if (!v || get().kicking) return false;
      set({ confirmKick: null });
      const sender = homeInviteEnv.sender;
      if (!sender || !sender.kick(v.visitorId)) {
        set({ notice: OFFLINE_MESSAGE });
        return false;
      }
      set({ kicking: { visitorId: v.visitorId, name: v.name, at: homeInviteEnv.now() }, notice: null });
      return true;
    },
    clearNotice() {
      set({ notice: null });
    },

    tick(now = homeInviteEnv.now()) {
      const s = get();
      const patch: Partial<HomeInviteState> = {};
      const sent = s.sent.filter((x) => x.endedAt === null || now - x.endedAt < ENDED_VISIBLE_MS);
      if (sent.length !== s.sent.length) patch.sent = sent;
      if (s.sending && now - s.sending.at > SEND_TIMEOUT_MS) {
        patch.sending = null;
        patch.notice = '서버의 답이 없어요. 잠시 후에 다시 해 주세요.';
      }
      if (s.kicking && now - s.kicking.at > KICK_TIMEOUT_MS) {
        patch.kicking = null;
        patch.notice = '서버의 답이 없어요. 손님 목록이 바뀌었는지 확인해 주세요.';
      }
      const r = s.received;
      if (r && r.status === 'pending' && now >= r.localDeadline) {
        // 이 기기 시계로는 시간이 지났다 → 수락 버튼을 끈다 (서버의 만료 알림이 오면 그것이 최종)
        patch.received = { ...r, status: 'expired', error: '초대가 만료됐어요.' };
        markSeen(r.inviteId);
      }
      if (Object.keys(patch).length > 0) set(patch);
    },

    receiveSentSync(event) {
      const list = Array.isArray(event?.sent) ? event.sent : [];
      const valid = list.filter(
        (i) => i && typeof i.inviteId === 'string' && i.inviteId && typeof i.targetName === 'string' && typeof i.targetSessionId === 'string' && typeof i.expiresAt === 'number',
      );
      const ids = new Set(valid.map((i) => i.inviteId));
      // 서버 목록이 기준: 대기 중인 것은 서버가 준 것만 남기고, 이미 끝나 잠시 보이는 줄은 그대로 둔다
      const ended = get().sent.filter((x) => !isActiveSent(x) && !ids.has(x.inviteId));
      const restored: SentInvite[] = valid.map((i) => ({ inviteId: i.inviteId, targetName: i.targetName, targetSessionId: i.targetSessionId, expiresAt: i.expiresAt, status: 'pending', endedAt: null }));
      set({ sent: [...restored, ...ended] });
      if (restored.length > 0) homeInviteEnv.toast(`보낸 초대 ${restored.length}개를 다시 불러왔어요.`, 'info');
    },

    onDisconnect() {
      const s = get();
      const hadRequest = s.sending !== null || s.kicking !== null || (s.received !== null && s.received.status !== 'pending');
      if (s.received) markSeen(s.received.inviteId);
      // 서버는 끊긴 연결이 받은 초대를 정리하고, 다시 붙어도 받은 초대는 다시 보내지 않는다 → 화면에서도 비운다.
      // 보낸 초대는 끊긴 동안 생긴 변화(수락·만료)를 받지 못했을 수 있다 → 일단 비우고,
      // 다시 붙으면 서버가 아직 대기 중인 것만 HOME_INVITES_SYNC 로 알려 준다 (4-9단계)
      set({ received: null, sending: null, kicking: null, confirmKick: null, sent: [], notice: hadRequest ? OFFLINE_MESSAGE : null });
      if (hadRequest) homeInviteEnv.toast(OFFLINE_MESSAGE, 'warn');
    },

    onLeftOwnHome() {
      set({ sending: null, sent: [], confirmKick: null, kicking: null, notice: null });
    },

    reset() {
      set({ ...INITIAL });
    },
  };
});
