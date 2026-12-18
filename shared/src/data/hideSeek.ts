/**
 * 업데이트 20-C: 숨바꼭질 규칙 (서버·클라가 같이 쓴다).
 *
 * 단계: lobby(대기 정자) → counting(술래가 세고 나머지는 숨는다) → seeking(술래가 찾는다) → done(결과) → lobby.
 * 한 마을 방에 동시에 한 판. 이기고 지는 점수·벌칙·랭킹은 없다 — 하면 소소한 도토리 보상만 있다.
 * 모든 판정(숨은 자리·발견·보상)은 서버가 하고, 숨은 사람의 위치는 술래(와 다른 숨은 사람)에게 어떤 경로로도 나가지 않는다.
 * 수치는 예시라서 여기 한 곳에서 바꾼다.
 */

export type HidePhase = 'lobby' | 'counting' | 'seeking' | 'done';
/** 판 안 역할. spectator = 발견됐거나 스스로 나왔거나 판 도중에 들어온 구경꾼 */
export type HideRole = 'seeker' | 'hider' | 'spectator';

export const HIDE_COUNT_MS = 25_000;
export const HIDE_SEEK_MS = 120_000;
export const HIDE_DONE_MS = 5_000;
/** 찾기 쿨다운 (자리를 마구 찍는 것을 막음) */
export const HIDE_SEARCH_COOLDOWN_MS = 1_500;
/** 숨기·나오기 쿨다운 */
export const HIDE_ACTION_COOLDOWN_MS = 400;
export const HIDE_MIN_PLAYERS = 2;
export const HIDE_MAX_PLAYERS = 8;
/** 한 판이 아무리 꼬여도 이 시간 안에는 끝난다 (영원히 멈추지 않음) */
/** 하드 캡: 세기 + 찾기 + 이만큼을 넘기면 어떤 경우에도 판을 끝낸다 */
export const HIDE_ROUND_EXTRA_MS = 10_000;
export const HIDE_ROUND_HARD_CAP_MS = HIDE_COUNT_MS + HIDE_SEEK_MS + HIDE_ROUND_EXTRA_MS;

// ───────────── 두리(술래 NPC) ─────────────
export const HIDE_DURI_ID = 'duri';
export const HIDE_DURI_NAME = '두리';
/** 두리가 걷는 속도 (플레이어보다 천천히) */
export const HIDE_DURI_SPEED = 2.1;
/** 자리 앞에 서서 살펴보는 시간 */
export const HIDE_DURI_LOOK_MS = 1_100;
/** 길이 막혀 이만큼 못 가면 자리 앞으로 옮겨 준다 */
export const HIDE_DURI_STUCK_MS = 4_000;

// ───────────── 보상 ─────────────
export const HIDE_REWARD = { participate: 5, survivor: 8, allFound: 8 } as const;
/** 한 판에 받을 수 있는 가장 큰 도토리 (한 판에 술래 +8 과 숨음 +8 은 동시에 못 받는다) */
export const HIDE_REWARD_MAX = HIDE_REWARD.participate + Math.max(HIDE_REWARD.survivor, HIDE_REWARD.allFound);
/** 하루에 보상을 받는 판 수 (넘으면 놀 수는 있고 보상만 없다 — 이때 DB 를 부르지 않는다) */
export const HIDE_REWARD_DAILY_MAX = 6;
/** 보상을 받으려면 찾는 시간이 적어도 이만큼은 흘러야 한다 (시작하자마자 끝내는 반복 방지) */
export const HIDE_MIN_SEEK_MS = 15_000;
/** 처음 한 판을 끝까지 하면 받는 칭호 (collection_rewards 의 특별 보상 id) */
export const HIDE_TITLE_ID = 'hide_seek_dreamer';

/** 시간 길이 (테스트가 짧게 줄여 쓸 수 있다. 실제 방은 기본값) */
export interface HideTimings {
  countMs: number;
  seekMs: number;
  doneMs: number;
  /** 이보다 짧게 끝난 판은 보상 없음 */
  minSeekMs: number;
}
export const HIDE_TIMINGS: HideTimings = { countMs: HIDE_COUNT_MS, seekMs: HIDE_SEEK_MS, doneMs: HIDE_DONE_MS, minSeekMs: HIDE_MIN_SEEK_MS };

export interface HideRewardInput {
  /** 판이 시작될 때부터 끝날 때까지 이 숲에 있었는지 (중간에 나갔거나 늦게 들어왔으면 false) */
  participated: boolean;
  role: HideRole;
  /** 끝까지 숨어 있었는지 (발견되거나 스스로 나오지 않음) */
  hiddenToEnd: boolean;
  /** 술래가 모든 숨은 사람을 찾았는지 */
  allFound: boolean;
  /** seeking 이 진행된 시간 */
  seekElapsedMs: number;
  /** 판이 정상으로 끝났는지 (전부 찾음 / 시간 끝). 사람이 모자라 중단된 판은 false */
  completed: boolean;
}

/** 이 판에서 받을 도토리 (0 이면 보상 없음 — 서버는 DB 도 부르지 않는다) */
export function hideRewardFor(i: HideRewardInput, t: HideTimings = HIDE_TIMINGS): number {
  if (!i.participated) return 0;
  if (i.seekElapsedMs < t.minSeekMs) return 0;
  if (!(i.completed || i.seekElapsedMs >= t.seekMs / 2)) return 0;
  let acorns = HIDE_REWARD.participate;
  if (i.role === 'hider' && i.hiddenToEnd) acorns += HIDE_REWARD.survivor;
  if (i.role === 'seeker' && i.allFound) acorns += HIDE_REWARD.allFound;
  return acorns;
}

// ───────────── 시작·술래 정하기·단계 전이 ─────────────

export type HideStartCheck = { ok: true; solo: boolean } | { ok: false; reason: string };

/** 시작할 수 있는지: 2명 이상이면 누구든 / 혼자면 "혼자 놀기"(두리가 술래)만 */
export function hideStartCheck(participants: number, soloRequested: boolean): HideStartCheck {
  if (participants > HIDE_MAX_PLAYERS) return { ok: false, reason: '사람이 너무 많아요.' };
  if (participants >= HIDE_MIN_PLAYERS) return { ok: true, solo: false };
  if (participants === 1 && soloRequested) return { ok: true, solo: true };
  return { ok: false, reason: '친구가 한 명 더 오면 시작할 수 있어요. 혼자라면 "혼자 놀기"를 눌러 보세요.' };
}

/** 술래 정하기: 자원자가 있으면 그중 한 명, 없으면 참가자 중 한 명 (random: 0 이상 1 미만) */
export function pickHideSeeker(participants: readonly string[], volunteers: ReadonlySet<string>, random: () => number): string | null {
  if (participants.length === 0) return null;
  const pool = participants.filter((p) => volunteers.has(p));
  const from = pool.length > 0 ? pool : participants;
  return from[Math.min(from.length - 1, Math.floor(random() * from.length))];
}

export interface HideTick {
  phase: HidePhase;
  /** 지금 단계에 들어온 뒤 흐른 시간 */
  elapsedMs: number;
  /** 아직 숨어 있는 사람 수 */
  hidersLeft: number;
  /** 이 판에 남아 있는 참가자(술래 포함) 수 */
  participants: number;
  /** 시간 길이 (없으면 기본값) */
  timings?: HideTimings;
}

/** 시간·상황으로 다음 단계 (그대로면 같은 단계) */
export function nextHidePhase(t: HideTick): HidePhase {
  const tm = t.timings ?? HIDE_TIMINGS;
  switch (t.phase) {
    case 'lobby':
      return 'lobby';
    case 'counting':
      if (t.participants <= 1) return 'done';
      return t.elapsedMs >= tm.countMs ? 'seeking' : 'counting';
    case 'seeking':
      if (t.participants <= 1 || t.hidersLeft <= 0 || t.elapsedMs >= tm.seekMs) return 'done';
      return 'seeking';
    case 'done':
      return t.elapsedMs >= tm.doneMs ? 'lobby' : 'done';
  }
}

// ───────────── 누가 누구를 볼 수 있나 (정보 숨김의 규칙) ─────────────

export interface HideTarget {
  role: HideRole;
}

/**
 * 판 중(counting·seeking)에는 숨은 사람(아직 숨기 전인 사람 포함)이 본인 말고 누구에게도 보이지 않는다.
 * 술래와 구경꾼(발견된 사람)은 모두에게 보인다. 대기·결과 단계에서는 모두 서로 보인다.
 * 서버는 이 함수로 사람마다 StateView 를 정하고, 클라는 같은 함수로 미니맵 점을 정한다.
 */
export function canSeeInHide(phase: HidePhase, isSelf: boolean, target: HideTarget): boolean {
  if (isSelf) return true;
  if (phase === 'lobby' || phase === 'done') return true;
  return target.role !== 'hider';
}

// ───────────── 글 ─────────────

/** 찾았는데 없을 때: 모든 자리가 똑같은 글 (자리마다 다르면 거기 누가 있는지 새 버림) */
export const HIDE_MISS_TEXT = '여긴 없네~ 🍃';
export const HIDE_RULES_LINES: readonly string[] = [
  '술래가 하나, 둘, 셋… 세는 동안 나머지는 숨는 자리로 가서 E 를 눌러 숨어요. 🙈',
  '그다음 술래가 숲을 돌아다니며 숨는 자리 앞에서 E 를 눌러 찾아요. 🔍',
  '찾으면 "찾았다!" 하고 드러나요. 지거나 이기는 점수는 없고, 같이 노는 게 제일 중요해요!',
  '한 판 끝까지 함께하면 도토리를 조금 받아요. 하루에 여섯 판까지요. 🌰',
];

// ───────────── 서버 → 나 (역할별로 볼 수 있는 정보만) ─────────────

export interface HideParticipantInfo {
  sessionId: string;
  name: string;
  /** 술래를 해 보고 싶다고 손든 사람 */
  volunteer: boolean;
}

export interface HideStateEvent {
  /** 숲 안이 아니면 phase 'lobby' 가 아니라 이 이벤트 자체가 가지 않는다 */
  phase: HidePhase;
  /** 판 번호 (바뀌면 새 판) */
  round: number;
  /** 지금 단계가 끝날 때까지 남은 시간 (lobby 는 null) */
  remainingMs: number | null;
  /** 내 역할: 판 밖(대기)이면 null */
  role: HideRole | null;
  /** 술래 (사람이면 sessionId, 두리면 null + duriSeeker) */
  seekerSessionId: string | null;
  seekerName: string;
  duriSeeker: boolean;
  /** 아직 숨어 있는 사람 수 (누구인지·어디인지는 없다) */
  hiddenLeft: number;
  /** 나는 지금 숨어 있는지 (본인 정보) */
  hiding: boolean;
  /** 대기·결과 단계에서만: 참가자 목록 */
  participants: HideParticipantInfo[];
  /** 내가 술래를 하고 싶다고 손들었는지 */
  volunteer: boolean;
  /** 지금 시작할 수 있는지 (대기 단계) */
  canStart: boolean;
  canSolo: boolean;
}

export interface HideResultEvent {
  outcome: 'allFound' | 'timeUp' | 'abandoned';
  seekerName: string;
  /** 끝까지 숨은 사람 이름 */
  survivors: string[];
  /** 이번 판에 내가 받은 도토리 (0 이면 없음) */
  acorns: number;
  /** 처음 한 판이라 칭호를 받았는지 */
  first: boolean;
  /** 오늘 보상 한도를 채워서 보상이 없는지 */
  capped: boolean;
  /** 보상을 저장하지 못했는지 (잠시 뒤 다시 시도해도 안 됐을 때) */
  failed?: boolean;
}

export interface HideFoundEvent {
  /** 발견된 사람들 (이제 구경꾼이라 보인다) */
  foundSessionIds: string[];
  foundNames: string[];
  seekerName: string;
}

export interface HideMissEvent {
  text: string;
}

export interface HideDuriEvent {
  x: number;
  z: number;
  rotY: number;
  moving: boolean;
}
