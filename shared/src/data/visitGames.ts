/**
 * 업데이트 21-C: 친구 방문 활동 (가위바위보 · 주사위) 규칙.
 *
 * 내 집에 친구가 놀러 와 있고 안에 둘뿐일 때 가볍게 하는 놀이. 점수·랭킹·벌칙·도박 요소 없음.
 * 판정·주사위·시간·보상은 모두 서버가 정한다 (클라는 "가위를 낼래요" 같은 의도만 보낸다). 서버·클라가 이 표를 같이 쓴다.
 * 보상은 판이 끝까지 진행됐을 때만, 둘 다 소액 🌰. DB(lf_visit_game_reward)가 하루 한도·같은 요청 한 번만을 지킨다.
 */

export type VisitGameKind = 'rps' | 'dice';
export const VISIT_GAME_KINDS: readonly VisitGameKind[] = ['rps', 'dice'];

export function isVisitGameKind(v: unknown): v is VisitGameKind {
  return v === 'rps' || v === 'dice';
}

export const VISIT_GAME_LABELS: Record<VisitGameKind, { name: string; emoji: string }> = {
  rps: { name: '가위바위보', emoji: '✌️' },
  dice: { name: '주사위', emoji: '🎲' },
};

// ───────────── 가위바위보 ─────────────

export type RpsPick = 'rock' | 'paper' | 'scissors';
export const RPS_PICKS: readonly RpsPick[] = ['scissors', 'rock', 'paper'];

export function isRpsPick(v: unknown): v is RpsPick {
  return v === 'rock' || v === 'paper' || v === 'scissors';
}

export const RPS_LABELS: Record<RpsPick, { name: string; emoji: string }> = {
  scissors: { name: '가위', emoji: '✌️' },
  rock: { name: '바위', emoji: '✊' },
  paper: { name: '보', emoji: '✋' },
};

/** 결과 (a 의 입장). 'draw' = 비김 → 다시 */
export type VisitOutcome = 'win' | 'lose' | 'draw';

const RPS_BEATS: Record<RpsPick, RpsPick> = { rock: 'scissors', scissors: 'paper', paper: 'rock' };

/** 가위바위보 판정표 (a 의 입장) */
export function rpsOutcome(a: RpsPick, b: RpsPick): VisitOutcome {
  if (a === b) return 'draw';
  return RPS_BEATS[a] === b ? 'win' : 'lose';
}

// ───────────── 주사위 ─────────────

export const DICE_SIDES = 6;

export function isDiceValue(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= DICE_SIDES;
}

/** 주사위 판정 (a 의 입장): 큰 쪽이 이김, 같으면 다시 */
export function diceOutcome(a: number, b: number): VisitOutcome {
  if (a === b) return 'draw';
  return a > b ? 'win' : 'lose';
}

/** 0 이상 1 미만 난수 하나로 1~6 눈 */
export function rollDie(random: number): number {
  const n = Math.floor(random * DICE_SIDES) + 1;
  return Math.min(DICE_SIDES, Math.max(1, n));
}

/** 상대 입장으로 뒤집기 */
export function flipOutcome(o: VisitOutcome): VisitOutcome {
  return o === 'win' ? 'lose' : o === 'lose' ? 'win' : 'draw';
}

// ───────────── 시간·보상 ─────────────

/** 한 번의 선택(가위바위보 고르기·주사위 굴리기)을 기다리는 시간. 지나면 아무 일 없이 끝 */
export const VISIT_GAME_TIMEOUT_MS = 15_000;
/** 신청이 유효한 시간. 지나면 조용히 사라진다 */
export const VISIT_GAME_INVITE_MS = 20_000;
/** 같은 상대와 보상이 나간 판 사이 최소 간격. 이 안에 끝난 판은 놀 수는 있고 보상만 없다 */
export const VISIT_GAME_COOLDOWN_MS = 10_000;
/** 비기면 다시 하는 횟수 (처음 판 + 다시 하기). 끝까지 비기면 비긴 채로 끝 */
export const VISIT_GAME_MAX_ROUNDS = 3;
/** 결과를 보여 준 뒤 다시(비김) 시작하기까지 */
export const VISIT_GAME_REDO_DELAY_MS = 2_500;

/** 판당 보상 (둘 다 🌰) */
export const VISIT_GAME_REWARD = 3;
/** 하루에 보상을 받는 판 수 (넘으면 놀 수는 있고 보상만 없다) */
export const VISIT_GAME_REWARD_DAILY_MAX = 5;
/** 하루에 놀이로 받을 수 있는 도토리 최대 (판당 보상 × 하루 판 수) */
export const VISIT_GAME_DAILY_ACORNS_MAX = VISIT_GAME_REWARD * VISIT_GAME_REWARD_DAILY_MAX;

/** 한 번에 보낼 수 있는 닫는 이유 */
export type VisitGameEndReason = 'declined' | 'expired' | 'timeout' | 'left' | 'cancelled';

export const VISIT_GAME_END_MESSAGES: Record<VisitGameEndReason, string> = {
  declined: '다음에 하기로 했어요.',
  expired: '신청이 사라졌어요.',
  timeout: '시간이 지나서 놀이가 끝났어요. 괜찮아요, 또 하면 돼요!',
  left: '친구가 자리를 떠서 놀이가 끝났어요.',
  cancelled: '놀이를 그만뒀어요.',
};
