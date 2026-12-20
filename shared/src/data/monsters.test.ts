import { describe, expect, it } from 'vitest';
import { circleOverlapsCollider } from '../world/colliders';
import { ADVENTURE, ADVENTURE_ALL_MONSTER_HOMES, ADVENTURE_ORIGIN, adventureZoneAt, isInsideAdventure } from '../world/adventure';
import {
  FOREST_MONSTER_KINDS,
  MONSTERS,
  MONSTER_ATTACK_COOLDOWN_MS,
  MONSTER_ATTACK_RANGE,
  MONSTER_AGGRO_RANGE,
  MONSTER_KINDS,
  MONSTER_LEASH_RANGE,
  MONSTER_MAX,
  MONSTER_STRONG_RESPAWN_MS,
  monsterAttackRange,
  monsterGoneMessage,
  MONSTER_SPAWNS,
  isMonsterKind,
  monsterReward,
  monstersInZone,
  rollMonsterRespawnMs,
} from './monsters';

describe('몬스터 정의 (업데이트 8-3A)', () => {
  it('일곱 종류: 이름·HP·공격력·속도·동전이 지시서 표와 같다 (강한 몬스터 둘 + 업데이트 17 보스 포함)', () => {
    // 업데이트 23-C: 수정 동굴 다섯 종류가 뒤에 붙었다 (숲 일곱 종류는 그대로)
    expect(FOREST_MONSTER_KINDS).toEqual(['jelly', 'thornbean', 'shroomkin', 'pebblem', 'acornknight', 'mossgiant', 'elderoak']);
    expect(MONSTER_KINDS.slice(0, 7)).toEqual(FOREST_MONSTER_KINDS);
    const pick = (k: keyof typeof MONSTERS) => {
      const m = MONSTERS[k];
      return [m.name, m.hp, m.attack, m.speed, m.coins];
    };
    expect(pick('jelly')).toEqual(['말랑이', 20, 3, 1.6, [1, 1]]);
    expect(pick('thornbean')).toEqual(['가시콩', 35, 5, 2.0, [1, 2]]);
    expect(pick('shroomkin')).toEqual(['버섯도깨비', 60, 8, 1.8, [2, 3]]);
    expect(pick('pebblem')).toEqual(['돌돌이', 110, 12, 1.2, [3, 5]]);
    expect(pick('acornknight')).toEqual(['도토리 기사', 180, 15, 1.9, [5, 8]]);
    expect(pick('mossgiant')).toEqual(['이끼 거인', 380, 22, 1.3, [8, 10]]);
    expect(pick('elderoak')).toEqual(['숲지기 고목왕', 1500, 26, 1.5, [15, 20]]);
    expect(isMonsterKind('jelly')).toBe(true);
    expect(isMonsterKind('dragon')).toBe(false);
    expect(isMonsterKind(3)).toBe(false);
  });

  it('공통 수치', () => {
    expect(MONSTER_AGGRO_RANGE).toBe(6);
    expect(MONSTER_LEASH_RANGE).toBe(12);
    expect(MONSTER_ATTACK_RANGE).toBe(1.4);
    expect(MONSTER_ATTACK_COOLDOWN_MS).toBe(1500);
    // 더 자주 나오게: 12~24초
    expect(rollMonsterRespawnMs(() => 0)).toBe(12_000);
    expect(rollMonsterRespawnMs(() => 1)).toBe(24_000);
    expect(rollMonsterRespawnMs(() => 0, 'jelly')).toBe(12_000);
    // 강한 몬스터는 드물게: 1~1.5분
    expect(MONSTER_STRONG_RESPAWN_MS).toEqual([60_000, 90_000]);
    expect(rollMonsterRespawnMs(() => 0, 'acornknight')).toBe(60_000);
    expect(rollMonsterRespawnMs(() => 1, 'mossgiant')).toBe(90_000);
    // 몸이 큰 몬스터는 팔이 길다
    expect(monsterAttackRange(MONSTERS.jelly)).toBe(MONSTER_ATTACK_RANGE);
    expect(monsterAttackRange(MONSTERS.acornknight)).toBe(1.55);
    expect(monsterAttackRange(MONSTERS.mossgiant)).toBe(1.75);
  });

  it('자리: 최대 수 25 (예전 14 + 11), 모두 숲 안이고 막히지 않으며, 자기 구역에 사는 종류만 나온다', () => {
    expect(MONSTER_MAX).toBe(25);
    expect(MONSTER_SPAWNS).toHaveLength(MONSTER_MAX);
    expect(MONSTER_SPAWNS.map((s) => ({ x: s.x - ADVENTURE_ORIGIN.x, z: s.z - ADVENTURE_ORIGIN.z }))).toEqual(ADVENTURE_ALL_MONSTER_HOMES);
    // 예전 14 자리의 id·종류는 그대로
    expect(MONSTER_SPAWNS.slice(0, 14).map((s) => s.kind).join(',')).toBe(
      'jelly,jelly,jelly,jelly,thornbean,thornbean,thornbean,thornbean,shroomkin,shroomkin,shroomkin,pebblem,pebblem,pebblem',
    );
    // 강한 몬스터는 둘씩, 서로 멀리 떨어져 있다 (한꺼번에 몰려오지 않게)
    const strong = MONSTER_SPAWNS.filter((s) => MONSTERS[s.kind].strong);
    expect(strong.map((s) => s.kind).sort()).toEqual(['acornknight', 'acornknight', 'mossgiant', 'mossgiant']);
    for (const a of strong) for (const b of strong) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(MONSTER_AGGRO_RANGE + 4);
    for (const s of MONSTER_SPAWNS) {
      expect(isInsideAdventure(s.x, s.z)).toBe(true);
      expect(MONSTERS[s.kind].zones).toContain(adventureZoneAt(s.x, s.z));
      expect(ADVENTURE.colliders.some((c) => circleOverlapsCollider(s.x, s.z, MONSTERS[s.kind].radius, c)), s.id).toBe(false);
      // 들어온 자리 바로 옆에서 쫓아오지 않는다
      expect(Math.hypot(s.x - ADVENTURE.spawn.x, s.z - ADVENTURE.spawn.z)).toBeGreaterThan(MONSTER_AGGRO_RANGE + 1);
    }
    expect(new Set(MONSTER_SPAWNS.map((s) => s.id)).size).toBe(MONSTER_MAX);
    expect(monstersInZone('meadow').sort()).toEqual(['jelly', 'thornbean']);
    expect(monstersInZone('forest').sort()).toEqual(['acornknight', 'shroomkin', 'thornbean']);
    expect(monstersInZone('deep').sort()).toEqual(['mossgiant', 'pebblem']);
  });

  it('보상: 동전 개수 범위 + 추가 보상 확률 (업데이트 8-4: 복숭아·레몬 씨앗도 나온다)', () => {
    const coinsOf = (r: ReturnType<typeof monsterReward>) => r.items.find((i) => i.itemId === 'silver_coin')!.quantity;
    for (const k of MONSTER_KINDS) {
      const [min, max] = MONSTERS[k].coins;
      const low = monsterReward(k, () => 0);
      const high = monsterReward(k, () => 0.999);
      expect(coinsOf(low)).toBe(min);
      expect(low.coins).toBe(min);
      expect(coinsOf(high)).toBe(max);
      expect(high.items).toHaveLength(1); // 확률 0.999 → 추가 보상 없음
      expect(low.currency).toBe(0);
    }
    expect(monsterReward('thornbean', () => 0).items).toContainEqual({ itemId: 'branch', quantity: 2 });
    expect(monsterReward('pebblem', () => 0).items).toEqual(
      expect.arrayContaining([{ itemId: 'copper_ore', quantity: 1 }, { itemId: 'iron_ore', quantity: 1 }]),
    );
    expect(monsterReward('jelly', () => 0).items).toContainEqual({ itemId: 'flower_seed', quantity: 1 });
    expect(monsterReward('shroomkin', () => 0).items).toContainEqual({ itemId: 'lemon_seed', quantity: 1 });
    expect(monsterReward('pebblem', () => 0).items).toContainEqual({ itemId: 'peach_seed', quantity: 1 });
    expect(monsterReward('shroomkin', () => 0.06).items.map((i) => i.itemId)).not.toContain('lemon_seed'); // 5%
  });

  it('강한 몬스터: 더 세지만 보상이 더 크고, DB 보상 규칙(개수 1~10, 6가지 이하) 안이다', () => {
    const normal = FOREST_MONSTER_KINDS.filter((k) => !MONSTERS[k].strong);
    const maxNormal = (f: (k: (typeof normal)[number]) => number) => Math.max(...normal.map(f));
    for (const k of ['acornknight', 'mossgiant'] as const) {
      const m = MONSTERS[k];
      expect(m.strong).toBe(true);
      expect(m.hp).toBeGreaterThan(maxNormal((n) => MONSTERS[n].hp));
      expect(m.attack).toBeGreaterThan(maxNormal((n) => MONSTERS[n].attack));
      expect(m.coins[0]).toBeGreaterThanOrEqual(maxNormal((n) => MONSTERS[n].coins[1]));
      expect(m.drops.length + 1).toBeLessThanOrEqual(6);
      for (const d of m.drops) expect(d.quantity).toBeLessThanOrEqual(10);
      expect(m.coins[1]).toBeLessThanOrEqual(10);
    }
    expect(monsterReward('mossgiant', () => 0).items).toEqual([
      { itemId: 'silver_coin', quantity: 8 },
      { itemId: 'iron_ore', quantity: 2 },
      { itemId: 'gold_ore', quantity: 1 },
      { itemId: 'peach_seed', quantity: 1 },
      { itemId: 'diamond', quantity: 1 },
    ]);
    expect(monsterReward('acornknight', () => 0).items).toContainEqual({ itemId: 'peach', quantity: 1 });
    expect(monsterGoneMessage('mossgiant', 9)).toBe('✨ 퐁! 이끼 거인이 사라졌어요. 🪙 +9 큰 보상이에요!');
    expect(monsterGoneMessage('jelly', 1)).toBe('퐁! 말랑이가 사라졌어요. 🪙 +1');
  });
});
