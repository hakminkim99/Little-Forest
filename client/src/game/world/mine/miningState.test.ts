import { describe, expect, it } from 'vitest';
import { MINE_ACTION_MS } from '@little-forest/shared';
import { localMining, mineCrackState, newlyBroken, pruneBreaks, ROCK_BREAK_MS, startLocalMining, stopLocalMining } from './miningState';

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

  it('업데이트 25-B: 철 곡괭이로 캐는 시간이 짧으면 그 시간 안에 금 3개가 다 간다', () => {
    const short = MINE_ACTION_MS * 0.8;
    expect(mineCrackState(short - 1, short).stage).toBe(3);
    expect(mineCrackState(short - 1).stage).toBeLessThan(3);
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

describe('바위가 부서지는 연출 (업데이트 3-C)', () => {
  const rocks = new Set(['ore-0', 'ore-1', 'ore-2']);
  it('방금 사라진 광산 바위만 연출한다 (처음 받은 상태·광산 밖 장소·이미 사라져 있던 것은 제외)', () => {
    expect(newlyBroken(null, new Set(['ore-0']), rocks)).toEqual([]);
    expect(newlyBroken(new Set(['ore-0']), new Set(['ore-0', 'ore-1', 'flower-3']), rocks)).toEqual(['ore-1']);
    expect(newlyBroken(new Set(['ore-0', 'ore-1']), new Set(['ore-1']), rocks)).toEqual([]);
  });

  it('연출은 정해진 시간 뒤에 목록에서 빠지고, 바뀐 게 없으면 같은 배열을 돌려준다', () => {
    const list = [
      { spotId: 'ore-0', at: 1000 },
      { spotId: 'ore-1', at: 1500 },
    ];
    expect(pruneBreaks(list, 1000 + ROCK_BREAK_MS - 1)).toBe(list);
    expect(pruneBreaks(list, 1000 + ROCK_BREAK_MS).map((b) => b.spotId)).toEqual(['ore-1']);
    expect(pruneBreaks(list, 1500 + ROCK_BREAK_MS)).toEqual([]);
  });
});
