import { describe, expect, it } from 'vitest';
import { distanceToPolyline } from '../math';
import { isCircleBlocked } from '../world/colliders';
import { isCircleBlockedIn } from '../world/interior';
import { BRIDGE, BUILDINGS, DECOR, GARDEN, GARDEN_WEST, HOME_GATE, PATHS, PLAZA, POND, RIVER, doorstep } from '../world/layout';
import { worldToLocal } from '../math';
import { WORLD_PROPS } from '../world/props';
import { SPAWN_POINTS } from '../world/spawn';
import {
  CHOP_ACTION_MS,
  CHOP_BRANCH_COUNT,
  CHOP_RESPAWN_MAX_MS,
  CHOP_RESPAWN_MIN_MS,
  FISHING,
  GATHER_ACTION_MS,
  GATHER_RESPAWN_MAX_MS,
  GATHER_RESPAWN_MIN_MS,
  gatherActionFor,
  rollChopRespawnMs,
  rollRespawnMsFor,
  GARDEN_GROW_MS,
  GARDEN_PLOTS,
  GATHER_SPOTS,
  GROUND_GATHER_ITEMS,
  canFishFrom,
  flowerItemFor,
  isGroundGatherKind,
  gatherReward,
  getGatherSpot,
  harvestReward,
  GARDEN_CROPS,
  GARDEN_SEED_IDS,
  isGardenSeed,
  isPlayerAction,
  seedForCrop,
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
    // 집 안 은색 동전(업데이트 1)은 마을 충돌이 아니라 그 집 안 충돌로 따로 본다 (wish.test.ts)
    for (const s of GATHER_SPOTS.filter((g) => !g.space)) {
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
    // 업데이트 22-B: 기존 밭 6칸 + 새 밭 6칸 (기존 칸 id 는 그대로 plot-0~5)
    expect(GARDEN_PLOTS).toHaveLength(12);
    expect(GARDEN_PLOTS.map((p) => p.id)).toEqual(Array.from({ length: 12 }, (_, i) => `plot-${i}`));
    // 텃밭 앞(광장 쪽) 설 수 있는 자리에서 가까운 칸이 잡힌다
    const front = { x: GARDEN.x + Math.sin(GARDEN.rotY) * 2.0, z: GARDEN.z + Math.cos(GARDEN.rotY) * 2.0 };
    expect(isCircleBlocked(front.x, front.z)).toBe(false);
    expect(nearestGardenPlot(front.x, front.z)).not.toBeNull();
    expect(nearestGardenPlot(0, 0)).toBeNull();
  });
  it('업데이트 22-B: 새 밭(plot-6~11)은 나무·바위·채집 자리·꽃밭 꽃·길·장식과 겹치지 않고, 기존 칸 자리는 그대로', () => {
    // 기존 6칸은 예전 계산과 같은 자리
    expect(GARDEN_PLOTS[0].x).toBeCloseTo(GARDEN.x + Math.cos(GARDEN.rotY) * -1.1 + Math.sin(GARDEN.rotY) * -0.55, 6);
    for (const p of GARDEN_PLOTS.slice(6)) expect(p.bed, p.id).toBe(1);
    const inBed = (x: number, z: number, pad: number) => {
      const l = worldToLocal(GARDEN_WEST.x, GARDEN_WEST.z, GARDEN_WEST.rotY, x, z);
      return Math.abs(l.x) < GARDEN_WEST.width / 2 + pad && Math.abs(l.z) < GARDEN_WEST.depth / 2 + pad;
    };
    for (const p of WORLD_PROPS.props) expect(inBed(p.x, p.z, 0.9), p.id).toBe(false);
    for (const f of WORLD_PROPS.flowers) expect(inBed(f.x, f.z, 0.2), f.id).toBe(false);
    for (const s of GATHER_SPOTS) if (!s.space) expect(inBed(s.x, s.z, 1.0), s.id).toBe(false);
    for (const d of DECOR) expect(inBed(d.x, d.z, 1.0), d.id).toBe(false);
    for (const b of BUILDINGS) expect(inBed(b.x, b.z, Math.hypot(b.width, b.depth) / 2 + 0.5), b.id).toBe(false);
    for (const path of PATHS) {
      expect(distanceToPolyline(GARDEN_WEST, path.points, path.closed), path.id).toBeGreaterThan(Math.hypot(GARDEN_WEST.width, GARDEN_WEST.depth) / 2 + path.width / 2);
    }
    // 새 밭 앞에 서면 새 밭 칸이 잡힌다
    const front = { x: GARDEN_WEST.x + Math.sin(GARDEN_WEST.rotY) * 2.0, z: GARDEN_WEST.z + Math.cos(GARDEN_WEST.rotY) * 2.0 };
    expect(isCircleBlocked(front.x, front.z)).toBe(false);
    expect(Number(nearestGardenPlot(front.x, front.z)?.id.split('-')[1])).toBeGreaterThanOrEqual(6);
  });
  it('거두면 해바라기와 꽃씨 (업데이트 8-4 뒤에도 예전과 똑같다)', () => {
    const r = harvestReward('flower_seed', () => 0.2);
    expect(r).toEqual({ items: [{ itemId: 'sunflower', quantity: 2 }, { itemId: 'flower_seed', quantity: 2 }], currency: 3 });
    expect(harvestReward('flower_seed', () => 0.9).items[1].quantity).toBe(1);
  });
  it('업데이트 8-4: 씨앗 → 작물 표 (모두 있는 아이템, 작물로 씨앗을 되찾을 수 있다)', () => {
    expect(GARDEN_SEED_IDS).toEqual(['flower_seed', 'peach_seed', 'lemon_seed', 'carrot_seed', 'tomato_seed', 'pumpkin_seed', 'cabbage_seed']);
    for (const seed of GARDEN_SEED_IDS) {
      expect(isCollectibleId(seed)).toBe(true);
      expect(isCollectibleId(GARDEN_CROPS[seed].crop)).toBe(true);
      expect(seedForCrop(GARDEN_CROPS[seed].crop)).toBe(seed);
    }
    expect(seedForCrop('unknown')).toBe('flower_seed');
    expect(isGardenSeed('peach_seed')).toBe(true);
    expect(isGardenSeed('peach')).toBe(false);
    expect(isGardenSeed('toString')).toBe(false);
  });
  it('업데이트 8-4: 복숭아·레몬은 열매 2~3개 + 씨앗 50%', () => {
    const lucky = harvestReward('peach_seed', () => 0.1);
    expect(lucky.items).toEqual([{ itemId: 'peach', quantity: 3 }, { itemId: 'peach_seed', quantity: 1 }]);
    expect(lucky.currency).toBeGreaterThan(0);
    const plain = harvestReward('lemon_seed', () => 0.9);
    expect(plain.items).toEqual([{ itemId: 'lemon', quantity: 2 }]);
  });
  it('업데이트 8-4: 먹는 동작은 다른 사람에게도 보이는 동작이다', () => {
    expect(isPlayerAction('eat')).toBe(true);
  });
});

describe('주민 대화', () => {
  const base: DialogueContext = { visits: 1, sinceLastTalkMs: null, hour: 14, playerName: '숲지기', progress: { inventory: [] }, gotRefill: false };

  it('주민 열두 명 (업데이트 8-3C 뚝딱·20-C 아기 너구리 두리 포함) — 종은 열한 가지', () => {
    expect(VILLAGERS.map((v) => v.species).sort()).toEqual(['bear', 'beaver', 'cat', 'elephant', 'fox', 'kangaroo', 'monkey', 'rabbit', 'raccoon', 'raccoon', 'squirrel', 'tiger']);
    // 업데이트 25-C: 공간이 있는 주민(포근이 = 상점 안)은 그 공간 충돌체로 본다
    for (const v of VILLAGERS) expect(v.space ? isCircleBlockedIn(v.space, v.home.x, v.home.z, 0.4) : isCircleBlocked(v.home.x, v.home.z), v.id).toBe(false);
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

describe('채집 장소 다시 나타나기 (Stage 5-1)', () => {
  it('15~90초 사이에서 고르게 정한다 (양 끝 포함, 범위 밖 난수도 범위 안으로)', async () => {
    const { rollGatherRespawnMs, GATHER_RESPAWN_MIN_MS, GATHER_RESPAWN_MAX_MS } = await import('./activities');
    expect(GATHER_RESPAWN_MIN_MS).toBe(15_000);
    expect(GATHER_RESPAWN_MAX_MS).toBe(90_000);
    expect(rollGatherRespawnMs(() => 0)).toBe(15_000);
    expect(rollGatherRespawnMs(() => 0.999_999_999)).toBe(90_000);
    expect(rollGatherRespawnMs(() => -1)).toBe(15_000);
    expect(rollGatherRespawnMs(() => 1)).toBe(90_000);
    // 고른 분포: 4등분한 구간에 비슷한 수가 들어간다
    const buckets = [0, 0, 0, 0];
    const N = 4000;
    for (let i = 0; i < N; i++) {
      const ms = rollGatherRespawnMs(() => (i + 0.5) / N);
      expect(ms).toBeGreaterThanOrEqual(15_000);
      expect(ms).toBeLessThanOrEqual(90_000);
      buckets[Math.min(3, Math.floor(((ms - 15_000) / 75_001) * 4))]++;
    }
    for (const b of buckets) expect(b).toBe(N / 4);
  });
});

describe('땅 채집물 (Stage 5-2)', () => {
  const ground = GATHER_SPOTS.filter((s) => isGroundGatherKind(s.kind));
  const old = GATHER_SPOTS.filter((s) => !isGroundGatherKind(s.kind) && s.kind !== 'chopTree' && s.kind !== 'silverCoin' && !s.id.startsWith('ore-') && !s.id.startsWith('ore2-'));
  const d = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

  // 업데이트 12: 들꽃 14·버섯 12·나뭇가지 12 (0~7번은 예전 그대로, 8번부터 넓어진 바깥 땅)
  const GROUND_COUNTS = { wildflower: 14, mushroom: 12, branch: 12 } as const;

  it('들꽃·버섯·나뭇가지 id 는 겹치지 않고 종류 이름으로 시작한다', () => {
    for (const kind of ['wildflower', 'mushroom', 'branch'] as const) {
      const list = ground.filter((s) => s.kind === kind);
      expect(list.map((s) => s.id)).toEqual(Array.from({ length: GROUND_COUNTS[kind] }, (_, i) => `${kind}-${i}`));
    }
    expect(ground).toHaveLength(38);
    expect(new Set(GATHER_SPOTS.map((s) => s.id)).size).toBe(GATHER_SPOTS.length);
    expect(GATHER_SPOTS).toHaveLength(old.length + 38 + GATHER_SPOTS.filter((s) => s.kind === 'chopTree').length + 6 + 27 + 14); // 업데이트 24-B: 깊은 광산 바위 14곳
  });

  it('기존 178곳은 id·자리·손 닿는 거리가 그대로다 (main 과 같은 값)', () => {
    const before = old.slice(0, 178);
    expect(before[0].id).toBe('flower-0');
    expect(before.at(-1)!.id).toBe('bush-130');
    const checksum = before.reduce((a, s) => a + s.x * 1.7 + s.z * 0.3 + s.reach, 0);
    expect(checksum.toFixed(3)).toBe('2045.879');
    // 새 장소가 기존 장소 순서 뒤에 붙는다 (기존 id 의 순서·뜻이 바뀌지 않음)
    expect(GATHER_SPOTS.slice(0, 178)).toEqual(before);
    // 업데이트 12: 그 뒤에 붙은 채집 나무·덤불은 모두 넓어진 바깥 땅에 있다
    expect(old.length).toBeGreaterThan(178);
    for (const s of old.slice(178)) expect(Math.hypot(s.x, s.z), s.id).toBeGreaterThan(29.5);
  });

  it('기존 땅 채집물 0~7번은 자리가 그대로다', () => {
    const first = (kind: string) => ground.filter((s) => s.kind === kind).slice(0, 8).map((s) => [s.x, s.z]);
    expect(first('wildflower')).toEqual([[-24.5, -10], [24.5, 10], [-11, 24], [7, -10], [4.5, 11.5], [-13, 4.5], [24.5, -9.5], [-8.5, -10]]);
    expect(first('mushroom')).toEqual([[-16, -21], [20, -17], [2, -24.5], [-1.5, -13], [12, -23.5], [-21.5, -13], [-8, -25], [5.5, -19]]);
    expect(first('branch')).toEqual([[-10, -23], [9, -23], [-0.5, -17], [-0.5, -25], [-5.5, -19.5], [-22, -10.5], [23, 12], [-13, 22.5]]);
  });

  it('길·강·다리·건물 입구·개인 집 문·연못·텃밭·소품·다른 채집 자리·입장 자리를 막지 않는다', () => {
    for (const s of ground) {
      expect(isCircleBlocked(s.x, s.z, 0.45), s.id).toBe(false);
      expect(d(s, PLAZA), s.id).toBeGreaterThan(PLAZA.radius + 0.9);
      for (const path of PATHS) expect(distanceToPolyline(s, path.points, path.closed), `${s.id} ${path.id}`).toBeGreaterThan(path.width / 2 + 0.5);
      expect(distanceToPolyline(s, RIVER.points), s.id).toBeGreaterThan(RIVER.width / 2 + 1);
      expect(d(s, BRIDGE), s.id).toBeGreaterThan(BRIDGE.length / 2 + 1);
      expect(d(s, POND), s.id).toBeGreaterThan(POND.bankRadius + 0.9);
      expect(d(s, GARDEN), s.id).toBeGreaterThan(3);
      for (const b of BUILDINGS) expect(d(s, doorstep(b)), `${s.id} ${b.id}`).toBeGreaterThan(2.9);
      expect(d(s, HOME_GATE), s.id).toBeGreaterThan(3.4);
      expect(d(s, doorstep(HOME_GATE)), s.id).toBeGreaterThan(3.4);
      for (const x of DECOR) expect(d(s, x), `${s.id} ${x.id}`).toBeGreaterThan(1.5);
      for (const p of SPAWN_POINTS) expect(d(s, p), s.id).toBeGreaterThan(1.4);
      for (const v of VILLAGERS) expect(d(s, v.home), `${s.id} ${v.id}`).toBeGreaterThan(1.4);
      for (const f of WORLD_PROPS.flowers) expect(d(s, f), `${s.id} ${f.id}`).toBeGreaterThan(0.5);
      // 벨 수 있는 나무(업데이트 4)는 원래 있던 나무라 빼고 본다 — 버섯·나뭇가지는 일부러 나무 그늘에 있다 (가까운 쪽이 먼저 잡힌다)
      for (const o of GATHER_SPOTS) if (o !== s && o.kind !== 'chopTree') expect(d(s, o), `${s.id} ${o.id}`).toBeGreaterThan(Math.min(o.reach, s.reach) + 1);
    }
  });

  it('자리마다 어울리는 곳: 버섯은 숲 나무 그늘, 들꽃은 꽃밭 밖 외곽', () => {
    const trees = WORLD_PROPS.props.filter((p) => p.kind === 'roundTree' || p.kind === 'pineTree');
    for (const s of ground.filter((g) => g.kind === 'mushroom')) {
      expect(s.z, s.id).toBeLessThan(-11.5);
      expect(trees.some((t) => d(s, t) < 0.45 * t.scale + 2), s.id).toBe(true);
    }
    for (const s of ground.filter((g) => g.kind === 'wildflower')) expect(Math.hypot(s.x, s.z), s.id).toBeGreaterThan(11);
  });

  it('한 번에 해당 아이템 1개를 준다. 아이템은 공용 정의(이름·설명·이모지·분류·판매 가능)가 있다', () => {
    for (const s of ground) {
      const r = gatherReward(s, Math.random);
      expect(r).toEqual({ items: [{ itemId: GROUND_GATHER_ITEMS[s.kind as keyof typeof GROUND_GATHER_ITEMS], quantity: 1 }], currency: 0 });
    }
    expect(gatherReward(ground.find((s) => s.kind === 'wildflower')!, () => 0).items[0].itemId).toBe('wildflower');
    expect(gatherReward(ground.find((s) => s.kind === 'mushroom')!, () => 0).items[0].itemId).toBe('mushroom');
    expect(gatherReward(ground.find((s) => s.kind === 'branch')!, () => 0).items[0].itemId).toBe('branch');
    for (const id of ['wildflower', 'mushroom', 'branch'] as const) {
      const item = getCollectible(id)!;
      expect(item.name.length).toBeGreaterThan(0);
      expect(item.description.length).toBeGreaterThan(0);
      expect(item.emoji.length).toBeGreaterThan(0);
      expect(item.sellable).toBe(true);
      expect(id).toMatch(/^[a-z0-9_]{1,40}$/); // DB 의 아이템 id 규칙
    }
    expect([getCollectible('wildflower')!.name, getCollectible('mushroom')!.name, getCollectible('branch')!.name]).toEqual(['들꽃', '버섯', '나뭇가지']);
  });

  it('기존 채집 장소의 보상은 그대로다', () => {
    const one = (kind: string) => old.find((s) => s.kind === kind)!;
    expect(gatherReward(one('fruitTree'), () => 0).items[0].itemId).toBe('apple');
    expect(gatherReward(one('fruitTree'), () => 0).items[0].quantity).toBe(1);
    expect(gatherReward(one('berryBush'), () => 0).items[0]).toEqual({ itemId: 'raspberry', quantity: 2 });
    expect(gatherReward(one('pineTree'), () => 0).items[0].itemId).toBe('pinecone');
    // 도토리나무: 5~10개 (업데이트)
    expect(gatherReward(one('oakTree'), () => 0)).toEqual({ items: [], currency: 5 });
    expect(gatherReward(one('oakTree'), () => 0.9999)).toEqual({ items: [], currency: 10 });
    const seen = new Set<number>();
    for (let i = 0; i < 600; i++) seen.add(gatherReward(one('oakTree'), () => i / 600).currency);
    expect([...seen].sort((a, b) => a - b)).toEqual([5, 6, 7, 8, 9, 10]);
    const flower = one('flower');
    expect(gatherReward(flower, () => 0.9).items).toEqual([{ itemId: flowerItemFor(flower.color ?? 0), quantity: 1 }]);
  });
});

describe('새 주민 나루·보리 (Stage 5-2)', () => {
  const base: DialogueContext = { visits: 0, sinceLastTalkMs: null, hour: 13, playerName: '숲지기', progress: null, gotRefill: false };
  it('나루는 고양이, 보리는 다람쥐. 집은 걸을 수 있는 곳이고 다른 주민과 산책 구역이 겹치지 않는다', () => {
    const naru = VILLAGERS.find((v) => v.id === 'naru')!;
    const bori = VILLAGERS.find((v) => v.id === 'bori')!;
    expect([naru.name, naru.species]).toEqual(['나루', 'cat']);
    expect([bori.name, bori.species]).toEqual(['보리', 'squirrel']);
    for (const v of [naru, bori]) {
      expect(isCircleBlocked(v.home.x, v.home.z, 0.5), v.id).toBe(false);
      expect(v.id).toMatch(/^[a-z0-9_]{1,20}$/); // DB 의 주민 id 규칙
      for (const o of VILLAGERS) if (o !== v) expect(Math.hypot(v.home.x - o.home.x, v.home.z - o.home.z)).toBeGreaterThan(v.wanderRadius + o.wanderRadius);
      expect(Math.hypot(v.home.x - HOME_GATE.x, v.home.z - HOME_GATE.z)).toBeGreaterThan(v.wanderRadius + 3);
    }
  });
  it('처음 만나면 정해진 첫 대사, 선물은 없다', () => {
    const naru = pickDialogue('naru', base);
    const bori = pickDialogue('bori', base);
    // 기존 주민처럼 4줄, 첫 줄은 정해진 대사
    expect(naru).toHaveLength(4);
    expect(bori).toHaveLength(4);
    expect(naru[0]).toBe('안녕! 나는 나루야. 숲에는 신기한 것들이 정말 많아. 천천히 둘러봐!');
    expect(bori[0]).toBe('안녕! 나는 보리야. 숲을 돌아다니면서 이것저것 모아보는 걸 좋아해!');
    for (const lines of [naru, bori]) {
      expect(lines.join(' ')).toContain('숲지기');
      expect(lines.join(' ')).not.toContain('{name}');
    }
    expect(FIRST_GIFTS.naru).toBeUndefined();
    expect(FIRST_GIFTS.bori).toBeUndefined();
  });
  it('다시 만나면 기본 대화가 이어지고 이름이 들어간다', () => {
    for (const id of ['naru', 'bori'] as const) {
      expect(topicCount(id)).toBeGreaterThan(0);
      for (let visits = 1; visits <= 4; visits++) {
        const lines = pickDialogue(id, { ...base, visits, sinceLastTalkMs: 3_600_000 });
        expect(lines.length).toBeGreaterThan(1);
        expect(lines.join(' ')).not.toContain('{name}');
      }
      expect(pickDialogue(id, { ...base, visits: 2, sinceLastTalkMs: 1000 }).join(' ')).toContain('숲지기');
    }
  });
});

describe('새 주민 호두·코코·루루·망고 (업데이트 6-3A)', () => {
  const NEW = ['hodu', 'coco', 'lulu', 'mango'] as const;
  const base: DialogueContext = { visits: 1, sinceLastTalkMs: null, hour: 13, playerName: '숲지기', progress: { inventory: [] }, gotRefill: false };
  const def = (id: string) => VILLAGERS.find((v) => v.id === id)!;
  const text = (lines: string[]) => lines.join(' ');

  it('이름·종·이모지가 표와 같다', () => {
    expect(NEW.map((id) => [def(id).name, def(id).species, def(id).emoji])).toEqual([
      ['호두', 'tiger', '🐯'],
      ['코코', 'elephant', '🐘'],
      ['루루', 'kangaroo', '🦘'],
      ['망고', 'monkey', '🐵'],
    ]);
  });

  it('집은 걸을 수 있는 곳이고, 다른 주민·내 집 입구·처음 자리와 겹치지 않는다', () => {
    for (const id of NEW) {
      const v = def(id);
      expect(v.id).toMatch(/^[a-z0-9_]{1,20}$/); // DB 의 주민 id 규칙
      expect(isCircleBlocked(v.home.x, v.home.z, 0.5), v.id).toBe(false);
      for (const o of VILLAGERS) if (o !== v) expect(Math.hypot(v.home.x - o.home.x, v.home.z - o.home.z), `${v.id} ${o.id}`).toBeGreaterThan(v.wanderRadius + o.wanderRadius);
      expect(Math.hypot(v.home.x - HOME_GATE.x, v.home.z - HOME_GATE.z)).toBeGreaterThan(v.wanderRadius + 3);
      for (const p of SPAWN_POINTS) expect(Math.hypot(v.home.x - p.x, v.home.z - p.z), v.id).toBeGreaterThan(1.4);
    }
  });

  it('산책 구역에 채집 자리가 몰려 있지 않다 (말을 걸 때 꽃 따기 등이 먼저 잡히지 않게)', () => {
    for (const id of NEW) {
      const v = def(id);
      const spots = GATHER_SPOTS.filter((s) => !s.space && Math.hypot(s.x - v.home.x, s.z - v.home.z) < v.wanderRadius + 1);
      expect(spots.length, v.id).toBeLessThanOrEqual(3);
    }
  });

  it('처음 만나면 4줄 자기소개 + 내 이름, 선물은 표와 같다', () => {
    for (const id of NEW) {
      const lines = pickDialogue(id, { ...base, visits: 0 });
      expect(lines, id).toHaveLength(4);
      expect(text(lines)).toContain(def(id).name);
      expect(text(lines)).toContain('숲지기');
      expect(text(lines)).not.toContain('{name}');
      for (const l of lines) expect(l.trim().length, id).toBeGreaterThan(0);
    }
    expect(FIRST_GIFTS.hodu).toEqual({ items: [], currency: 20 });
    expect(FIRST_GIFTS.coco).toEqual({ items: [{ itemId: 'clover', quantity: 1 }], currency: 0 });
    expect(FIRST_GIFTS.lulu).toEqual({ items: [{ itemId: 'flower_seed', quantity: 2 }], currency: 0 });
    expect(FIRST_GIFTS.mango).toEqual({ items: [{ itemId: 'apple', quantity: 2 }], currency: 0 });
  });

  it('시간대마다 다른 인사, "또 왔네", 이야깃거리 4개 이상 — 빈 줄 없이', () => {
    for (const id of NEW) {
      const firstLines = [5, 13, 18, 23].map((hour) => pickDialogue(id, { ...base, hour, visits: 1 })[0]);
      expect(new Set(firstLines).size, id).toBe(4);
      const again = pickDialogue(id, { ...base, visits: 3, sinceLastTalkMs: 60_000 });
      expect(again).not.toEqual(pickDialogue(id, { ...base, visits: 3 }));
      expect(topicCount(id), id).toBeGreaterThanOrEqual(4);
      for (let visits = 1; visits <= topicCount(id) + 1; visits++) {
        for (const hour of [7, 14, 19, 2]) {
          const lines = pickDialogue(id, { ...base, visits, hour });
          expect(lines.length).toBeGreaterThan(2);
          for (const l of lines) {
            expect(l.trim().length, `${id} ${visits} ${hour}`).toBeGreaterThan(0);
            expect(l).not.toContain('{name}');
          }
        }
      }
    }
  });

  it('말투가 서로 다르다 (호두 "~다구", 코코 "~지요/~렴", 루루 "통!", 망고 "우끼")', () => {
    const all = (id: (typeof NEW)[number]) => text([...pickDialogue(id, { ...base, visits: 0 }), ...Array.from({ length: topicCount(id) }, (_, i) => text(pickDialogue(id, { ...base, visits: i + 1 })))]);
    expect(all('hodu')).toMatch(/다구/);
    expect(all('coco')).toMatch(/지요|렴/);
    expect(all('lulu')).toMatch(/통!/);
    expect(all('mango')).toMatch(/우끼/);
    // (호두가 망고 흉내로 "우끼!"를 말하는 이야기가 있어 다른 주민 말버릇은 루루의 "통!"만 확인)
    expect(all('hodu')).not.toMatch(/통!/);
    expect(all('mango')).not.toMatch(/통!|지요/);
  });

  it('가방 상황에 맞는 대사', () => {
    const inv = (itemId: string, quantity = 1) => ({ ...base, progress: { inventory: [{ itemId: itemId as never, quantity }] } });
    expect(text(pickDialogue('hodu', inv('iron_ore')))).toContain('광산');
    expect(text(pickDialogue('hodu', inv('gold_ore')))).toContain('금 광석');
    expect(text(pickDialogue('coco', inv('silver_coin')))).toContain('분수');
    expect(text(pickDialogue('mango', inv('apple')))).toContain('사과');
    expect(text(pickDialogue('mango', inv('raspberry')))).toContain('산딸기');
    expect(text(pickDialogue('lulu', inv('tulip', 5)))).toContain('배달');
  });
});

describe('나무 베기 (업데이트 4)', () => {
  const chop = GATHER_SPOTS.filter((s) => s.kind === 'chopTree');
  const props = new Map(WORLD_PROPS.props.map((p) => [p.id, p]));

  it('벨 수 있는 나무는 채집 나무(열매·도토리·솔방울)가 아닌 나머지 둥근 나무·소나무 전부', () => {
    expect(chop.length).toBeGreaterThan(40);
    const ids = new Set(GATHER_SPOTS.map((s) => s.id));
    expect(ids.size).toBe(GATHER_SPOTS.length); // 한 나무가 두 종류로 겹치지 않는다
    for (const p of WORLD_PROPS.props) {
      if (p.kind !== 'roundTree' && p.kind !== 'pineTree') continue;
      expect(getGatherSpot(p.id), p.id).toBeTruthy();
    }
    for (const s of chop) {
      const p = props.get(s.id)!;
      expect(['roundTree', 'pineTree']).toContain(p.kind);
      expect(p.kind === 'pineTree' && p.variant === 0).toBe(false);
      expect(p.kind === 'roundTree' && p.variant === 0).toBe(false);
      expect(p.kind === 'roundTree' && p.variant === 1 && p.z < -11.5).toBe(false);
    }
    // 기존(안쪽 땅) 채집 나무 수는 그대로. 업데이트 12 바깥 땅에서 더 생긴다 (과수원 사과나무 등)
    const inner = (kind: string) => GATHER_SPOTS.filter((s) => s.kind === kind && Math.hypot(s.x, s.z) < 29.5);
    expect(inner('fruitTree')).toHaveLength(6);
    expect(inner('oakTree')).toHaveLength(4);
    expect(inner('pineTree')).toHaveLength(9);
    expect(GATHER_SPOTS.filter((s) => s.kind === 'fruitTree').length).toBeGreaterThanOrEqual(6 + 13);
  });

  it('보상은 나뭇가지 정확히 10개 (난수와 상관없이)', () => {
    expect(CHOP_BRANCH_COUNT).toBe(10);
    for (const r of [0, 0.5, 0.999]) expect(gatherReward(chop[0], () => r)).toEqual({ items: [{ itemId: 'branch', quantity: 10 }], currency: 0 });
  });

  it('다시 자라는 시간은 항상 10~30분 (random 0 / 1 직전 포함)', () => {
    expect([CHOP_RESPAWN_MIN_MS, CHOP_RESPAWN_MAX_MS]).toEqual([600_000, 1_800_000]);
    expect(rollChopRespawnMs(() => 0)).toBe(600_000);
    expect(rollChopRespawnMs(() => 0.999_999_999)).toBe(1_800_000);
    expect(rollChopRespawnMs(() => 1)).toBe(1_800_000);
    expect(rollChopRespawnMs(() => -1)).toBe(600_000);
    for (let i = 0; i < 1000; i++) {
      const ms = rollChopRespawnMs(Math.random);
      expect(ms).toBeGreaterThanOrEqual(600_000);
      expect(ms).toBeLessThanOrEqual(1_800_000);
    }
  });

  it('다른 채집은 15~90초 그대로, 나무 베기만 10~30분', () => {
    expect([GATHER_RESPAWN_MIN_MS, GATHER_RESPAWN_MAX_MS]).toEqual([15_000, 90_000]);
    for (const kind of ['flower', 'fruitTree', 'berryBush', 'oakTree', 'pineTree', 'wildflower', 'mushroom', 'branch'] as const) {
      expect(rollRespawnMsFor(kind, () => 0)).toBe(15_000);
      expect(rollRespawnMsFor(kind, () => 0.999_999_999)).toBe(90_000);
    }
    expect(rollRespawnMsFor('chopTree', () => 0)).toBe(600_000);
  });

  it('도끼질 동작은 4초(도끼질 4번), 다른 채집은 기존 손 뻗기', () => {
    expect(gatherActionFor('chopTree')).toEqual({ action: 'chop', ms: CHOP_ACTION_MS });
    expect(CHOP_ACTION_MS).toBe(4000);
    expect(gatherActionFor('flower')).toEqual({ action: 'gather', ms: GATHER_ACTION_MS });
  });
});
