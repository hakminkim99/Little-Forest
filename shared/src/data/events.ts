/**
 * 업데이트 21-B: 마을 이벤트 (주기적, 서버 시계로 저절로 열림).
 *
 * - 기간은 모두 한국 시간(UTC+9, 하루 = 한국 자정) 기준 현실 날짜다. 게임 속 계절은 현실 24시간이라 쓰지 않는다.
 * - 이벤트 중 낚시·꽃 채집을 하면 점수가 쌓이고, 3단계 목표마다 도토리를 한 번씩 받는다. 마지막 단계에는 이벤트 한정 장식도 있다.
 * - 경쟁·랭킹·벌칙 없음. 이벤트가 아닐 때는 점수도 보상도 없다.
 * - 이 파일이 서버·클라이언트가 같이 쓰는 기준이다. 시각 판정과 보상 계산은 서버가 하고, 클라는 "몇 단계를 받을래요" 만 보낸다.
 * - 수치(점수·보상·한도)는 예시이며 여기 한 곳에서 바꾼다.
 */
import type { DecorationId } from './items';

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;

/** 이벤트 점수가 오르는 활동 */
export type EventActivity = 'fish' | 'flower';

export const EVENT_STAGE_COUNT = 3;
/** 하루에 이벤트 점수를 올릴 수 있는 최대 (끝없이 반복하는 것을 막는다) */
export const EVENT_DAILY_POINT_MAX = 30;

export interface EventStageDef {
  /** 이 단계를 받는 데 필요한 점수 */
  need: number;
  /** 이 단계 도토리 */
  acorns: number;
}

export interface VillageEventDef {
  id: string;
  name: string;
  emoji: string;
  /** 안내 띠·창에 보이는 한 줄 설명 */
  description: string;
  /** 활동 한 번에 오르는 점수 (여기 없는 활동은 점수 없음) */
  points: Readonly<Partial<Record<EventActivity, number>>>;
  /** 3단계 (필요 점수는 점점 커진다) */
  stages: readonly [EventStageDef, EventStageDef, EventStageDef];
  /** 마지막(3) 단계에 함께 받는 이벤트 한정 장식 */
  decoration: DecorationId;
  /** 이미 그 장식이 있을 때 장식 대신 더 받는 도토리 */
  dupAcorns: number;
  /** 주민이 이벤트 중에 하는 한 마디 */
  villagerLine: string;
  /** 지금이 이 이벤트 기간이면 { 회차 키, 끝나는 시각 } */
  window(nowMs: number): { period: string; endsAt: number } | null;
}

/** 한국 시간으로 옮긴 날짜 조각 (요일 0=일 … 6=토) */
function kst(nowMs: number) {
  const d = new Date(nowMs + KST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    date: d.getUTCDate(),
    day: d.getUTCDay(),
    /** 오늘 한국 자정의 epoch ms */
    midnight: Math.floor((nowMs + KST_OFFSET_MS) / DAY_MS) * DAY_MS - KST_OFFSET_MS,
  };
}

function dayKeyOf(midnightMs: number): string {
  return new Date(midnightMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export const EVENTS: readonly VillageEventDef[] = [
  {
    id: 'weekend_fishing',
    name: '주말 낚시 대회',
    emoji: '🎣',
    description: '주말 동안 물고기를 낚을 때마다 점수가 쌓여요. 목표를 채우면 선물이 있어요!',
    points: { fish: 1 },
    stages: [
      { need: 5, acorns: 15 },
      { need: 12, acorns: 25 },
      { need: 20, acorns: 40 },
    ],
    decoration: 'fishing_flag',
    dupAcorns: 30,
    villagerLine: '주말 낚시 대회가 열렸어요! 🎣 연못에서 물고기를 많이 낚아 봐요.',
    // 토요일 00:00 ~ 월요일 00:00 (한국 시간). 회차 키 = 그 주 토요일 날짜
    window(nowMs) {
      const t = kst(nowMs);
      if (t.day === 6) return { period: dayKeyOf(t.midnight), endsAt: t.midnight + 2 * DAY_MS };
      if (t.day === 0) return { period: dayKeyOf(t.midnight - DAY_MS), endsAt: t.midnight + DAY_MS };
      return null;
    },
  },
  {
    id: 'flower_festival',
    name: '꽃 축제',
    emoji: '🌸',
    description: '매달 첫 주에는 꽃 축제! 꽃을 따거나 거둘 때마다 점수가 쌓여요.',
    points: { flower: 1 },
    stages: [
      { need: 6, acorns: 15 },
      { need: 14, acorns: 25 },
      { need: 24, acorns: 40 },
    ],
    decoration: 'flower_arch',
    dupAcorns: 30,
    villagerLine: '꽃 축제가 열렸어요! 🌸 예쁜 꽃을 모아 봐요.',
    // 매달 1일 00:00 ~ 8일 00:00 (한국 시간). 회차 키 = 'YYYY-MM'
    window(nowMs) {
      const t = kst(nowMs);
      if (t.date > 7) return null;
      return { period: `${t.year}-${String(t.month).padStart(2, '0')}`, endsAt: t.midnight + (8 - t.date) * DAY_MS };
    },
  },
];

const EVENT_BY_ID: ReadonlyMap<string, VillageEventDef> = new Map(EVENTS.map((e) => [e.id, e]));

export function getEvent(id: string): VillageEventDef | undefined {
  return EVENT_BY_ID.get(id);
}

export interface ActiveEvent {
  event: VillageEventDef;
  /** 이번 회차 키 (점수·받은 단계는 회차마다 따로) */
  period: string;
  /** 끝나는 시각 (epoch ms) */
  endsAt: number;
}

/** 지금 열려 있는 이벤트 (없으면 null). 두 이벤트가 겹치면 먼저 정의된 것 하나만 연다. 서버 시계로만 판정한다 */
export function activeEvent(nowMs: number): ActiveEvent | null {
  for (const event of EVENTS) {
    const w = event.window(nowMs);
    if (w) return { event, period: w.period, endsAt: w.endsAt };
  }
  return null;
}

/** 이 활동으로 오르는 점수 (이 이벤트에 없는 활동이면 0) */
export function eventPointsFor(event: VillageEventDef, activity: EventActivity): number {
  return event.points[activity] ?? 0;
}

/** 점수로 채운 단계 수 (0~3) */
export function eventStageFor(event: VillageEventDef, points: number): number {
  let stage = 0;
  for (const s of event.stages) if (points >= s.need) stage += 1;
  return stage;
}

export interface EventReward {
  acorns: number;
  /** 3단계에서만: 받을 한정 장식 (이미 가졌으면 DB 가 dupAcorns 로 대체) */
  decoration: DecorationId | null;
  dupAcorns: number;
}

/** stage(1~3) 단계 보상. 범위 밖이면 null */
export function eventRewardFor(event: VillageEventDef, stage: number): EventReward | null {
  if (!Number.isInteger(stage) || stage < 1 || stage > EVENT_STAGE_COUNT) return null;
  const def = event.stages[stage - 1]!;
  return {
    acorns: def.acorns,
    decoration: stage === EVENT_STAGE_COUNT ? event.decoration : null,
    dupAcorns: stage === EVENT_STAGE_COUNT ? event.dupAcorns : 0,
  };
}

/** 한 회차에 받을 수 있는 도토리 최대 (장식을 이미 가졌을 때 포함) */
export function eventMaxAcorns(event: VillageEventDef): number {
  return event.stages.reduce((sum, s) => sum + s.acorns, 0) + event.dupAcorns;
}
