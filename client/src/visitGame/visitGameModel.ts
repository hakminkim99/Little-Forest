import {
  RPS_LABELS,
  RPS_PICKS,
  VISIT_GAME_LABELS,
  isDiceValue,
  isRpsPick,
  isVisitGameKind,
  type RpsPick,
  type VisitGameEvent,
  type VisitGameView,
  type VisitOutcome,
} from '@little-forest/shared';

/**
 * 업데이트 21-C: 방문 놀이(가위바위보·주사위) 화면 계산 (순수 함수).
 * 서버가 보낸 화면(VISIT_GAME)만 보여 준다. 판정·주사위 눈·보상은 서버가 정한다 — 여기서 계산하거나 바꾸지 않는다.
 * 공개 전의 상대 선택은 서버가 보내지 않으므로 여기에도 없다 ("골랐는지" 참/거짓만 있다).
 */

const OUTCOMES: readonly VisitOutcome[] = ['win', 'lose', 'draw'];
const END_REASONS = ['declined', 'expired', 'timeout', 'left', 'cancelled'] as const;

/** 서버가 보낸 값을 한 번 더 걸러 쓴다 (모르는 단계·이상한 값이면 null) */
export function parseVisitGameEvent(raw: unknown): { view: VisitGameView; serverNow: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Partial<VisitGameEvent>;
  const serverNow = typeof e.serverNow === 'number' && Number.isFinite(e.serverNow) ? e.serverNow : Date.now();
  const v = e.view as Record<string, unknown> | undefined;
  if (!v || typeof v !== 'object') return null;
  const int = (n: unknown, max: number) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
  switch (v.phase) {
    case 'invited':
      if (!isVisitGameKind(v.kind) || typeof v.partnerName !== 'string' || typeof v.mine !== 'boolean' || !Number.isFinite(v.expiresAt)) return null;
      return { view: { phase: 'invited', kind: v.kind, partnerName: v.partnerName, mine: v.mine, expiresAt: v.expiresAt as number }, serverNow };
    case 'play':
      if (!isVisitGameKind(v.kind) || typeof v.partnerName !== 'string' || !int(v.round, 10) || !int(v.maxRounds, 10)) return null;
      if (typeof v.myDone !== 'boolean' || typeof v.partnerDone !== 'boolean' || !Number.isFinite(v.expiresAt)) return null;
      return {
        view: { phase: 'play', kind: v.kind, partnerName: v.partnerName, round: v.round as number, maxRounds: v.maxRounds as number, myDone: v.myDone, partnerDone: v.partnerDone, expiresAt: v.expiresAt as number },
        serverNow,
      };
    case 'result': {
      if (!isVisitGameKind(v.kind) || typeof v.partnerName !== 'string' || !int(v.round, 10) || !int(v.maxRounds, 10)) return null;
      if (!OUTCOMES.includes(v.outcome as VisitOutcome) || typeof v.final !== 'boolean') return null;
      const okValue = (x: unknown) => (v.kind === 'rps' ? isRpsPick(x) : isDiceValue(x));
      if (!okValue(v.mine) || !okValue(v.theirs)) return null;
      const noReward = v.noReward === 'cooldown' || v.noReward === 'daily_full' ? v.noReward : null;
      return {
        view: {
          phase: 'result',
          kind: v.kind,
          partnerName: v.partnerName,
          round: v.round as number,
          maxRounds: v.maxRounds as number,
          mine: v.mine as string | number,
          theirs: v.theirs as string | number,
          outcome: v.outcome as VisitOutcome,
          final: v.final,
          noReward,
        },
        serverNow,
      };
    }
    case 'ended':
      if (!END_REASONS.includes(v.reason as (typeof END_REASONS)[number]) || typeof v.message !== 'string') return null;
      return { view: { phase: 'ended', reason: v.reason as (typeof END_REASONS)[number], message: v.message.slice(0, 120) }, serverNow };
    default:
      return null;
  }
}

/** 남은 초 (서버 시계 기준, 0 이상) */
export function secondsLeft(expiresAt: number, nowServerMs: number): number {
  return Math.max(0, Math.ceil((expiresAt - nowServerMs) / 1000));
}

/** 놀이 버튼을 보일 수 있는 자리인가: 놀러 온 손님이 정확히 한 명인 내 집 안, 또는 친구 집에 손님으로 와 있을 때 (마지막 확인은 서버) */
export function canOfferVisitGame(v: { connected: boolean; selfSpace: string; ownHomeSpace: string | null; ownVisitors: number; guestSpace: string }): boolean {
  if (!v.connected || !v.selfSpace) return false;
  if (v.ownHomeSpace && v.selfSpace === v.ownHomeSpace) return v.ownVisitors === 1;
  return v.guestSpace !== '' && v.selfSpace === v.guestSpace;
}

export interface RpsButton {
  pick: RpsPick;
  emoji: string;
  name: string;
  /** 눌러도 되지 않는다 (이미 골랐다) */
  locked: boolean;
  /** 내가 고른 것 (내 화면에만 있는 값 — 서버가 돌려보내 주지 않는다) */
  chosen: boolean;
}

/** 가위·바위·보 버튼: 한 번 고르면 모두 잠긴다 */
export function rpsButtons(myDone: boolean, chosen: RpsPick | null): RpsButton[] {
  const locked = myDone || chosen !== null;
  return RPS_PICKS.map((pick) => ({ pick, emoji: RPS_LABELS[pick].emoji, name: RPS_LABELS[pick].name, locked, chosen: chosen === pick }));
}

/** 선택 단계 안내 한 줄 */
export function playStatusText(view: Extract<VisitGameView, { phase: 'play' }>): string {
  const verb = view.kind === 'rps' ? '골라' : '굴려';
  if (view.myDone) return '상대를 기다려요…';
  if (view.partnerDone) return `${view.partnerName} 님이 준비했어요! 이제 ${verb} 주세요`;
  return view.kind === 'rps' ? '가위·바위·보 중에 하나를 골라 주세요' : '주사위를 굴려 주세요';
}

/** 신청 단계 안내 */
export function inviteText(view: Extract<VisitGameView, { phase: 'invited' }>): string {
  const name = VISIT_GAME_LABELS[view.kind].name;
  return view.mine ? `${view.partnerName} 님에게 ${name} 신청을 보냈어요. 기다려 주세요…` : `${view.partnerName} 님이 ${name}을(를) 하자고 해요!`;
}

export function describeValue(kind: 'rps' | 'dice', value: string | number): string {
  if (kind === 'rps') return isRpsPick(value) ? `${RPS_LABELS[value].emoji} ${RPS_LABELS[value].name}` : '?';
  return `🎲 ${value}`;
}

/** 결과 한 줄 (이기고 지는 것보다 같이 노는 것이 중심 — 지면 따뜻한 말) */
export function resultText(view: Extract<VisitGameView, { phase: 'result' }>): string {
  if (view.outcome === 'win') return '이겼어요! 🎉';
  if (view.outcome === 'lose') return '아쉬워요, 다음에 또 해요! 💛';
  return view.final ? '끝까지 비겼어요! 마음이 잘 맞네요 🤝' : '비겼어요! 한 번 더!';
}

/** 보상이 없는 이유 (끝난 판에서만) */
export function noRewardText(noReward: 'cooldown' | 'daily_full' | null): string | null {
  if (noReward === 'cooldown') return '같은 친구와 바로 이어서 한 판은 보상이 없어요. 조금 있다가 하면 받아요!';
  if (noReward === 'daily_full') return '오늘 놀이 보상은 다 받았어요. 놀이는 마음껏 해요!';
  return null;
}
