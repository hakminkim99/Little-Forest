/**
 * Stage 5-1 단위 테스트 — 마을 공유 채집 장소의 등장·사라짐·다시 나타남.
 * 시계와 난수를 주입해서 15~90초를 기다리지 않고 시험한다.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapSchema } from '@colyseus/schema';
import { CHOP_RESPAWN_MAX_MS, CHOP_RESPAWN_MIN_MS, GATHER_RESPAWN_MAX_MS, GATHER_RESPAWN_MIN_MS, GATHER_SPOTS, ORE_ROCK_TABLE, isOreRockKind } from '@little-forest/shared';
import { GatherSystem } from './gatherSystem';

function setup(randomValue = 0.5) {
  const clock = { t: 1_000_000 };
  const depleted = new MapSchema<boolean>();
  const sys = new GatherSystem(depleted, { now: () => clock.t, random: () => randomValue });
  return { sys, depleted, clock };
}

const flower = GATHER_SPOTS.find((s) => s.kind === 'flower')!;
const tree = GATHER_SPOTS.find((s) => s.kind === 'fruitTree')!;

afterEach(() => vi.useRealTimers());

describe('GatherSystem (Stage 5-1)', () => {
  it('처음에는 정해진 채집 장소가 모두 나와 있다', () => {
    const { sys, depleted } = setup();
    expect(GATHER_SPOTS.length).toBeGreaterThan(0);
    for (const s of GATHER_SPOTS) expect(sys.availability(s.id)).toBe('available');
    expect(depleted.size).toBe(0);
    expect(sys.depletedCount).toBe(0);
  });

  it('따면(claim) 바로 사라짐으로 바뀌고, 같은 장소는 두 번 가져갈 수 없다', () => {
    const { sys, depleted } = setup();
    expect(sys.claim(flower.id)).toBe(true);
    expect(depleted.get(flower.id)).toBe(true);
    expect(sys.availability(flower.id)).toBe('depleted');
    // 처리 중에도, 확정 뒤에도 다시 claim 할 수 없다
    expect(sys.claim(flower.id)).toBe(false);
    sys.confirm(flower.id);
    expect(sys.claim(flower.id)).toBe(false);
    // 다른 장소는 영향이 없다
    expect(sys.availability(tree.id)).toBe('available');
  });

  it('같은 장소를 여럿이 동시에 요청해도 하나만 성공한다', () => {
    const { sys } = setup();
    const wins = [1, 2, 3, 4, 5].map(() => sys.claim(flower.id)).filter(Boolean);
    expect(wins).toHaveLength(1);
  });

  it('정의에 없는 장소는 거부된다 (클라가 보낸 id 로 장소가 생기지 않는다)', () => {
    const { sys, depleted } = setup();
    expect(sys.availability('flower-없는-곳')).toBe('unknown');
    expect(sys.claim('flower-없는-곳')).toBe(false);
    expect(sys.claim('')).toBe(false);
    expect(depleted.size).toBe(0);
  });

  it('다시 나타나는 시간은 서버 난수로 15~90초 사이에서 정한다', () => {
    for (const [r, expected] of [
      [0, GATHER_RESPAWN_MIN_MS],
      [0.5, GATHER_RESPAWN_MIN_MS + Math.floor(0.5 * (GATHER_RESPAWN_MAX_MS - GATHER_RESPAWN_MIN_MS + 1))],
      [0.999_999_999, GATHER_RESPAWN_MAX_MS],
    ] as const) {
      const { sys, clock } = setup(r);
      sys.claim(flower.id);
      const ms = sys.confirm(flower.id);
      expect(ms).toBe(expected);
      expect(sys.respawnTimeOf(flower.id)).toBe(clock.t + expected);
    }
    // 여러 번 뽑아도 항상 범위 안
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const depleted = new MapSchema<boolean>();
    const sys = new GatherSystem(depleted, { now: () => 0, random: rnd });
    for (const s of GATHER_SPOTS) {
      sys.claim(s.id);
      const ms = sys.confirm(s.id);
      // 나무 베기(업데이트 4)는 10~30분, 집 안 은색 동전(업데이트 1)은 5~10분, 광석 바위(3-B)는 표대로, 나머지는 15~90초
      const ore = isOreRockKind(s.kind) ? ORE_ROCK_TABLE[s.kind] : null;
      const [min, max] = ore
        ? [ore.respawnMin * 60_000, ore.respawnMax * 60_000]
        : s.kind === 'chopTree'
          ? [600_000, 1_800_000]
          : s.kind === 'silverCoin'
            ? [300_000, 600_000]
            : [15_000, 90_000];
      expect(ms).toBeGreaterThanOrEqual(min);
      expect(ms).toBeLessThanOrEqual(max);
    }
  });

  it('시간이 되기 전에는 다시 나타나지 않고, 시간이 지나면 다시 나타난다', () => {
    const { sys, depleted, clock } = setup(0); // 60초
    sys.claim(flower.id);
    sys.confirm(flower.id);
    const at = sys.respawnTimeOf(flower.id)!;

    clock.t = at - 1;
    expect(sys.step()).toEqual([]);
    expect(depleted.get(flower.id)).toBe(true);
    expect(sys.claim(flower.id)).toBe(false);

    clock.t = at;
    expect(sys.step()).toEqual([flower.id]);
    expect(depleted.has(flower.id)).toBe(false);
    expect(sys.availability(flower.id)).toBe('available');
    expect(sys.claim(flower.id)).toBe(true);
  });

  it('서버 시계만 기준이다: 클라 시각이 아무리 앞서도 step 은 서버 now 로만 판단한다', () => {
    const { sys, depleted, clock } = setup(0.3);
    sys.claim(flower.id);
    sys.confirm(flower.id);
    // 클라가 "1시간 뒤"라고 주장해도 서버 시계는 그대로 → 그대로 사라져 있다
    const clientClaimedNow = clock.t + 3_600_000;
    expect(clientClaimedNow).toBeGreaterThan(sys.respawnTimeOf(flower.id)!);
    expect(sys.step()).toEqual([]);
    expect(depleted.get(flower.id)).toBe(true);
  });

  it('저장에 실패해서 release 하면 바로 다시 나와 있다 (다시 나타날 시각을 만들지 않음)', () => {
    const { sys, depleted } = setup();
    sys.claim(flower.id);
    sys.release(flower.id);
    expect(depleted.has(flower.id)).toBe(false);
    expect(sys.respawnTimeOf(flower.id)).toBeUndefined();
    expect(sys.availability(flower.id)).toBe('available');
  });

  it('claim 하지 않은 장소의 confirm·release 는 아무것도 바꾸지 않는다', () => {
    const { sys, depleted } = setup();
    expect(sys.confirm(flower.id)).toBe(0);
    sys.release(tree.id);
    expect(depleted.size).toBe(0);
    expect(sys.availability(flower.id)).toBe('available');
    // 이미 확정된 장소를 release 해도 일찍 나타나지 않는다
    sys.claim(tree.id);
    sys.confirm(tree.id);
    sys.release(tree.id);
    expect(depleted.get(tree.id)).toBe(true);
  });

  it('마을(시스템)마다 따로다: 한 마을에서 따도 다른 마을에는 영향이 없다', () => {
    const a = setup();
    const b = setup();
    a.sys.claim(flower.id);
    a.sys.confirm(flower.id);
    expect(b.sys.availability(flower.id)).toBe('available');
    expect(b.depleted.size).toBe(0);
  });

  it('서버 재시작(새 시스템)에서는 모든 장소가 다시 나와 있다 — 이전 타이머는 복구하지 않는다', () => {
    const old = setup();
    for (const s of GATHER_SPOTS.slice(0, 10)) {
      old.sys.claim(s.id);
      old.sys.confirm(s.id);
    }
    expect(old.sys.depletedCount).toBe(10);
    const fresh = setup();
    for (const s of GATHER_SPOTS) expect(fresh.sys.availability(s.id)).toBe('available');
    expect(fresh.depleted.size).toBe(0);
  });

  it('장소마다 타이머를 만들지 않고, dispose 하면 남는 상태가 없다', () => {
    vi.useFakeTimers();
    const { sys, depleted } = setup();
    for (const s of GATHER_SPOTS) {
      sys.claim(s.id);
      sys.confirm(s.id);
    }
    sys.claim(flower.id);
    expect(vi.getTimerCount()).toBe(0);
    sys.dispose();
    expect(sys.depletedCount).toBe(0);
    expect(depleted.size).toBe(0);
    expect(sys.step(Number.MAX_SAFE_INTEGER)).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('GatherSystem — 나무 베기 (업데이트 4)', () => {
  const chopTree = GATHER_SPOTS.find((s) => s.kind === 'chopTree')!;

  it('베인 나무는 10~30분, 같은 순간의 다른 채집은 15~90초로 따로 정한다', () => {
    for (const [r, chopMs, otherMs] of [
      [0, CHOP_RESPAWN_MIN_MS, GATHER_RESPAWN_MIN_MS],
      [0.999_999_999, CHOP_RESPAWN_MAX_MS, GATHER_RESPAWN_MAX_MS],
    ] as const) {
      const { sys, clock } = setup(r);
      sys.claim(chopTree.id);
      sys.claim(flower.id);
      expect(sys.confirm(chopTree.id)).toBe(chopMs);
      expect(sys.confirm(flower.id)).toBe(otherMs);
      expect(sys.respawnTimeOf(chopTree.id)).toBe(clock.t + chopMs);
    }
  });

  it('베인 나무는 10분이 지나기 전에는 다시 나타나지 않는다. 다시 벨 수도 없다', () => {
    const { sys, clock, depleted } = setup(0);
    expect(sys.claim(chopTree.id)).toBe(true);
    sys.confirm(chopTree.id);
    expect(sys.claim(chopTree.id)).toBe(false);
    clock.t += CHOP_RESPAWN_MIN_MS - 1;
    expect(sys.step()).toEqual([]);
    expect(depleted.get(chopTree.id)).toBe(true);
    clock.t += 1;
    expect(sys.step()).toEqual([chopTree.id]);
    expect(sys.claim(chopTree.id)).toBe(true);
  });

  it('주입한 respawnMs 는 장소를 함께 받는다', () => {
    const seen: string[] = [];
    const sys = new GatherSystem(new MapSchema<boolean>(), { now: () => 0, random: () => 0, respawnMs: (_r, spot) => (seen.push(spot.kind), 5) });
    sys.claim(chopTree.id);
    expect(sys.confirm(chopTree.id)).toBe(5);
    expect(seen).toEqual(['chopTree']);
  });
});
