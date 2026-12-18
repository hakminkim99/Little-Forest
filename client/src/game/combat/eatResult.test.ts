import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./combatFx', () => ({ showEatSparkle: vi.fn() }));
const toast = vi.fn();
vi.mock('../../social/socialStore', () => ({ useSocialStore: { getState: () => ({ toast }) } }));

const { receiveEatResult } = await import('./eatResult');
const { useCombatStore } = await import('./combatStore');
const { showEatSparkle } = await import('./combatFx');

beforeEach(() => {
  toast.mockClear();
  vi.mocked(showEatSparkle).mockClear();
  useCombatStore.setState({ buffUntil: null });
});

describe('업데이트 20-B: 숫돌 남은 시간 (서버가 알려 준 값만)', () => {
  it('숫돌 결과는 남은 시간을 저장하고 먹는 반짝임은 없다', () => {
    receiveEatResult({ ok: true, requestId: 'r', itemId: 'whetstone', hp: 100, mp: 40, gainedHp: 0, gainedMp: 0, buffMs: 600_000, message: '슥삭' }, 1000);
    expect(useCombatStore.getState().buffUntil).toBe(601_000);
    expect(showEatSparkle).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith('슥삭');
  });

  it('물약 같은 먹는 결과는 반짝이고 숫돌 시간은 건드리지 않는다', () => {
    useCombatStore.setState({ buffUntil: 5000 });
    receiveEatResult({ ok: true, requestId: 'r', itemId: 'potion_hp', hp: 90, mp: 40, gainedHp: 30, gainedMp: 0, message: '냠' }, 1000);
    expect(showEatSparkle).toHaveBeenCalledWith(30, 0, 1000);
    expect(useCombatStore.getState().buffUntil).toBe(5000);
  });

  it('실패하면 안내만 (시간은 그대로)', () => {
    receiveEatResult({ ok: false, requestId: 'r', itemId: 'whetstone', code: 'buffed', message: '이미 날이 서 있어요' }, 1000);
    expect(toast).toHaveBeenCalledWith('이미 날이 서 있어요', 'warn');
    expect(useCombatStore.getState().buffUntil).toBeNull();
  });
});
