import { describe, expect, it } from 'vitest';
import { circleOverlapsCollider } from '../world/colliders';
import { ADVENTURE, ADVENTURE_MONSTER_HOMES, ADVENTURE_ORIGIN, adventureZoneAt, isInsideAdventure } from '../world/adventure';
import {
  MONSTERS,
  MONSTER_ATTACK_COOLDOWN_MS,
  MONSTER_ATTACK_RANGE,
  MONSTER_AGGRO_RANGE,
  MONSTER_KINDS,
  MONSTER_LEASH_RANGE,
  MONSTER_MAX,
  MONSTER_SPAWNS,
  isMonsterKind,
  monsterReward,
  monstersInZone,
  rollMonsterRespawnMs,
} from './monsters';

describe('몬스터 정의 (업데이트 8-3A)', () => {
  it('네 종류: 이름·HP·공격력·속도·동전이 지시서 표와 같다', () => {
    expect(MONSTER_KINDS).toEqual(['jelly', 'thornbean', 'shroomkin', 'pebblem']);
    const pick = (k: keyof typeof MONSTERS) => {
      const m = MONSTERS[k];
      return [m.name, m.hp, m.attack, m.speed, m.coins];
    };
    expect(pick('jelly')).toEqual(['말랑이', 20, 3, 1.6, [1, 1]]);
    expect(pick('thornbean')).toEqual(['가시콩', 35, 5, 2.0, [1, 2]]);
    expect(pick('shroomkin')).toEqual(['버섯도깨비', 60, 8, 1.8, [2, 3]]);
    expect(pick('pebblem')).toEqual(['돌돌이', 110, 12, 1.2, [3, 5]]);
    expect(isMonsterKind('jelly')).toBe(true);
    expect(isMonsterKind('dragon')).toBe(false);
    expect(isMonsterKind(3)).toBe(false);
  });

  it('공통 수치', () => {
    expect(MONSTER_AGGRO_RANGE).toBe(6);
    expect(MONSTER_LEASH_RANGE).toBe(12);
    expect(MONSTER_ATTACK_RANGE).toBe(1.4);
    expect(MONSTER_ATTACK_COOLDOWN_MS).toBe(1500);
    expect(rollMonsterRespawnMs(() => 0)).toBe(20_000);
    expect(rollMonsterRespawnMs(() => 1)).toBe(40_000);
  });

  it('자리: 최대 수 14, 모두 숲 안이고 막히지 않으며, 자기 구역에 사는 종류만 나온다', () => {
    expect(MONSTER_SPAWNS).toHaveLength(MONSTER_MAX);
    expect(MONSTER_SPAWNS.map((s) => ({ x: s.x - ADVENTURE_ORIGIN.x, z: s.z - ADVENTURE_ORIGIN.z }))).toEqual(ADVENTURE_MONSTER_HOMES);
    for (const s of MONSTER_SPAWNS) {
      expect(isInsideAdventure(s.x, s.z)).toBe(true);
      expect(MONSTERS[s.kind].zones).toContain(adventureZoneAt(s.x, s.z));
      expect(ADVENTURE.colliders.some((c) => circleOverlapsCollider(s.x, s.z, MONSTERS[s.kind].radius, c)), s.id).toBe(false);
      // 들어온 자리 바로 옆에서 쫓아오지 않는다
      expect(Math.hypot(s.x - ADVENTURE.spawn.x, s.z - ADVENTURE.spawn.z)).toBeGreaterThan(MONSTER_AGGRO_RANGE + 1);
    }
    expect(new Set(MONSTER_SPAWNS.map((s) => s.id)).size).toBe(MONSTER_MAX);
    expect(monstersInZone('meadow').sort()).toEqual(['jelly', 'thornbean']);
    expect(monstersInZone('forest').sort()).toEqual(['shroomkin', 'thornbean']);
    expect(monstersInZone('deep')).toEqual(['pebblem']);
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
});
