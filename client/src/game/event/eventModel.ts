import {
  EVENT_DAILY_POINT_MAX,
  EVENT_STAGE_COUNT,
  eventStageFor,
  getDecoration,
  getEvent,
  type VillageEventDef,
  type VillageEventEvent,
  type VillageEventState,
} from '@little-forest/shared';

/**
 * 업데이트 21-B: 마을 이벤트 화면 계산 (순수 함수).
 * 서버가 보낸 상태(VILLAGE_EVENT)와 서버 시계로 안내 띠·단계 창에 보여 줄 값만 만든다.
 * 점수·단계·보상은 서버가 정한다 — 여기서 더하거나 바꾸지 않고, 받을 수 있는지도 서버가 한 번 더 확인한다.
 */

/** 서버가 보낸 값을 한 번 더 걸러 쓴다 (모르는 이벤트·이상한 숫자면 null) */
export function parseVillageEvent(raw: unknown): { state: VillageEventState | null; serverNow: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Partial<VillageEventEvent>;
  const serverNow = typeof e.serverNow === 'number' && Number.isFinite(e.serverNow) ? e.serverNow : Date.now();
  const s = e.event;
  if (s === null || s === undefined) return { state: null, serverNow };
  if (typeof s !== 'object' || typeof s.id !== 'string' || !getEvent(s.id)) return null;
  const int = (n: unknown, max: number) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
  if (typeof s.period !== 'string' || !Number.isFinite(s.endsAt)) return null;
  if (!int(s.points, 100000) || !int(s.dayPoints, 1000) || !int(s.claimedStage, EVENT_STAGE_COUNT)) return null;
  return { state: { id: s.id, period: s.period, endsAt: s.endsAt, points: s.points, dayPoints: s.dayPoints, claimedStage: s.claimedStage }, serverNow };
}

/** 남은 시간을 짧게: '2일 3시간' · '5시간 10분' · '12분' · '곧 끝나요' */
export function formatRemaining(ms: number): string {
  if (!(ms > 60_000)) return '곧 끝나요';
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return hours > 0 ? `${days}일 ${hours}시간` : `${days}일`;
  if (hours > 0) return mins > 0 ? `${hours}시간 ${mins}분` : `${hours}시간`;
  return `${mins}분`;
}

export type StageStatus = 'claimed' | 'claimable' | 'queued' | 'locked';

export interface StageView {
  stage: number;
  need: number;
  acorns: number;
  /** 3단계의 한정 장식 */
  decoration: { emoji: string; name: string } | null;
  /**
   * claimed: 받음 / claimable: 지금 받을 수 있음 / queued: 점수는 됐지만 앞 단계를 먼저 받아야 함 / locked: 점수가 모자람
   */
  status: StageStatus;
}

export interface EventView {
  event: VillageEventDef;
  points: number;
  /** 다음 단계에 필요한 점수 (모두 채웠으면 null) */
  nextNeed: number | null;
  /** 다음 단계까지의 진행 (0~1, 모두 채웠으면 1) */
  fraction: number;
  stages: StageView[];
  /** 지금 받을 수 있는 단계 (없으면 null) */
  claimableStage: number | null;
  remainingText: string;
  /** 오늘 올릴 수 있는 점수를 다 채웠다 */
  dailyFull: boolean;
  /** 안내 띠 한 줄 ("5/12점") */
  progressText: string;
}

/** nowServerMs: 서버 시계 기준 지금 (내 시계 + 서버와의 차이) */
export function eventView(state: VillageEventState | null, nowServerMs: number): EventView | null {
  if (!state) return null;
  const event = getEvent(state.id);
  if (!event) return null;
  if (nowServerMs >= state.endsAt) return null; // 끝난 이벤트는 서버의 닫힘 알림이 오기 전에도 숨긴다
  const reached = eventStageFor(event, state.points);
  const stages: StageView[] = event.stages.map((s, i) => {
    const stage = i + 1;
    const dec = stage === EVENT_STAGE_COUNT ? getDecoration(event.decoration) : undefined;
    let status: StageStatus;
    if (stage <= state.claimedStage) status = 'claimed';
    else if (stage > reached) status = 'locked';
    else if (stage === state.claimedStage + 1) status = 'claimable';
    else status = 'queued';
    return { stage, need: s.need, acorns: s.acorns, decoration: dec ? { emoji: dec.emoji, name: dec.name } : null, status };
  });
  const next = event.stages.find((s) => state.points < s.need) ?? null;
  const prevNeed = next ? ([0, ...event.stages.map((s) => s.need)][event.stages.indexOf(next)] ?? 0) : 0;
  const fraction = next ? Math.max(0, Math.min(1, (state.points - prevNeed) / (next.need - prevNeed))) : 1;
  const claimable = stages.find((s) => s.status === 'claimable');
  return {
    event,
    points: state.points,
    nextNeed: next ? next.need : null,
    fraction,
    stages,
    claimableStage: claimable ? claimable.stage : null,
    remainingText: formatRemaining(state.endsAt - nowServerMs),
    dailyFull: state.dayPoints >= EVENT_DAILY_POINT_MAX,
    progressText: next ? `${state.points}/${next.need}점` : `${state.points}점 · 모두 채웠어요!`,
  };
}
