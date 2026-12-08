import { describe, expect, it } from 'vitest';
import { isCircleBlocked } from '../world/colliders';
import { GARDEN, POND } from '../world/layout';
import {
  FISHING,
  GARDEN_GROW_MS,
  GARDEN_PLOTS,
  GATHER_SPOTS,
  canFishFrom,
  gatherReward,
  getGatherSpot,
  harvestReward,
  nearestGardenPlot,
  plotNeedsWater,
  plotStage,
  rollFish,
} from './activities';
import { getCollectible, isCollectibleId } from './items';
import { FIRST_GIFTS, VILLAGERS, pickDialogue, topicCount, type DialogueContext } from './villagers';

const seq = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length];
};

describe('낚시', () => {
  it('물가에서만 낚시할 수 있다', () => {
    expect(canFishFrom(POND.x + POND.waterRadius + 0.8, POND.z)).toBe(true);
    expect(canFishFrom(POND.x, POND.z)).toBe(false); // 물 한가운데
    expect(canFishFrom(0, 0)).toBe(false); // 광장
  });
  it('물가에 실제로 설 수 있는 자리가 있다', () => {
    let standable = 0;
    for (let a = 0; a < Math.PI * 2; a += 0.2) {
      const r = (FISHING.minDistance + FISHING.maxDistance) / 2;
      if (!isCircleBlocked(POND.x + Math.cos(a) * r, POND.z + Math.sin(a) * r)) standable++;
    }
    expect(standable).toBeGreaterThan(5);
  });
  it('잡히는 물고기는 정의된 아이템이고, 비단잉어는 드물다', () => {
    expect(rollFish(() => 0)).toBe('minnow');
    expect(rollFish(() => 0.99)).toBe('koi');
    const counts: Record<string, number> = {};
    for (let i = 0; i < 1000; i++) counts[rollFish(() => (i + 0.5) / 1000)] = (counts[rollFish(() => (i + 0.5) / 1000)] ?? 0) + 1;
    expect(counts.koi).toBeLessThan(counts.minnow);
  });
});

describe('채집 장소', () => {
  it('종류마다 여러 곳이 있고, id 가 겹치지 않는다', () => {
    const kinds = new Map<string, number>();
    for (const s of GATHER_SPOTS) kinds.set(s.kind, (kinds.get(s.kind) ?? 0) + 1);
    for (const k of ['flower', 'fruitTree', 'berryBush', 'oakTree', 'pineTree']) expect(kinds.get(k) ?? 0).toBeGreaterThan(0);
    expect(new Set(GATHER_SPOTS.map((s) => s.id)).size).toBe(GATHER_SPOTS.length);
  });
  it('모든 장소는 근처에 설 수 있는 자리가 있다 (손이 닿음)', () => {
    for (const s of GATHER_SPOTS) {
      let ok = false;
      for (let a = 0; a < Math.PI * 2 && !ok; a += 0.3) {
        for (let r = 0.3; r <= s.reach && !ok; r += 0.2) {
          if (!isCircleBlocked(s.x + Math.cos(a) * r, s.z + Math.sin(a) * r)) ok = true;
        }
      }
      expect(ok, s.id).toBe(true);
    }
  });
  it('보상은 모두 정의된 아이템이다', () => {
    for (const s of GATHER_SPOTS.slice(0, 40)) {
      const r = gatherReward(s, seq(0.1, 0.9));
      for (const it of r.items) expect(isCollectibleId(it.itemId)).toBe(true);
      expect(r.items.length + r.currency).toBeGreaterThan(0);
    }
    const oak = GATHER_SPOTS.find((s) => s.kind === 'oakTree')!;
    expect(gatherReward(oak, () => 0.5).currency).toBeGreaterThan(0);
    expect(getGatherSpot('없는-장소')).toBeUndefined();
  });
});

describe('텃밭', () => {
  it('씨앗 → 물 → 새싹 → 물 → 꽃', () => {
    const t0 = 1_000_000;
    expect(plotStage({ waterCount: 0, wateredAt: 0 }, t0)).toBe('seed');
    expect(plotStage({ waterCount: 1, wateredAt: t0 }, t0 + 10)).toBe('growingSprout');
    expect(plotStage({ waterCount: 1, wateredAt: t0 }, t0 + GARDEN_GROW_MS)).toBe('sprout');
    expect(plotStage({ waterCount: 2, wateredAt: t0 }, t0 + 10)).toBe('growingBloom');
    expect(plotStage({ waterCount: 2, wateredAt: t0 }, t0 + GARDEN_GROW_MS)).toBe('bloom');
    expect(plotNeedsWater('seed')).toBe(true);
    expect(plotNeedsWater('growingSprout')).toBe(false);
    expect(plotNeedsWater('bloom')).toBe(false);
  });
  it('칸은 텃밭 안에 있고, 울타리 밖에서 손이 닿는다', () => {
    expect(GARDEN_PLOTS).toHaveLength(6);
    // 텃밭 앞(광장 쪽) 설 수 있는 자리에서 가까운 칸이 잡힌다
    const front = { x: GARDEN.x + Math.sin(GARDEN.rotY) * 2.0, z: GARDEN.z + Math.cos(GARDEN.rotY) * 2.0 };
    expect(isCircleBlocked(front.x, front.z)).toBe(false);
    expect(nearestGardenPlot(front.x, front.z)).not.toBeNull();
    expect(nearestGardenPlot(0, 0)).toBeNull();
  });
  it('거두면 해바라기와 꽃씨', () => {
    const r = harvestReward(() => 0.2);
    expect(r.items.map((i) => i.itemId)).toEqual(['sunflower', 'flower_seed']);
  });
});

describe('주민 대화', () => {
  const base: DialogueContext = { visits: 1, sinceLastTalkMs: null, hour: 14, playerName: '숲지기', progress: { inventory: [] }, gotRefill: false };

  it('주민 셋은 종과 성격이 다르다', () => {
    expect(VILLAGERS.map((v) => v.species).sort()).toEqual(['bear', 'fox', 'rabbit']);
    for (const v of VILLAGERS) expect(isCircleBlocked(v.home.x, v.home.z), v.id).toBe(false);
  });
  it('처음 만나면 자기소개 + 내 이름', () => {
    const lines = pickDialogue('momo', { ...base, visits: 0 });
    expect(lines.join(' ')).toContain('모모');
    expect(lines.join(' ')).toContain('숲지기');
    expect(lines.join(' ')).not.toContain('{name}');
  });
  it('다시 방문하면 매번 다른 이야기', () => {
    for (const v of VILLAGERS) {
      const seen = new Set<string>();
      for (let visits = 1; visits <= topicCount(v.id); visits++) seen.add(pickDialogue(v.id, { ...base, visits }).join('|'));
      expect(seen.size, v.id).toBe(topicCount(v.id));
    }
  });
  it('시간대와 상황에 따라 대사가 바뀐다', () => {
    const morning = pickDialogue('gomdol', { ...base, hour: 8 });
    const night = pickDialogue('gomdol', { ...base, hour: 23 });
    expect(morning[0]).not.toBe(night[0]);
    const again = pickDialogue('yeoul', { ...base, sinceLastTalkMs: 60_000 });
    expect(again).not.toEqual(pickDialogue('yeoul', base));
    const withKoi = pickDialogue('yeoul', { ...base, progress: { inventory: [{ itemId: 'koi', quantity: 1 }] } });
    expect(withKoi.join(' ')).toContain('비단잉어');
    const refill = pickDialogue('gomdol', { ...base, gotRefill: true });
    expect(refill.join(' ')).toContain('꽃씨');
  });
  it('첫 선물은 정의된 아이템', () => {
    for (const gift of Object.values(FIRST_GIFTS)) for (const it of gift.items) expect(getCollectible(it.itemId)).toBeDefined();
  });
});
