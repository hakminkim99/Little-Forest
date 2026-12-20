import { describe, expect, it } from 'vitest';
import { circleOverlapsCollider } from '../world/colliders';
import { ADVENTURE, ADVENTURE_ALL_MONSTER_HOMES, ADVENTURE_BOSS_ARENA_RADIUS, ADVENTURE_BOSS_HOME, ADVENTURE_ORIGIN, ADVENTURE_PROPS, ADVENTURE_PROPS_BEFORE_PORTAL, adventureZoneAt } from '../world/adventure';
import {
  BOSS_ALREADY_MESSAGE,
  BOSS_ID,
  BOSS_KIND,
  BOSS_REWARD,
  BOSS_RULES,
  BOSS_SPAWN,
  BOSS_TOGETHER_MIN,
  bossDayKey,
  bossEnterNotice,
  bossReward,
  bossRewardMessage,
  nextBossAt,
} from './boss';
import { FOREST_MONSTER_KINDS, MONSTERS, MONSTER_KINDS, MONSTER_SPAWNS } from './monsters';
import { isCollectibleId } from './items';

describe('보스 숲지기 고목왕 (업데이트 17)', () => {
  it('강한 몬스터보다 한 단계 위 (체력·공격력·보상 모두 더 크다)', () => {
    const boss = MONSTERS[BOSS_KIND];
    expect(boss.boss).toBe(true);
    const strong = FOREST_MONSTER_KINDS.filter((k) => MONSTERS[k].strong && !MONSTERS[k].boss);
    expect(strong.sort()).toEqual(['acornknight', 'mossgiant']);
    for (const k of strong) {
      expect(boss.hp).toBeGreaterThanOrEqual(MONSTERS[k].hp * 3);
      expect(boss.attack).toBeGreaterThan(MONSTERS[k].attack);
      expect(boss.coins[0]).toBeGreaterThan(MONSTERS[k].coins[1]);
    }
    // 하루 한 번 보상은 bossReward 로만 (자리 몬스터 보상표는 비어 있다)
    expect(boss.drops).toEqual([]);
  });

  it('깊은 숲 끝 공터에 하나: 자리 몬스터 목록과 따로, 공터 안에 나무·바위가 없다', () => {
    expect(BOSS_SPAWN).toEqual({ id: BOSS_ID, kind: BOSS_KIND, x: ADVENTURE_ORIGIN.x + 15, z: ADVENTURE_ORIGIN.z - 27.5 });
    expect(MONSTER_SPAWNS.some((s) => s.kind === BOSS_KIND || s.id === BOSS_ID)).toBe(false);
    expect(adventureZoneAt(BOSS_SPAWN.x, BOSS_SPAWN.z)).toBe('deep');
    for (const p of ADVENTURE_PROPS) {
      expect(Math.hypot(p.x - ADVENTURE_BOSS_HOME.x, p.z - ADVENTURE_BOSS_HOME.z) - p.r, p.id).toBeGreaterThanOrEqual(ADVENTURE_BOSS_ARENA_RADIUS);
    }
    const r = MONSTERS[BOSS_KIND].radius;
    expect(ADVENTURE.colliders.some((c) => circleOverlapsCollider(BOSS_SPAWN.x, BOSS_SPAWN.z, r, c))).toBe(false);
    // 다른 몬스터 자리와 너무 붙어 있지 않다 (보스 싸움에 자꾸 끼어들지 않게)
    for (const h of ADVENTURE_ALL_MONSTER_HOMES) {
      expect(Math.hypot(h.x - ADVENTURE_BOSS_HOME.x, h.z - ADVENTURE_BOSS_HOME.z)).toBeGreaterThan(7);
    }
  });

  it('보스 공터 때문에 다른 나무·바위 id 와 자리는 바뀌지 않는다 (빼기만 했다)', () => {
    // 업데이트 15 까지의 나무 수는 96, 공터에서 4 그루를 뺐다 (업데이트 23-C 포탈 전 목록)
    expect(ADVENTURE_PROPS_BEFORE_PORTAL).toHaveLength(92);
    const ids = new Set(ADVENTURE_PROPS_BEFORE_PORTAL.map((p) => p.id));
    expect(ids.size).toBe(92);
    // 다른 곳 나무(번호가 공터 나무보다 뒤인 것 포함)는 id 그대로
    expect(ids.has('adv-pine-95')).toBe(true);
    expect(ids.has('adv-pine-60')).toBe(true);
  });

  it('하루 = 한국 날짜: 0시(KST = 전날 15시 UTC)에 날짜가 바뀌고 그때 다시 나타난다', () => {
    const beforeMidnight = Date.UTC(2026, 11, 15, 14, 59, 59); // KST 12/15 23:59:59
    const midnight = Date.UTC(2026, 11, 15, 15, 0, 0); // KST 12/16 00:00
    expect(bossDayKey(beforeMidnight)).toBe('2026-12-15');
    expect(bossDayKey(midnight)).toBe('2026-12-16');
    expect(nextBossAt(beforeMidnight)).toBe(midnight);
    expect(nextBossAt(midnight)).toBe(midnight + 24 * 3600_000);
    expect(nextBossAt(Date.UTC(2026, 11, 15, 3, 0, 0))).toBe(midnight); // KST 12/15 정오
  });

  it('보상: 혼자도 크고, 함께 잡으면 보너스. DB 규칙(8가지 이하, 개수 1~30, 도토리 0~300) 안이다', () => {
    const solo = bossReward(false, () => 0.99);
    expect(solo.coins).toBe(20);
    expect(solo.currency).toBe(BOSS_REWARD.acorns);
    expect(solo.items.find((i) => i.itemId === 'diamond')).toBeUndefined();
    expect(solo.items).toContainEqual({ itemId: 'gold_ore', quantity: 2 });

    const lucky = bossReward(false, () => 0);
    expect(lucky.coins).toBe(15);
    expect(lucky.items).toContainEqual({ itemId: 'diamond', quantity: 1 });

    const together = bossReward(true, () => 0);
    expect(together.together).toBe(true);
    expect(together.coins).toBe(20);
    expect(together.currency).toBe(250);
    expect(together.items).toContainEqual({ itemId: 'diamond', quantity: 2 });
    expect(bossReward(true, () => 0.99).items).toContainEqual({ itemId: 'diamond', quantity: 1 });

    for (const r of [solo, lucky, together, bossReward(true, () => 0.99)]) {
      expect(r.items.length).toBeLessThanOrEqual(8);
      expect(r.currency).toBeGreaterThanOrEqual(0);
      expect(r.currency).toBeLessThanOrEqual(300);
      for (const i of r.items) {
        expect(isCollectibleId(i.itemId)).toBe(true);
        expect(i.quantity).toBeGreaterThanOrEqual(1);
        expect(i.quantity).toBeLessThanOrEqual(30);
      }
      expect(r.items.find((i) => i.itemId === 'silver_coin')?.quantity).toBe(r.coins);
    }
    expect(BOSS_TOGETHER_MIN).toBe(2);
  });

  it('땅 쿵: 피할 시간이 있고, 보통 공격보다 드물다', () => {
    expect(BOSS_RULES.slam.windupMs).toBeGreaterThanOrEqual(1000);
    expect(BOSS_RULES.slam.everyMs).toBeGreaterThan(BOSS_RULES.attackCooldownMs * 3);
    expect(BOSS_RULES.slam.radius).toBeLessThan(BOSS_RULES.aggroRange);
  });

  it('안내 문구', () => {
    expect(bossRewardMessage({ coins: 18, currency: 150, together: false })).toBe('👑 퐁! 숲지기 고목왕이 쿨쿨 잠들었어요. 🪙 +18 · 🌰 +150');
    expect(bossRewardMessage({ coins: 23, currency: 250, together: true })).toContain('🤝 함께 보너스!');
    expect(BOSS_ALREADY_MESSAGE).toContain('하루에 한 번');
    expect(bossEnterNotice(true)).toContain('나타났어요');
    expect(bossEnterNotice(false)).toContain('내일 0시');
  });
});
