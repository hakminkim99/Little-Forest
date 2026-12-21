import { describe, expect, it } from 'vitest';
import { buildQualityLevels, smoothLevel } from './qualityLevels';
import { QUALITY_TUNING, QualityController } from './qualityController';
import type { QualityMode } from './qualityLevels';

/** 업데이트 25-D: 화질 올리고 내리는 판단 — 시간을 넣어 결정적으로 */
const levels = buildQualityLevels(2);

function make(o: { startLevel?: number; mode?: QualityMode; antialias?: boolean } = {}) {
  return new QualityController({ levels, startLevel: o.startLevel ?? 0, mode: o.mode ?? 'auto', antialias: o.antialias ?? true, now: 0 });
}

/** ms 프레임을 seconds 동안 흘려보낸다. 바뀐 단계들을 돌려준다 */
function run(c: QualityController, clock: { t: number }, ms: number, seconds: number): number[] {
  const changes: number[] = [];
  const dt = ms / 1000;
  for (let s = 0; s < seconds; s += dt) {
    clock.t += dt;
    const r = c.tick(dt, clock.t);
    if (r.level !== undefined) changes.push(r.level);
  }
  return changes;
}

/** 시작 hold 가 끝날 때까지 60Hz 로 */
function warm(c: QualityController, clock: { t: number }) {
  run(c, clock, 16.7, QUALITY_TUNING.startHoldS + 0.5);
}

describe('업데이트 25-D: 휴대폰도 다시 선명해지는 자동 화질', () => {
  it('60Hz 기기(16.7ms)가 내려간 뒤 여유로우면 다시 올라온다 (예전엔 12ms 기준이라 못 올라옴)', () => {
    const c = make({ startLevel: 3 });
    const clock = { t: 0 };
    warm(c, clock);
    expect(c.fastMs()).toBeCloseTo(20, 0);
    const ups = run(c, clock, 16.7, 11);
    expect(ups).toEqual([2]);
    run(c, clock, 16.7, 25);
    expect(c.level).toBe(0);
  });

  it('2초 끊김으로는 안 내려가고, 5초 넘게 느리면 한 단계 내려간다', () => {
    const c = make();
    const clock = { t: 0 };
    warm(c, clock);
    expect(run(c, clock, 50, 2)).toEqual([]);
    run(c, clock, 16.7, 3);
    expect(c.level).toBe(0);
    expect(run(c, clock, 50, 6)).toEqual([1]);
  });

  it('예전 기준(24ms)과 새 기준 사이(26ms)는 내리지 않는다', () => {
    const c = make();
    const clock = { t: 0 };
    warm(c, clock);
    expect(run(c, clock, 26, 15)).toEqual([]);
  });

  it('시작 직후·공간 이동 hold 동안은 느려도 세지 않는다', () => {
    const c = make();
    const clock = { t: 0 };
    expect(run(c, clock, 50, QUALITY_TUNING.startHoldS - 0.1)).toEqual([]);
    c.hold(clock.t, 10);
    expect(run(c, clock, 50, 9.5)).toEqual([]);
    expect(c.level).toBe(0);
  });

  it('느려서 내려온 단계로는 60초 동안 다시 올라가지 않는다', () => {
    const c = make();
    const clock = { t: 0 };
    warm(c, clock);
    expect(run(c, clock, 50, 6)).toEqual([1]);
    // 다시 여유로워져도 0 단계로는 60초 안에 안 올라감
    run(c, clock, 16.7, 40);
    expect(c.level).toBe(1);
    run(c, clock, 16.7, 35);
    expect(c.level).toBe(0);
  });

  it('144Hz 기기는 예전처럼 12ms 보다 빨라야 올라간다', () => {
    const c = make({ startLevel: 2 });
    const clock = { t: 0 };
    run(c, clock, 1000 / 144, QUALITY_TUNING.startHoldS + 1);
    expect(c.fastMs()).toBe(12);
  });

  it('선명하게: 느려도 내려가지 않는다. 부드럽게: 가벼운 단계보다 위로 안 올라간다', () => {
    const sharp = make({ startLevel: 5, mode: 'sharp' });
    expect(sharp.level).toBe(0);
    const clock = { t: 0 };
    expect(run(sharp, clock, 60, 30)).toEqual([]);

    const smooth = make({ mode: 'smooth' });
    expect(smooth.level).toBe(smoothLevel(levels));
    const clock2 = { t: 0 };
    run(smooth, clock2, 16.7, 60);
    expect(smooth.level).toBe(smoothLevel(levels));
    expect(run(smooth, clock2, 50, 6)).toEqual([smoothLevel(levels) + 1]);
  });

  it('설정을 바꾸면 바로 그 단계로', () => {
    const c = make({ startLevel: 4 });
    expect(c.setMode('sharp', 1)).toBe(0);
    expect(c.setMode('smooth', 2)).toBe(smoothLevel(levels));
    expect(c.setMode('auto', 3)).toBe(smoothLevel(levels));
  });

  it('안티에일리어싱: 그림자 단계까지 내려가면 다음 접속은 끄고, 꺼진 접속에서 60초 버티면 다시 켠다', () => {
    const c = make({ startLevel: 5 });
    const clock = { t: 0 };
    warm(c, clock);
    run(c, clock, 50, 6);
    expect(c.level).toBe(6);
    expect(c.antialiasNext).toBe(false);

    const next = make({ startLevel: 4, antialias: false });
    const clock2 = { t: 0 };
    let back = false;
    for (let i = 0; i < 70 * 60; i++) {
      clock2.t += 1 / 60;
      if (next.tick(1 / 60, clock2.t).aaBack) back = true;
    }
    expect(back).toBe(true);
    expect(next.antialiasNext).toBe(true);
  });
});
