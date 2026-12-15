import { describe, expect, it } from 'vitest';
import { CHOP_ACTION_MS, CHOP_SWINGS, GATHER_SPOTS } from '@little-forest/shared';
import { CHOP_HIT_AT, CHOP_SWING_MS, chopHitState, chopTargetOf, setChoppingTrees, useChoppingStore } from './chopState';

describe('나무 베기 연출 (업데이트 7+)', () => {
  it('베는 시간 동안 도끼가 CHOP_SWINGS 번 닿고, 닿은 직후에만 흔들린다', () => {
    expect(CHOP_ACTION_MS).toBe(4000);
    expect(CHOP_SWINGS).toBe(4);
    expect(chopHitState(0)).toEqual({ hits: 0, jolt: 0 });
    expect(chopHitState(-5)).toEqual({ hits: 0, jolt: 0 });
    const first = CHOP_SWING_MS * CHOP_HIT_AT;
    expect(chopHitState(first - 1).hits).toBe(0);
    expect(chopHitState(first + 1)).toMatchObject({ hits: 1 });
    expect(chopHitState(first + 1).jolt).toBeGreaterThan(0.9);
    expect(chopHitState(first + 400).jolt).toBe(0);
    // 마지막 도끼질은 베는 시간 안에 닿는다
    expect(chopHitState(CHOP_ACTION_MS - 1).hits).toBe(CHOP_SWINGS);
    expect(chopHitState(CHOP_ACTION_MS + 5000)).toEqual({ hits: CHOP_SWINGS, jolt: 0 });
  });

  it('도끼질하는 자리에서 손이 닿는 가장 가까운 나무를 고른다. 마을 밖이나 먼 곳은 없음', () => {
    const tree = GATHER_SPOTS.find((s) => s.kind === 'chopTree')!;
    expect(chopTargetOf(tree.x + 0.3, tree.z, '')).toBe(tree.id);
    expect(chopTargetOf(tree.x + 0.5, tree.z, 'house-sky')).toBe('');
    expect(chopTargetOf(9999, 9999, '')).toBe('');
  });

  it('베고 있는 나무 목록은 실제로 바뀔 때만 갱신된다', () => {
    setChoppingTrees(['b', '', 'a', 'b']);
    expect(useChoppingStore.getState().key).toBe('a,b');
    const before = useChoppingStore.getState();
    setChoppingTrees(['a', 'b']);
    expect(useChoppingStore.getState()).toBe(before);
    setChoppingTrees([]);
    expect(useChoppingStore.getState().key).toBe('');
  });
});
