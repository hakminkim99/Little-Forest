import { describe, expect, it } from 'vitest';
import { HOME_ORIGIN } from './personalHome';
import { isOnBalcony, BALCONY_DOOR_FRONT, BALCONY_FENCE_COLORS, BALCONY_ITEMS, BALCONY_SLOTS, BALCONY_SLOT_COUNT, getBalconyItem, isBalconyFenceId, isBalconyItemKind, isBalconySlot } from './balcony';
import { HOME_EXPAND_COSTS, HOME_HELP_DAILY_MAX, HOME_HELP_REWARD, HOME_HELP_REWARD_DAILY_MAX, HOME_PLOTS, HOME_PLOT_ID_PATTERN, HOME_PLOT_MAX, HOME_PLOT_STAGES, homePlotPoint, isHomePlotUnlocked, nearestHomePlot, nextHomePlotStage, unlockedHomePlots } from '../data/homeFarm';

describe('발코니 꾸미기 규칙 (업데이트 21-A)', () => {
  it('울타리 색은 6가지, id 가 겹치지 않고 모두 올바른 색', () => {
    expect(BALCONY_FENCE_COLORS).toHaveLength(6);
    expect(new Set(BALCONY_FENCE_COLORS.map((c) => c.id)).size).toBe(6);
    for (const c of BALCONY_FENCE_COLORS) expect(c.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(isBalconyFenceId('mint')).toBe(true);
    expect(isBalconyFenceId('neon')).toBe(false);
    expect(isBalconyFenceId(5)).toBe(false);
  });

  it('가구는 저렴하다 (모두 40 도토리 이하) — 한 종류·한 자리에 하나씩', () => {
    expect(BALCONY_ITEMS.length).toBeGreaterThanOrEqual(4);
    for (const i of BALCONY_ITEMS) {
      expect(i.price).toBeGreaterThan(0);
      expect(i.price).toBeLessThanOrEqual(40);
    }
    expect(isBalconyItemKind('pot')).toBe(true);
    expect(isBalconyItemKind('rocket')).toBe(false);
    expect(getBalconyItem('chair')?.name).toBe('작은 의자');
    expect(getBalconyItem('nope')).toBeNull();
  });

  it('가구 자리 6곳은 모두 발코니 안이고 밭 칸·유리문 앞과 겹치지 않는다', () => {
    expect(BALCONY_SLOT_COUNT).toBe(6);
    expect(isBalconySlot(0)).toBe(true);
    expect(isBalconySlot(6)).toBe(false);
    expect(isBalconySlot(1.5)).toBe(false);
    for (const s of BALCONY_SLOTS) {
      expect(isOnBalcony(HOME_ORIGIN, HOME_ORIGIN.x + s.lx, HOME_ORIGIN.z + s.lz)).toBe(true);
      for (const p of HOME_PLOTS) expect(Math.hypot(s.lx - p.lx, s.lz - p.lz)).toBeGreaterThan(0.55);
      expect(Math.hypot(s.lx - BALCONY_DOOR_FRONT.x, s.lz - BALCONY_DOOR_FRONT.z)).toBeGreaterThan(1.5);
    }
  });
});

describe('밭 늘리기 규칙 (업데이트 21-A)', () => {
  it('6 → 8 → 10, 값은 한 곳 표, 더는 없음', () => {
    expect(HOME_PLOT_STAGES).toEqual([6, 8, 10]);
    expect(HOME_PLOT_MAX).toBe(10);
    expect(HOME_PLOTS).toHaveLength(10);
    expect(nextHomePlotStage(6)).toEqual({ count: 8, cost: HOME_EXPAND_COSTS[0] });
    expect(nextHomePlotStage(8)).toEqual({ count: 10, cost: HOME_EXPAND_COSTS[1] });
    expect(nextHomePlotStage(10)).toBeNull();
    expect(nextHomePlotStage(7)).toBeNull();
  });
  it('열린 칸은 앞에서부터, 닫힌 칸은 가까이 가도 대상이 아니다', () => {
    expect(unlockedHomePlots(6).map((p) => p.id)).toEqual(['hp-0', 'hp-1', 'hp-2', 'hp-3', 'hp-4', 'hp-5']);
    expect(isHomePlotUnlocked('hp-5', 6)).toBe(true);
    expect(isHomePlotUnlocked('hp-6', 6)).toBe(false);
    expect(isHomePlotUnlocked('hp-9', 10)).toBe(true);
    const w = homePlotPoint(HOME_PLOTS[6]);
    expect(nearestHomePlot(w.x, w.z, 1, HOME_ORIGIN, 6)).toBeNull();
    expect(nearestHomePlot(w.x, w.z, 1, HOME_ORIGIN, 8)?.id).toBe('hp-6');
  });
  it('칸 id 모양과 DB 규칙(hp-0~hp-9)이 같다', () => {
    for (const p of HOME_PLOTS) expect(HOME_PLOT_ID_PATTERN.test(p.id)).toBe(true);
    expect(HOME_PLOT_ID_PATTERN.test('hp-10')).toBe(false);
  });
});

describe('친구 대신 물 주기 값', () => {
  it('보상은 한도 안에서 소액 (하루 5번 × 2 = 10)', () => {
    expect(HOME_HELP_DAILY_MAX * HOME_HELP_REWARD).toBe(HOME_HELP_REWARD_DAILY_MAX);
    expect(HOME_HELP_REWARD).toBeLessThanOrEqual(5);
  });
});
