import { describe, expect, it } from 'vitest';
import { circleOverlapsCollider } from '../world/colliders';
import { CAVE, CAVE_SPACE, caveZoneAt } from '../world/crystalCave';
import { ADVENTURE_SPACE } from '../world/adventure';
import {
  BOSSES,
  BOSS_KINDS,
  BOSS_RULES,
  BOSS_SPAWN,
  CRYSTAL_KING_REWARD,
  bossAlreadyMessageFor,
  bossById,
  bossEnterNoticeFor,
  bossInSpace,
  bossReward,
  bossRewardFor,
  bossRewardMessageFor,
  isBossKind,
} from './boss';
import {
  CAVE_BOSS_SPAWN,
  CAVE_MONSTER_KINDS,
  CAVE_MONSTER_SPAWNS,
  FOREST_MONSTER_KINDS,
  MONSTERS,
  MONSTER_KINDS,
  MONSTER_SPAWNS,
  monsterReward,
  spawnSpace,
} from './monsters';
import { isCollectibleId } from './items';
import { SPECIAL_TITLES } from './collectionRewards';
import { CAVE_KILLS_PER_HOUR, expectedCaveDiamondsPerHour, expectedDiamondsPerDay, expectedDiamondsPerKill } from './caveEstimate';

const seq = (values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length]!;
};

describe('업데이트 23-C: 수정 동굴 몬스터', () => {
  it('네 종류 + 보스: 지시서 표 값 (다이아몬드는 사용자 요청으로 6%·15%)', () => {
    const pick = (k: keyof typeof MONSTERS) => {
      const m = MONSTERS[k];
      return [m.name, m.hp, m.attack, m.coins];
    };
    expect(pick('crystalsnail')).toEqual(['수정달팽이', 260, 14, [4, 7]]);
    expect(pick('glowbat')).toEqual(['반딧박쥐', 200, 18, [4, 8]]);
    expect(pick('bluegolem')).toEqual(['푸른버섯골렘', 520, 22, [8, 14]]);
    expect(pick('crystalturtle')).toEqual(['수정거북', 900, 28, [12, 20]]);
    expect(pick('crystalking')).toEqual(['수정 골렘왕', 4000, 30, [40, 60]]);
    // 업데이트 24-A: 사용자 요청으로 다이아 확률 박쥐 5% · 골렘 15% · 거북 30%
    expect(MONSTERS.glowbat.drops.find((d) => d.itemId === 'diamond')?.chance).toBe(0.05);
    expect(MONSTERS.bluegolem.drops.find((d) => d.itemId === 'diamond')?.chance).toBe(0.15);
    expect(MONSTERS.crystalturtle.drops.find((d) => d.itemId === 'diamond')?.chance).toBe(0.3);
    expect(MONSTERS.crystalsnail.drops.some((d) => d.itemId === 'diamond')).toBe(false);
    expect(MONSTERS.glowbat.speed).toBeGreaterThan(MONSTERS.crystalsnail.speed);
    expect(MONSTERS.crystalturtle.speed).toBeLessThan(MONSTERS.bluegolem.speed);
  });

  it('id 는 DB 규칙(^[a-z]{1,20}$)에 맞고, 드롭은 실제 아이템이다', () => {
    for (const k of MONSTER_KINDS) {
      expect(k).toMatch(/^[a-z]{1,20}$/);
      for (const d of MONSTERS[k].drops) expect(isCollectibleId(d.itemId), d.itemId).toBe(true);
    }
  });

  it('동굴 몬스터는 숲에서 가장 센 자리 몬스터(이끼 거인 380)보다 단단하다 — 강한 둘은 훨씬 더', () => {
    const forestMax = Math.max(...FOREST_MONSTER_KINDS.filter((k) => !MONSTERS[k].boss).map((k) => MONSTERS[k].hp));
    expect(forestMax).toBe(380);
    for (const k of ['bluegolem', 'crystalturtle'] as const) expect(MONSTERS[k].hp).toBeGreaterThan(forestMax);
    for (const k of CAVE_MONSTER_KINDS) expect(MONSTERS[k].attack).toBeGreaterThan(MONSTERS.acornknight.attack - 2);
    expect(MONSTERS.crystalking.hp).toBeGreaterThan(MONSTERS.elderoak.hp * 2);
  });

  it('보상은 새 DB 함수 한도(아이템 8가지 이하, 개수 1~30, 도토리 0) 안이다', () => {
    for (const k of CAVE_MONSTER_KINDS.filter((x) => !MONSTERS[x].boss)) {
      const all = monsterReward(k, () => 0);
      expect(all.currency).toBe(0);
      expect(all.items.length).toBeLessThanOrEqual(8);
      for (const i of all.items) expect(i.quantity).toBeGreaterThanOrEqual(1);
      const max = monsterReward(k, () => 0.999999);
      for (const i of max.items) expect(i.quantity).toBeLessThanOrEqual(30);
    }
    expect(monsterReward('crystalturtle', () => 0).items).toContainEqual({ itemId: 'diamond', quantity: 1 });
  });

  it('자리 14곳은 동굴 공간 · 구역에 맞는 종류 · 막혀 있지 않음 · 숲 자리와 id 가 겹치지 않음', () => {
    expect(CAVE_MONSTER_SPAWNS).toHaveLength(14);
    const forestIds = new Set([...MONSTER_SPAWNS, BOSS_SPAWN].map((s) => s.id));
    for (const s of [...CAVE_MONSTER_SPAWNS, CAVE_BOSS_SPAWN]) {
      expect(spawnSpace(s)).toBe(CAVE_SPACE);
      expect(forestIds.has(s.id)).toBe(false);
      expect(MONSTERS[s.kind].zones).toContain(caveZoneAt(s.x, s.z));
      const r = MONSTERS[s.kind].radius;
      expect(CAVE.colliders.some((c) => circleOverlapsCollider(s.x, s.z, r, c)), s.id).toBe(false);
    }
    for (const s of MONSTER_SPAWNS) expect(spawnSpace(s)).toBe(ADVENTURE_SPACE);
    // 수정거북은 깊은 곳에만
    expect(CAVE_MONSTER_SPAWNS.filter((s) => s.kind === 'crystalturtle').every((s) => caveZoneAt(s.x, s.z) === 'depths')).toBe(true);
  });
});

describe('업데이트 23-C: 보스 여러 마리', () => {
  it('보스 표: 고목왕은 예전 값 그대로, 골렘왕은 동굴 보스 방', () => {
    expect(BOSS_KINDS).toEqual(['elderoak', 'crystalking']);
    expect(BOSSES.elderoak.rules).toBe(BOSS_RULES);
    expect(BOSSES.elderoak.spawn).toBe(BOSS_SPAWN);
    expect(BOSSES.elderoak.space).toBe(ADVENTURE_SPACE);
    expect(BOSSES.crystalking.space).toBe(CAVE_SPACE);
    expect(BOSSES.crystalking.id).toBe(CAVE_BOSS_SPAWN.id);
    expect(BOSSES.crystalking.rules.rain).toBeDefined();
    expect(BOSSES.elderoak.rules.rain).toBeUndefined();
    expect(bossById('boss-crystalking')?.kind).toBe('crystalking');
    expect(bossInSpace(CAVE_SPACE)?.kind).toBe('crystalking');
    expect(bossInSpace(ADVENTURE_SPACE)?.kind).toBe('elderoak');
    expect(bossInSpace('mine')).toBeUndefined();
    expect(isBossKind('crystalking')).toBe(true);
    expect(isBossKind('jelly')).toBe(false);
    for (const k of BOSS_KINDS) expect(MONSTERS[k].boss).toBe(true);
  });

  it('고목왕 보상은 bossReward 와 똑같다', () => {
    for (const together of [false, true]) {
      const r = seq([0.1, 0.2, 0.9]);
      const r2 = seq([0.1, 0.2, 0.9]);
      expect(bossRewardFor('elderoak', together, r)).toEqual(bossReward(together, r2));
    }
  });

  it('골렘왕 보상: 동전 40~60·도토리 300·금 광석 3·다이아 2~3, 함께 +10·+100·+1, 칭호 동굴 정복자 — 새 DB 함수 한도 안', () => {
    const low = bossRewardFor('crystalking', false, () => 0);
    expect(low).toMatchObject({ coins: 40, currency: 300, together: false, title: 'cave_conqueror' });
    expect(low.items).toEqual([
      { itemId: 'silver_coin', quantity: 40 },
      { itemId: 'gold_ore', quantity: 3 },
      { itemId: 'diamond', quantity: 2 },
    ]);
    const high = bossRewardFor('crystalking', true, () => 0.999999);
    expect(high.coins).toBe(70);
    expect(high.currency).toBe(400);
    expect(high.items).toContainEqual({ itemId: 'diamond', quantity: 4 });
    for (const r of [low, high]) {
      expect(r.currency).toBeLessThanOrEqual(600);
      expect(r.items.length).toBeLessThanOrEqual(10);
      for (const i of r.items) expect(i.quantity).toBeGreaterThanOrEqual(1);
      for (const i of r.items) expect(i.quantity).toBeLessThanOrEqual(99);
    }
    expect(SPECIAL_TITLES.find((t) => t.id === CRYSTAL_KING_REWARD.title)?.title).toBe('동굴 정복자');
    expect(bossReward(false, () => 0).title).toBeUndefined();
  });

  it('안내 문구', () => {
    const r = bossRewardFor('crystalking', true, () => 0);
    expect(bossRewardMessageFor('crystalking', r)).toBe('👑 퐁! 수정 골렘왕이 반짝 잠들었어요. 🪙 +50 · 🌰 +400 · 💎 +3 · 🤝 함께 보너스!');
    expect(bossAlreadyMessageFor('crystalking')).toContain('수정 골렘왕');
    expect(bossEnterNoticeFor('crystalking', true)).toContain('수정 골렘왕이');
    expect(bossEnterNoticeFor('crystalking', false)).toContain('수정 골렘왕은');
  });
});

describe('업데이트 23-C: 다이아몬드 기대량 (23-D 강화 비용과 맞추기)', () => {
  it('한 마리 기대값 = 확률 × 개수', () => {
    expect(expectedDiamondsPerKill('glowbat')).toBeCloseTo(0.05);
    expect(expectedDiamondsPerKill('bluegolem')).toBeCloseTo(0.15);
    expect(expectedDiamondsPerKill('crystalturtle')).toBeCloseTo(0.3);
    expect(expectedDiamondsPerKill('crystalsnail')).toBe(0);
  });

  it('업데이트 24-A: 동굴 한 시간 약 16개 (박쥐 25 · 골렘 40 · 거북 30 마리 가정), 하루 1~2시간 + 보스면 약 19~37개', () => {
    expect(CAVE_KILLS_PER_HOUR.glowbat).toBe(25);
    expect(CAVE_KILLS_PER_HOUR.bluegolem).toBe(40);
    expect(CAVE_KILLS_PER_HOUR.crystalturtle).toBe(30);
    const perHour = expectedCaveDiamondsPerHour();
    expect(perHour).toBeCloseTo(25 * 0.05 + 40 * 0.15 + 30 * 0.3);
    expect(perHour).toBeGreaterThan(15);
    expect(perHour).toBeLessThan(17);
    expect(expectedDiamondsPerDay(1)).toBeGreaterThanOrEqual(18);
    expect(expectedDiamondsPerDay(1)).toBeLessThanOrEqual(20);
    expect(expectedDiamondsPerDay(2, true)).toBeGreaterThanOrEqual(36);
    expect(expectedDiamondsPerDay(2, true)).toBeLessThanOrEqual(38);
  });

  it('업데이트 24-A: 다이아 굴림이 확률 바로 아래면 나오고, 확률과 같으면 안 나온다', () => {
    // 굴림 순서: 동전 → 드롭 표 순서 (금, 다이아). 금은 1 로 빗나가게 한다
    const roll = (kind: 'glowbat' | 'bluegolem' | 'crystalturtle', diamondRoll: number) => {
      const seq = [0, 1, diamondRoll];
      let i = 0;
      return monsterReward(kind, () => seq[i++] ?? 1).items.some((it) => it.itemId === 'diamond');
    };
    for (const [kind, p] of [['glowbat', 0.05], ['bluegolem', 0.15], ['crystalturtle', 0.3]] as const) {
      expect(roll(kind, p - 0.0001), kind).toBe(true);
      expect(roll(kind, p), kind).toBe(false);
    }
  });
});
