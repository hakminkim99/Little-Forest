import { describe, expect, it } from 'vitest';
import { MINE_ACTION_MS } from '@little-forest/shared';
import { localMining, mineCrackState, startLocalMining, stopLocalMining } from './miningState';

describe('광석 캐기 화면 표시 (업데이트 3-B)', () => {
  it('곡괭이를 내리칠 때마다 금이 하나씩 늘어 3개까지, 내리친 직후에만 흔들린다', () => {
    const swing = MINE_ACTION_MS / 3;
    expect(mineCrackState(0)).toEqual({ stage: 0, jolt: 0 });
    expect(mineCrackState(swing * 0.7).stage).toBe(0);
    const firstHit = mineCrackState(swing * 0.72 + 10);
    expect(firstHit.stage).toBe(1);
    expect(firstHit.jolt).toBeGreaterThan(0.9);
    expect(mineCrackState(swing * 0.72 + 400).jolt).toBe(0);
    expect(mineCrackState(swing * 1.75).stage).toBe(2);
    expect(mineCrackState(swing * 2.75).stage).toBe(3);
    expect(mineCrackState(MINE_ACTION_MS + 800)).toEqual({ stage: 3, jolt: 0 });
    expect(mineCrackState(Number.NaN)).toEqual({ stage: 0, jolt: 0 });
  });

  it('같은 바위를 다시 눌러도 시작 시각은 그대로, 다른 바위면 새로 시작한다', () => {
    startLocalMining('ore-1', 100);
    startLocalMining('ore-1', 900);
    expect(localMining).toEqual({ spotId: 'ore-1', startedAt: 100 });
    startLocalMining('ore-2', 1000);
    expect(localMining).toEqual({ spotId: 'ore-2', startedAt: 1000 });
    stopLocalMining();
    expect(localMining.spotId).toBe('');
  });
});
