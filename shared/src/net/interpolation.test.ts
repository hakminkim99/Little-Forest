import { describe, expect, it } from 'vitest';
import { INTERPOLATION_DELAY_MS, JitterTracker, MAX_INTERPOLATION_DELAY_MS } from './interpolation';

describe('JitterTracker', () => {
  it('고른 네트워크에서는 기본 지연을 유지한다', () => {
    const j = new JitterTracker(50);
    for (let i = 0; i < 100; i++) j.push(i * 50);
    expect(j.target).toBeCloseTo(INTERPOLATION_DELAY_MS, 0);
  });

  it('들쭉날쭉하면 지연을 늘리되 상한을 넘지 않는다', () => {
    const j = new JitterTracker(50);
    let t = 0;
    for (let i = 0; i < 200; i++) j.push((t += i % 2 ? 10 : 140));
    expect(j.target).toBeGreaterThan(INTERPOLATION_DELAY_MS + 50);
    expect(j.target).toBeLessThanOrEqual(MAX_INTERPOLATION_DELAY_MS);
    const k = new JitterTracker(50);
    t = 0;
    for (let i = 0; i < 200; i++) k.push((t += i % 2 ? 5 : 900));
    expect(k.target).toBe(MAX_INTERPOLATION_DELAY_MS);
  });

  it('현재 지연은 목표로 천천히 다가간다', () => {
    const j = new JitterTracker(50);
    let t = 0;
    for (let i = 0; i < 200; i++) j.push((t += i % 2 ? 10 : 140));
    const first = j.delay(1 / 60);
    expect(first).toBeLessThan(j.target);
    let d = first;
    for (let i = 0; i < 600; i++) d = j.delay(1 / 60);
    expect(d).toBeCloseTo(j.target, 0);
  });
});
