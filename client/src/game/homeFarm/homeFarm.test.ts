import { beforeEach, describe, expect, it } from 'vitest';
import { BALCONY_BUILD_COST, HOME_GROW_MS, buildHomeInterior, getHomeTemplate, type HomeFurniture } from '@little-forest/shared';
import { balconyDoorView, decoView, homePlotView, remainingText } from './homeFarmModel';
import { parseHomeFarm, useHomeFarmStore } from './homeFarmStore';

const SPACE = 'home:11111111-1111-4111-8111-111111111111';
const t0 = 1_000_000;
const plot = (waterCount: number, wateredAt = t0, cropId = 'sunflower') => ({ plotId: 'hp-0', seedId: 'flower_seed', cropId, waterCount, wateredAt });

describe('업데이트 22-B: 제철 칸', () => {
  it('제철에 심은 칸은 절반 시간에 다 자라고, 이름표에 🌸. 서버가 보낸 inSeason 은 그대로 받는다', () => {
    const veg = { plotId: 'hp-0', seedId: 'carrot_seed', cropId: 'carrot', waterCount: 2, wateredAt: t0, inSeason: true };
    expect(homePlotView(veg, t0 + HOME_GROW_MS / 2, true).action).toBe('harvest');
    expect(homePlotView({ ...veg, inSeason: false }, t0 + HOME_GROW_MS / 2, true).action).toBe('look');
    expect(homePlotView(veg, t0 + HOME_GROW_MS / 2, true).tag).toBe('🌸 당근 · 당근 다 자랐어요');
    const parsed = parseHomeFarm({ space: SPACE, balconyBuilt: true, plots: [veg, { ...veg, plotId: 'hp-1', inSeason: 'yes' }], serverNow: t0 });
    expect(parsed?.plots[0].inSeason).toBe(true);
    expect(parsed?.plots[1].inSeason).toBeUndefined();
  });
});

describe('업데이트 20-B: 비료 버튼', () => {
  it('가방에 비료가 있고 자라는 중이며 아직 안 준 칸에서만 "비료 주기" (남은 시간 → 절반)', () => {
    const v = homePlotView(plot(2), t0 + 60_000, true, '나', true, true);
    expect(v.action).toBe('fertilize');
    expect(v.label).toContain('🌿 비료 주기');
    expect(v.label).toContain('9분');
    expect(v.label).toContain('4분 30초');
  });

  it('비료가 없거나 이미 줬거나 다 자랐거나 물이 필요하면 비료 버튼이 없다. 손님에게도 없다', () => {
    expect(homePlotView(plot(2), t0 + 60_000, true, '나', true, false).action).toBe('look');
    expect(homePlotView({ ...plot(2), fertilized: true }, t0 + 60_000, true, '나', true, true).action).toBe('look');
    expect(homePlotView(plot(2), t0 + HOME_GROW_MS, true, '나', true, true).action).toBe('harvest');
    expect(homePlotView(plot(0, 0), t0, true, '나', true, true).action).toBe('water');
    expect(homePlotView(plot(1), t0 + HOME_GROW_MS, true, '나', true, true).action).toBe('water');
    expect(homePlotView(plot(2), t0 + 60_000, false, '여우', true, true)).toMatchObject({ action: 'look', label: '' });
  });

  it('서버가 보낸 칸의 fertilized 는 그대로 받는다 (아니면 버린다)', () => {
    const parsed = parseHomeFarm({
      space: SPACE,
      balconyBuilt: true,
      serverNow: 5,
      plots: [{ ...plot(2), fertilized: true }, { ...plot(1), plotId: 'hp-1', fertilized: 'yes' }],
    });
    expect(parsed?.plots[0]).toMatchObject({ plotId: 'hp-0', fertilized: true });
    expect(parsed?.plots[1].fertilized).toBeUndefined();
  });
});

describe('칸 단계 표시', () => {
  it('빈 칸: 주인은 심기, 손님은 이름표만', () => {
    expect(homePlotView(null, t0, true)).toMatchObject({ action: 'plant', label: '🌱 심기' });
    expect(homePlotView(null, t0, true, '나', false).label).toBe('빈 칸 살펴보기');
    expect(homePlotView(null, t0, false, '토끼')).toMatchObject({ action: 'look', label: '', tag: '토끼네 밭 · 비어 있어요' });
  });

  it('주인: 물이 필요하면 물 주기, 자라는 중이면 남은 시간, 다 자라면 거두기', () => {
    expect(homePlotView(plot(0, 0), t0, true).action).toBe('water');
    const growing = homePlotView(plot(1), t0 + 1000, true);
    expect(growing.action).toBe('look');
    expect(growing.label).toContain('자라는 중');
    expect(homePlotView(plot(1), t0 + HOME_GROW_MS, true).action).toBe('water');
    expect(homePlotView(plot(2), t0 + HOME_GROW_MS - 1, true).action).toBe('look');
    expect(homePlotView(plot(2), t0 + HOME_GROW_MS, true)).toMatchObject({ action: 'harvest', label: '🧺 거두기' });
  });

  it('손님: 단계와 상관없이 버튼 없이 "○○네 밭 · 자라는 중" 이름표만', () => {
    const v = homePlotView(plot(2), t0 + 1000, false, '여우');
    expect(v.action).toBe('look');
    expect(v.label).toBe('');
    expect(v.tag).toBe('여우네 밭 · 자라는 중 · 9분 59초');
    expect(homePlotView(plot(2), t0 + HOME_GROW_MS, false, '여우').action).toBe('look');
  });

  it('남은 시간 문구', () => {
    expect(remainingText(0)).toBe('곧');
    expect(remainingText(45_000)).toBe('45초');
    expect(remainingText(120_000)).toBe('2분');
    expect(remainingText(80_000)).toBe('1분 20초');
  });

  it('유리문: 주인에게만 공사 버튼, 손님에게는 없고, 만든 뒤에는 열림', () => {
    expect(balconyDoorView(false, true)).toEqual({ kind: 'closed-owner', label: `🔨 발코니 만들기 (🌰 ${BALCONY_BUILD_COST})` });
    expect(balconyDoorView(false, false)).toEqual({ kind: 'closed-guest' });
    expect(balconyDoorView(true, true)).toEqual({ kind: 'open' });
    expect(balconyDoorView(true, false)).toEqual({ kind: 'open' });
  });

  it('발코니가 없는 집은 문이 닫힌 벽, 있는 집은 열린다', () => {
    const rows: HomeFurniture[] = getHomeTemplate('cozy-basic')!.furniture.map((f, i) => ({ ...f, id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, variant: null }));
    const base = { homeId: '11111111-1111-4111-8111-111111111111', template: 'cozy-basic', revision: 0, furniture: rows };
    const closed = buildHomeInterior({ ...base });
    const open = buildHomeInterior({ ...base, balconyBuilt: true });
    expect(closed.ok && closed.interior.balcony).toBeFalsy();
    expect(open.ok && open.interior.balcony).toBe(true);
  });
});

describe('밭 상태 받기', () => {
  beforeEach(() => useHomeFarmStore.getState().reset());

  it('올바른 값만 받는다 (이상한 칸·공간은 버림)', () => {
    expect(parseHomeFarm(null)).toBeNull();
    expect(parseHomeFarm({ space: '', plots: [] })).toBeNull();
    const ok = parseHomeFarm({ space: SPACE, balconyBuilt: true, serverNow: 5, plots: [plot(1), { ...plot(1), plotId: 'plot-0' }, { ...plot(7), plotId: 'hp-1' }] });
    expect(ok?.plots.map((p) => p.plotId)).toEqual(['hp-0']);
  });

  it('받으면 저장하고, reset 하면 비운다', () => {
    expect(useHomeFarmStore.getState().receive({ space: SPACE, balconyBuilt: true, plotCount: 6, fence: 'cream', items: [], help: false, plots: [plot(0, 0)], serverNow: Date.now() - 500 })).toBe(true);
    const s = useHomeFarmStore.getState();
    expect(s.space).toBe(SPACE);
    expect(s.balconyBuilt).toBe(true);
    expect(s.plots).toHaveLength(1);
    expect(s.clockOffset).toBeGreaterThanOrEqual(400);
    s.reset();
    expect(useHomeFarmStore.getState().plots).toEqual([]);
  });
});

describe('업데이트 21-A: 꾸미기·늘리기·친구 물 주기', () => {
  beforeEach(() => useHomeFarmStore.getState().reset());

  it('새 값(칸 수·울타리 색·가구·허용)을 받고, 이상한 값은 기본값으로 바꾼다', () => {
    const ok = parseHomeFarm({ space: SPACE, balconyBuilt: true, serverNow: 5, plots: [], plotCount: 8, fence: 'mint', help: true, items: [{ slot: 2, kind: 'pot' }, { slot: 2, kind: 'lantern' }, { slot: 9, kind: 'pot' }, { slot: 1, kind: 'rocket' }] });
    expect(ok).toMatchObject({ plotCount: 8, fence: 'mint', help: true, items: [{ slot: 2, kind: 'pot' }] });
    const bad = parseHomeFarm({ space: SPACE, balconyBuilt: true, serverNow: 5, plots: [], plotCount: 7, fence: 'neon', items: 'x' });
    expect(bad).toMatchObject({ plotCount: 6, fence: 'cream', help: false, items: [] });
    // 옛 서버처럼 새 키가 아예 없어도 괜찮다
    expect(parseHomeFarm({ space: SPACE, balconyBuilt: true, serverNow: 5, plots: [] })).toMatchObject({ plotCount: 6, fence: 'cream', items: [] });
  });

  it('스토어에 저장하고 reset 하면 기본값으로 돌아간다', () => {
    useHomeFarmStore.getState().receive({ space: SPACE, balconyBuilt: true, plotCount: 10, fence: 'wood', items: [{ slot: 0, kind: 'table' }], help: true, plots: [], serverNow: Date.now() });
    const s = useHomeFarmStore.getState();
    expect(s).toMatchObject({ plotCount: 10, fence: 'wood', help: true });
    expect(s.items).toEqual([{ slot: 0, kind: 'table' }]);
    s.setDecoOpen(true);
    expect(useHomeFarmStore.getState().decoOpen).toBe(true);
    s.reset();
    expect(useHomeFarmStore.getState()).toMatchObject({ plotCount: 6, fence: 'cream', help: false, decoOpen: false });
  });

  it('손님은 허용된 집에서 물이 필요한 칸에만 "도와주기", 나머지는 구경만. 주인은 그대로', () => {
    expect(homePlotView(plot(0), t0, false, '친구', true, false, true)).toMatchObject({ action: 'help' });
    expect(homePlotView(plot(0), t0, false, '친구', true, false, true).label).toContain('🌰 +2');
    expect(homePlotView(plot(0), t0, false, '친구', true, false, false).action).toBe('look');
    // 자라는 중·다 자란 칸·빈 칸은 도울 일이 없다
    expect(homePlotView(plot(2), t0 + 1000, false, '친구', true, false, true).action).toBe('look');
    expect(homePlotView(plot(2), t0 + HOME_GROW_MS + 1, false, '친구', true, false, true).action).toBe('look');
    expect(homePlotView(null, t0, false, '친구', true, false, true).action).toBe('look');
    expect(homePlotView(plot(0), t0, true, '나', true, false, true).action).toBe('water');
  });
});

describe('업데이트 21-A: 꾸미기 창 모델', () => {
  const farm = { fence: 'mint', items: [{ slot: 1, kind: 'pot' }], plotCount: 6, help: false };

  it('울타리 색·가구 자리·살 수 있는 가구·다음 늘리기를 보여 준다', () => {
    const v = decoView(farm, 100);
    expect(v.fences).toHaveLength(6);
    expect(v.fences.filter((f) => f.selected).map((f) => f.id)).toEqual(['mint']);
    expect(v.slots).toHaveLength(6);
    expect(v.slots[1].item).toMatchObject({ kind: 'pot', name: '화분' });
    expect(v.slots[0].item).toBeNull();
    expect(v.shop.every((g) => g.affordable)).toBe(true);
    expect(v.expand).toMatchObject({ count: 8, cost: 150, affordable: false });
    expect(v.expand!.label).toContain('8칸');
  });

  it('도토리가 모자라면 못 사는 것으로 표시하고, 다 늘렸으면 늘리기가 없다', () => {
    const poor = decoView(farm, 10);
    expect(poor.shop.every((g) => !g.affordable)).toBe(true);
    expect(decoView({ ...farm, plotCount: 10 }, 9999).expand).toBeNull();
    expect(decoView({ ...farm, plotCount: 8 }, 9999).expand).toMatchObject({ count: 10, affordable: true });
    // 내 도토리를 아직 모르면 서버가 판단하게 누를 수 있다
    expect(decoView(farm, null).shop.every((g) => g.affordable)).toBe(true);
  });
});
