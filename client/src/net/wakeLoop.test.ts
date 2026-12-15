import { describe, expect, it } from 'vitest';
import { retryDelayMs, waitUntilAwake, type WakeStatus } from './wakeLoop';

/** 가짜 시계: sleep 하면 시간이 그만큼 흐른다 */
function fakeDeps(answers: boolean[], giveUpAfterMs = 150_000) {
  let t = 0;
  const statuses: WakeStatus[] = [];
  let pings = 0;
  return {
    statuses,
    get pings() {
      return pings;
    },
    deps: {
      ping: async () => answers[pings++] ?? false,
      sleep: async (ms: number) => {
        t += ms;
      },
      now: () => t,
      onStatus: (s: WakeStatus) => statuses.push(s),
      giveUpAfterMs,
      showWakingAfterMs: 60_000,
    },
  };
}

describe('잠든 서버 깨우기', () => {
  it('이미 깨어 있으면 한 번만 묻고 "깨우는 중"을 보여 주지 않는다', async () => {
    const f = fakeDeps([true]);
    expect(await waitUntilAwake(f.deps)).toBe(true);
    expect(f.pings).toBe(1);
    expect(f.statuses).toEqual(['checking', 'awake']);
  });

  it('잠들어 있으면 "깨우는 중"을 보여 주고, 깨어날 때까지 다시 묻는다', async () => {
    const f = fakeDeps([false, false, false, true]);
    expect(await waitUntilAwake(f.deps)).toBe(true);
    expect(f.pings).toBe(4);
    expect(f.statuses).toEqual(['checking', 'waking', 'awake']);
  });

  it('너무 오래 걸리면 포기하고 false', async () => {
    const f = fakeDeps([], 20_000);
    expect(await waitUntilAwake(f.deps)).toBe(false);
    expect(f.statuses.at(-1)).toBe('failed');
  });

  it('다시 묻는 간격은 1초부터 늘어나 4초를 넘지 않는다', () => {
    expect([0, 1, 2, 3, 10].map(retryDelayMs)).toEqual([1_000, 2_000, 3_000, 4_000, 4_000]);
  });
});
