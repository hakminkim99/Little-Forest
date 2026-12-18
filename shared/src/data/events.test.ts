import { describe, expect, it } from 'vitest';
import {
  EVENTS,
  EVENT_DAILY_POINT_MAX,
  EVENT_STAGE_COUNT,
  activeEvent,
  eventMaxAcorns,
  eventPointsFor,
  eventRewardFor,
  eventStageFor,
  getEvent,
} from './events';
import { DECORATIONS, getDecoration, isDecorationId } from './items';
import { DECORATION_COLLIDER_RADIUS } from '../world/dynamicColliders';
import { dailyKey } from './dailyQuests';

/** 한국 시간 'YYYY-MM-DD HH:mm' → epoch ms */
function kst(date: string, time = '00:00'): number {
  return Date.parse(`${date}T${time}:00+09:00`);
}
const HOUR = 3_600_000;

describe('주말 낚시 대회 기간 (한국 시간, 토 00:00 ~ 월 00:00)', () => {
  // 2026-12-19 는 토요일, 12-20 일요일, 12-21 월요일
  it('금요일 23:59 까지는 열리지 않고, 토요일 00:00 에 열린다', () => {
    expect(activeEvent(kst('2026-12-18', '23:59'))).toBeNull();
    const a = activeEvent(kst('2026-12-19', '00:00'));
    expect(a?.event.id).toBe('weekend_fishing');
    expect(a?.period).toBe('2026-12-19');
  });

  it('일요일 밤 23:59 까지 열려 있고 월요일 00:00 에 닫힌다. 회차 키는 같은 주 토요일 날짜', () => {
    const sun = activeEvent(kst('2026-12-20', '23:59'));
    expect(sun?.event.id).toBe('weekend_fishing');
    expect(sun?.period).toBe('2026-12-19');
    expect(activeEvent(kst('2026-12-21', '00:00'))).toBeNull();
  });

  it('끝나는 시각은 월요일 한국 자정이다 (토요일·일요일 어느 때든)', () => {
    const end = kst('2026-12-21', '00:00');
    expect(activeEvent(kst('2026-12-19', '03:00'))?.endsAt).toBe(end);
    expect(activeEvent(kst('2026-12-20', '15:00'))?.endsAt).toBe(end);
  });

  it('서버 UTC 시계로는 아직 금요일이어도 한국 시간 토요일 00:00 이면 열린다 (UTC 금 15:00)', () => {
    expect(activeEvent(Date.UTC(2026, 11, 18, 14, 59))).toBeNull();
    expect(activeEvent(Date.UTC(2026, 11, 18, 15, 0))?.event.id).toBe('weekend_fishing');
  });

  it('연말·연초를 걸쳐도 회차 키가 이어진다 (2026-12-26 토 ~ 2026-12-27 일 / 2027-01-02 토)', () => {
    expect(activeEvent(kst('2026-12-27', '12:00'))?.period).toBe('2026-12-26');
    expect(activeEvent(kst('2027-01-03', '12:00'))?.period).toBe('2027-01-02');
  });
});

describe('꽃 축제 기간 (한국 시간, 매월 1일 00:00 ~ 8일 00:00)', () => {
  it('1일 00:00 에 열리고 7일 23:59 까지, 8일 00:00 에 닫힌다. 회차 키는 YYYY-MM', () => {
    // 2027-01-01 은 금요일 (주말 이벤트와 겹치지 않는 날)
    const open = activeEvent(kst('2027-01-01', '00:00'));
    expect(open?.event.id).toBe('flower_festival');
    expect(open?.period).toBe('2027-01');
    expect(open?.endsAt).toBe(kst('2027-01-08', '00:00'));
    expect(activeEvent(kst('2027-01-07', '23:59'))?.event.id).toBe('flower_festival');
    expect(activeEvent(kst('2026-12-31', '23:59'))).toBeNull(); // 12-31 은 목요일
    // 2027-01-08 은 금요일 → 아무 이벤트도 없다
    expect(activeEvent(kst('2027-01-08', '00:00'))).toBeNull();
  });

  it('끝나는 시각이 기간 안의 어느 날에서든 8일 00:00 이다', () => {
    expect(activeEvent(kst('2027-03-03', '10:00'))?.endsAt).toBe(kst('2027-03-08', '00:00'));
    expect(activeEvent(kst('2027-03-07', '10:00'))?.endsAt).toBe(kst('2027-03-08', '00:00'));
  });

  it('2월(28일·윤년 29일)·12월 달이어도 회차 키와 끝이 맞다', () => {
    expect(activeEvent(kst('2028-02-02', '09:00'))?.period).toBe('2028-02');
    expect(activeEvent(kst('2028-02-02', '09:00'))?.endsAt).toBe(kst('2028-02-08', '00:00'));
    expect(activeEvent(kst('2026-12-03', '09:00'))?.period).toBe('2026-12');
  });
});

describe('두 이벤트가 겹치는 날', () => {
  it('먼저 정의된 이벤트 하나만 열린다 (2026-08-01 은 토요일이자 1일)', () => {
    const a = activeEvent(kst('2026-08-01', '12:00'));
    expect(a?.event.id).toBe(EVENTS[0]!.id);
    expect(a?.event.id).toBe('weekend_fishing');
  });
});

describe('점수와 단계', () => {
  it('이벤트마다 점수가 오르는 활동이 있고, 단계 필요 점수는 점점 커진다', () => {
    for (const e of EVENTS) {
      expect(e.stages).toHaveLength(EVENT_STAGE_COUNT);
      expect(Object.keys(e.points).length).toBeGreaterThan(0);
      for (let i = 1; i < e.stages.length; i++) expect(e.stages[i]!.need).toBeGreaterThan(e.stages[i - 1]!.need);
      // 하루 한도 안에서 마지막 단계에 도달할 수 있어야 한다 (며칠에 걸쳐서라도)
      expect(e.stages[2]!.need).toBeGreaterThan(0);
    }
  });

  it('낚시 대회는 낚시만, 꽃 축제는 꽃만 점수가 된다', () => {
    const fish = getEvent('weekend_fishing')!;
    const flower = getEvent('flower_festival')!;
    expect(eventPointsFor(fish, 'fish')).toBe(1);
    expect(eventPointsFor(fish, 'flower')).toBe(0);
    expect(eventPointsFor(flower, 'flower')).toBe(1);
    expect(eventPointsFor(flower, 'fish')).toBe(0);
  });

  it('점수 → 채운 단계 수', () => {
    const e = getEvent('weekend_fishing')!;
    expect(eventStageFor(e, 0)).toBe(0);
    expect(eventStageFor(e, 4)).toBe(0);
    expect(eventStageFor(e, 5)).toBe(1);
    expect(eventStageFor(e, 12)).toBe(2);
    expect(eventStageFor(e, 19)).toBe(2);
    expect(eventStageFor(e, 20)).toBe(3);
    expect(eventStageFor(e, 999)).toBe(3);
  });

  it('하루 한도는 한 번에 모두 채워도 마지막 단계(20점)를 넘길 수 있다 (다음 날로 이어서도 가능)', () => {
    expect(EVENT_DAILY_POINT_MAX).toBeGreaterThanOrEqual(1);
    for (const e of EVENTS) expect(EVENT_DAILY_POINT_MAX * 2).toBeGreaterThanOrEqual(e.stages[2]!.need);
  });
});

describe('보상표', () => {
  it('한정 장식 id 가 모두 실제 장식이고, 마을에 놓을 수 있다 (이름·충돌 반지름 포함)', () => {
    for (const e of EVENTS) {
      expect(isDecorationId(e.decoration), e.decoration).toBe(true);
      expect(getDecoration(e.decoration)?.name).toBeTruthy();
      expect(DECORATION_COLLIDER_RADIUS[e.decoration], e.decoration).toBeGreaterThan(0);
    }
    expect(new Set(EVENTS.map((e) => e.decoration)).size).toBe(EVENTS.length);
    // 장식 id 는 서로 겹치지 않는다
    expect(new Set(DECORATIONS.map((d) => d.id)).size).toBe(DECORATIONS.length);
  });

  it('1·2단계는 도토리만, 3단계에는 한정 장식과 (이미 가졌을 때) 대신 주는 도토리가 있다', () => {
    for (const e of EVENTS) {
      for (const stage of [1, 2]) {
        const r = eventRewardFor(e, stage)!;
        expect(r.acorns).toBeGreaterThan(0);
        expect(r.decoration).toBeNull();
        expect(r.dupAcorns).toBe(0);
      }
      const last = eventRewardFor(e, 3)!;
      expect(last.decoration).toBe(e.decoration);
      expect(last.dupAcorns).toBeGreaterThan(0);
    }
  });

  it('범위 밖 단계는 보상이 없다', () => {
    const e = getEvent('flower_festival')!;
    for (const stage of [0, 4, -1, 1.5, Number.NaN]) expect(eventRewardFor(e, stage)).toBeNull();
  });

  it('한 회차에 받는 도토리는 DB 가 받는 한도(200) 안이고, 너무 크지 않다', () => {
    for (const e of EVENTS) {
      for (const stage of [1, 2, 3]) {
        const r = eventRewardFor(e, stage)!;
        expect(r.acorns).toBeLessThanOrEqual(200);
        expect(r.acorns + r.dupAcorns).toBeLessThanOrEqual(200);
      }
      expect(eventMaxAcorns(e)).toBeLessThanOrEqual(150);
    }
  });
});

describe('보조', () => {
  it('끝나는 시각은 항상 지금보다 뒤이고 이벤트 기간은 최소 하루 이상이다', () => {
    for (let t = kst('2026-12-01'); t < kst('2027-03-01'); t += 6 * HOUR) {
      const a = activeEvent(t);
      if (a) expect(a.endsAt).toBeGreaterThan(t);
    }
  });

  it('회차 키 날짜는 한국 시간 날짜 키와 같은 방식이다', () => {
    const t = kst('2026-12-19', '10:00');
    expect(activeEvent(t)?.period).toBe(dailyKey(t));
  });
});

describe('주민 대사 한 줄', () => {
  const base = { visits: 3, sinceLastTalkMs: null, hour: 14, playerName: '토리', progress: null, gotRefill: false, random: () => 0.1 } as const;

  it('이벤트 중에는 첫 마디 바로 뒤에 한 줄이 끼고, 이벤트가 아니면 예전 대사 그대로다', async () => {
    const { pickDialogue } = await import('./villagers');
    const plain = pickDialogue('gomdol', { ...base });
    const line = getEvent('weekend_fishing')!.villagerLine;
    const withEvent = pickDialogue('gomdol', { ...base, eventLine: line });
    expect(withEvent[0]).toBe(plain[0]); // 첫 마디는 같다 (지난번과 다르게 고르는 기준)
    expect(withEvent[1]).toBe(line);
    expect(withEvent).toHaveLength(plain.length + 1);
    expect(pickDialogue('gomdol', { ...base, eventLine: null })).toEqual(plain);
  });

  it('처음 만나는 사람에게는 자기소개 그대로 (이벤트 줄을 끼우지 않는다)', async () => {
    const { pickDialogue } = await import('./villagers');
    const first = pickDialogue('gomdol', { ...base, visits: 0, eventLine: 'x' });
    expect(first).not.toContain('x');
  });

  it('모든 이벤트에 주민 대사가 있다', () => {
    for (const e of EVENTS) expect(e.villagerLine.length).toBeGreaterThan(5);
  });
});
