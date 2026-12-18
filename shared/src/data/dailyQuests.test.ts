import { describe, expect, it } from 'vitest';
import {
  DAILY_BOARD_SIZE,
  DAILY_BOARD_VILLAGER_IDS,
  DAILY_TEMPLATES,
  dailyCountedDone,
  dailyKey,
  dailyLines,
  dailyResetAt,
  getDailyTemplate,
  msUntilDailyReset,
  pickDailyBoard,
  previousDayKey,
} from './dailyQuests';
import { isCollectibleId } from './items';
import { isMonsterKind } from './monsters';
import { getVillager } from './villagers';

const VILLAGE = '11111111-2222-3333-4444-555555555555';
const days = (start: string, count: number) => {
  const out: string[] = [];
  let d = start;
  for (let i = 0; i < count; i++) {
    out.push(d);
    d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  }
  return out;
};

describe('오늘의 부탁 — 하루 계산 (한국 시간)', () => {
  it('UTC 14:59 는 아직 그날, 15:00 부터 한국 날짜가 다음 날', () => {
    expect(dailyKey(Date.parse('2026-12-14T14:59:59Z'))).toBe('2026-12-14');
    expect(dailyKey(Date.parse('2026-12-14T15:00:00Z'))).toBe('2026-12-15');
  });

  it('다음 초기화까지 남은 시간', () => {
    expect(msUntilDailyReset(Date.parse('2026-12-14T15:00:00Z'))).toBe(86_400_000);
    expect(msUntilDailyReset(Date.parse('2026-12-14T11:48:00Z'))).toBe((3 * 60 + 12) * 60_000);
    const now = Date.parse('2026-12-14T03:00:00Z');
    expect(dailyKey(dailyResetAt(now))).toBe('2026-12-15');
    expect(dailyKey(dailyResetAt(now) - 1)).toBe('2026-12-14');
  });

  it('하루 전 날짜 (달·해 넘김)', () => {
    expect(previousDayKey('2026-12-15')).toBe('2026-12-14');
    expect(previousDayKey('2027-01-01')).toBe('2026-12-31');
    expect(previousDayKey('2027-03-01')).toBe('2027-02-28');
  });
});

describe('오늘의 부탁 — 템플릿', () => {
  it('16개 이상, id 겹치지 않음, 목표·보상 범위', () => {
    expect(DAILY_TEMPLATES.length).toBeGreaterThanOrEqual(16);
    expect(new Set(DAILY_TEMPLATES.map((t) => t.id)).size).toBe(DAILY_TEMPLATES.length);
    for (const t of DAILY_TEMPLATES) {
      expect(t.objectives.length, t.id).toBeGreaterThan(0);
      expect(new Set(t.objectives.map((o) => o.id)).size, t.id).toBe(t.objectives.length);
      for (const o of t.objectives) {
        expect(o.id, t.id).toMatch(/^[a-z_]{1,40}$/);
        expect(o.target).toBeGreaterThanOrEqual(1);
        expect(o.target).toBeLessThanOrEqual(99);
      }
      expect(t.rewardCurrency).toBeGreaterThan(0);
      expect(t.rewardCoins).toBeGreaterThan(0);
      expect(t.intro.length).toBeGreaterThan(0);
    }
  });

  it('목표의 아이템은 실제 아이템, hunt 는 실제 몬스터 종류', () => {
    for (const t of DAILY_TEMPLATES) {
      for (const o of t.objectives) {
        if (o.itemId === null) {
          expect(['sell', 'fish', 'wish', 'hunt'], `${t.id}.${o.id}`).toContain(o.event);
        } else if (o.event === 'hunt') {
          expect(isMonsterKind(o.itemId), `${t.id}.${o.id}`).toBe(true);
        } else {
          expect(isCollectibleId(o.itemId), `${t.id}.${o.id}`).toBe(true);
        }
      }
    }
  });

  it('어울리는 주민은 실제 주민이고, 모든 주민에게 어울리는 부탁이 하나 이상', () => {
    for (const t of DAILY_TEMPLATES) for (const v of t.villagers) expect(getVillager(v), t.id).toBeTruthy();
    for (const v of DAILY_BOARD_VILLAGER_IDS) expect(DAILY_TEMPLATES.some((t) => t.villagers.includes(v)), v).toBe(true);
  });

  it('주민별 대사 덮어쓰기', () => {
    const t = getDailyTemplate('d_peach_deliver')!;
    expect(dailyLines(t, 'lulu').intro).toBe(t.intro);
    expect(dailyLines(t, 'momo').intro).not.toBe(t.intro);
    expect(dailyLines(t, 'momo').intro[0]).toContain('님');
  });

  it('deliver 목표는 세지 않고 나머지 목표만 본다', () => {
    expect(dailyCountedDone(getDailyTemplate('d_apple_deliver')!, {})).toBe(true);
    expect(dailyCountedDone(getDailyTemplate('d_cosmos_tulip')!, { cosmos: 2, tulip: 1 })).toBe(false);
    expect(dailyCountedDone(getDailyTemplate('d_cosmos_tulip')!, { cosmos: 2, tulip: 2 })).toBe(true);
  });
});

describe('오늘의 부탁 — 게시판', () => {
  it('같은 마을·같은 날 → 같은 결과', () => {
    expect(pickDailyBoard(VILLAGE, '2026-12-15')).toEqual(pickDailyBoard(VILLAGE, '2026-12-15'));
  });

  it('하루 4명, 서로 다른 주민, 서로 다른 부탁', () => {
    for (const day of days('2026-12-01', 60)) {
      const b = pickDailyBoard(VILLAGE, day);
      expect(b).toHaveLength(DAILY_BOARD_SIZE);
      expect(new Set(b.map((s) => s.villagerId)).size).toBe(DAILY_BOARD_SIZE);
      expect(new Set(b.map((s) => s.templateId)).size).toBe(DAILY_BOARD_SIZE);
      for (const s of b) expect(getDailyTemplate(s.templateId)).toBeTruthy();
    }
  });

  it('어제 부탁한 주민은 오늘 쉰다', () => {
    for (const day of days('2026-12-01', 60)) {
      const today = new Set(pickDailyBoard(VILLAGE, day).map((s) => s.villagerId));
      for (const s of pickDailyBoard(VILLAGE, previousDayKey(day))) expect(today.has(s.villagerId), day).toBe(false);
    }
  });

  it('날마다 바뀌고, 30일 동안 모든 주민이 한 번 이상 나온다', () => {
    const list = days('2026-12-01', 30).map((d) => pickDailyBoard(VILLAGE, d));
    for (let i = 1; i < list.length; i++) expect(list[i]).not.toEqual(list[i - 1]);
    const seen = new Set(list.flatMap((b) => b.map((s) => s.villagerId)));
    expect([...seen].sort()).toEqual([...DAILY_BOARD_VILLAGER_IDS].sort());
    expect(seen.has('duri' as never)).toBe(false);
  });

  it('대부분은 그 주민에게 어울리는 부탁', () => {
    const slots = days('2026-12-01', 60).flatMap((d) => pickDailyBoard(VILLAGE, d));
    const fitting = slots.filter((s) => getDailyTemplate(s.templateId)!.villagers.includes(s.villagerId));
    expect(fitting.length / slots.length).toBeGreaterThan(0.9);
  });

  it('마을이 다르면 게시판도 다를 수 있다, 틀린 날짜는 빈 게시판', () => {
    const a = days('2026-12-01', 10).map((d) => JSON.stringify(pickDailyBoard(VILLAGE, d)));
    const b = days('2026-12-01', 10).map((d) => JSON.stringify(pickDailyBoard('other-village', d)));
    expect(a).not.toEqual(b);
    expect(pickDailyBoard(VILLAGE, 'not-a-day')).toEqual([]);
  });
});
