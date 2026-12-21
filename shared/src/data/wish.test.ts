import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import { circleOverlapsCollider } from '../world/colliders';
import { nearestUsableFurniture } from '../world/furnitureUse';
import { HOUSE_INTERIORS, INTERIOR_SPAWN_OFFSETS, getHouseInterior, isAtInteriorDoor } from '../world/interior';
import { PLAZA } from '../world/layout';
import {
  GATHER_INFO,
  GATHER_SPOTS,
  SILVER_COIN_REACH,
  SILVER_COIN_RESPAWN_MAX_MS,
  SILVER_COIN_RESPAWN_MIN_MS,
  gatherActionFor,
  gatherReward,
  gatherSpotSpace,
  rollRespawnMsFor,
} from './activities';
import { COLLECTIBLES, getCollectible } from './items';
import { SELL_PRICES } from './shop';
import { NO_COIN_MESSAGE, SILVER_COIN_ITEM, WISH, WISH_LINES, canThrowCoinFrom, rollWishGift, wishGiftReward, wishMessage } from './wish';

const seq = (...vals: number[]) => {
  let i = 0;
  return () => vals[Math.min(i++, vals.length - 1)];
};

describe('집 안의 은색 동전 (업데이트 1)', () => {
  const coins = GATHER_SPOTS.filter((s) => s.kind === 'silverCoin');

  it('은색 동전 아이템: 공용 정의가 있고, 팔 수 없다', () => {
    const def = getCollectible(SILVER_COIN_ITEM)!;
    expect(def).toMatchObject({ id: 'silver_coin', name: '은색 동전', emoji: '🪙', category: 'nature' });
    expect(def.description).toContain('분수');
    expect(COLLECTIBLES.find((c) => c.id === 'silver_coin')).not.toHaveProperty('sellable');
    expect(SELL_PRICES).not.toHaveProperty('silver_coin');
  });

  it('공용 집마다 3곳, 모두 6곳. id 는 겹치지 않고 그 집 공간에 속한다', () => {
    expect(coins).toHaveLength(6);
    for (const h of HOUSE_INTERIORS) {
      const mine = coins.filter((s) => gatherSpotSpace(s) === h.id);
      expect(mine.map((s) => s.id)).toEqual([0, 1, 2].map((i) => `coin-${h.id}-${i}`));
    }
    expect(new Set(GATHER_SPOTS.map((s) => s.id)).size).toBe(GATHER_SPOTS.length);
    // DB 의 채집 장소 id 규칙 (gather_cooldowns.spot_id)
    for (const s of coins) expect(s.id).toMatch(/^[a-zA-Z0-9_-]{1,40}$/);
    // 마을 채집 장소는 공간이 없다 (마을)
    for (const s of GATHER_SPOTS.filter((g) => g.kind !== 'silverCoin' && !g.id.startsWith('ore-') && !g.id.startsWith('ore2-'))) expect(gatherSpotSpace(s)).toBe('');
    // 기존 장소 순서 뒤에 붙는다
    expect(GATHER_SPOTS.filter((s) => !s.id.startsWith('ore-') && !s.id.startsWith('ore2-')).slice(-6)).toEqual(coins);
  });

  it('방 안 걸을 수 있는 곳: 가구와 겹치지 않고, 현관문·들어온 자리 후보와 떨어져 있고, 손이 닿는다', () => {
    for (const s of coins) {
      const h = getHouseInterior(gatherSpotSpace(s))!;
      expect(h, s.id).not.toBeNull();
      const { minX, maxX, minZ, maxZ } = h.bounds;
      expect(s.x > minX + 0.6 && s.x < maxX - 0.6 && s.z > minZ + 0.6 && s.z < maxZ - 0.6, s.id).toBe(true);
      // 동전 둘레까지 가구·벽이 없다 → 캐릭터가 동전 위에 설 수 있다
      expect(h.colliders.some((c) => circleOverlapsCollider(s.x, s.z, PLAYER_RADIUS + 0.15, c)), s.id).toBe(false);
      expect(isAtInteriorDoor(h, s.x, s.z), s.id).toBe(false);
      expect(Math.hypot(h.door.x - s.x, h.door.z - s.z), s.id).toBeGreaterThan(2);
      for (const o of INTERIOR_SPAWN_OFFSETS) expect(Math.hypot(h.spawn.x + o - s.x, h.spawn.z - s.z), s.id).toBeGreaterThan(1.4);
      for (const f of h.furniture) expect(Math.hypot(h.origin.x + f.x - s.x, h.origin.z + f.z - s.z), `${s.id} ${f.kind}`).toBeGreaterThan(0.85);
      expect(s.reach).toBe(SILVER_COIN_REACH);
      // 앉기·눕기 가구 가장자리에서 1.6 이상: 동전 곁에 서면 가구 버튼(가장자리 0.85 안)이 뜨지 않고 동전 버튼이 뜬다
      expect(nearestUsableFurniture(h.id, s.x, s.z, 1.6), s.id).toBeNull();
    }
  });

  it('주우면 은색 동전 1개 (난수와 상관없이), 손 뻗기 동작, 라벨 "동전 줍기"', () => {
    for (const r of [0, 0.5, 0.999]) expect(gatherReward(coins[0], () => r)).toEqual({ items: [{ itemId: 'silver_coin', quantity: 1 }], currency: 0 });
    expect(gatherActionFor('silverCoin').action).toBe('gather');
    expect(GATHER_INFO.silverCoin.label).toContain('동전 줍기');
  });

  it('다시 나타나는 시간은 항상 5~10분 (random 0 / 1 직전 / 범위 밖 포함). 다른 종류는 그대로', () => {
    expect(rollRespawnMsFor('silverCoin', () => 0)).toBe(SILVER_COIN_RESPAWN_MIN_MS);
    expect(rollRespawnMsFor('silverCoin', () => 0.9999999)).toBe(SILVER_COIN_RESPAWN_MAX_MS);
    expect(rollRespawnMsFor('silverCoin', () => 5)).toBe(SILVER_COIN_RESPAWN_MAX_MS);
    expect(rollRespawnMsFor('silverCoin', () => -1)).toBe(SILVER_COIN_RESPAWN_MIN_MS);
    for (let i = 0; i < 200; i++) {
      const ms = rollRespawnMsFor('silverCoin', Math.random);
      expect(ms).toBeGreaterThanOrEqual(5 * 60_000);
      expect(ms).toBeLessThanOrEqual(10 * 60_000);
    }
    expect(rollRespawnMsFor('flower', () => 0)).toBe(15_000);
    expect(rollRespawnMsFor('chopTree', () => 0)).toBe(600_000);
  });
});

describe('분수에 동전 던지기 (업데이트 1)', () => {
  it('분수 둘레 (분수 반지름 + 0.3 ~ + 2.0) 에서만 던질 수 있다', () => {
    expect(WISH.minDist).toBeCloseTo(PLAZA.fountainRadius + 0.3);
    expect(WISH.maxDist).toBeCloseTo(PLAZA.fountainRadius + 2.0);
    expect(canThrowCoinFrom(PLAZA.x, PLAZA.z + PLAZA.fountainRadius + 1)).toBe(true);
    expect(canThrowCoinFrom(PLAZA.x + PLAZA.fountainRadius + 0.31, PLAZA.z)).toBe(true);
    expect(canThrowCoinFrom(PLAZA.x - PLAZA.fountainRadius - 1.99, PLAZA.z)).toBe(true);
    expect(canThrowCoinFrom(PLAZA.x, PLAZA.z + PLAZA.fountainRadius + 0.1)).toBe(false); // 분수 안·턱
    expect(canThrowCoinFrom(PLAZA.x, PLAZA.z - PLAZA.fountainRadius - 2.2)).toBe(false); // 너무 멂
    expect(canThrowCoinFrom(100, 0)).toBe(false); // 집 안 좌표
    expect(WISH.cooldownMs).toBe(3000);
  });

  it('선물: 10% 확률, 그중 네잎클로버 30% / 도토리 3~8개', () => {
    expect(rollWishGift(seq(0.1))).toEqual({ kind: 'none' });
    expect(rollWishGift(seq(0.99))).toEqual({ kind: 'none' });
    expect(rollWishGift(seq(0.05, 0.1))).toEqual({ kind: 'clover' });
    expect(rollWishGift(seq(0.05, 0.5, 0))).toEqual({ kind: 'acorn', amount: 3 });
    expect(rollWishGift(seq(0.05, 0.5, 0.9999999))).toEqual({ kind: 'acorn', amount: 8 });
    expect(rollWishGift(seq(0.05, 0.5, 7))).toEqual({ kind: 'acorn', amount: 8 });
    let gifts = 0;
    for (let i = 0; i < 4000; i++) {
      const g = rollWishGift(Math.random);
      if (g.kind === 'acorn') expect(g.amount >= 3 && g.amount <= 8).toBe(true);
      if (g.kind !== 'none') gifts++;
    }
    expect(gifts / 4000).toBeGreaterThan(0.06);
    expect(gifts / 4000).toBeLessThan(0.14);
  });

  it('선물 보상과 멘트', () => {
    expect(wishGiftReward({ kind: 'none' })).toEqual({ items: [], currency: 0 });
    expect(wishGiftReward({ kind: 'acorn', amount: 5 })).toEqual({ items: [], currency: 5 });
    expect(wishGiftReward({ kind: 'clover' })).toEqual({ items: [{ itemId: 'clover', quantity: 1 }], currency: 0 });
    expect(WISH_LINES).toHaveLength(9);
    expect(wishMessage({ kind: 'none' }, () => 0)).toBe(WISH_LINES[0]);
    expect(wishMessage({ kind: 'none' }, () => 0.9999999)).toBe(WISH_LINES[8]);
    expect(wishMessage({ kind: 'none' }, () => 3)).toBe(WISH_LINES[8]);
    expect(wishMessage({ kind: 'acorn', amount: 6 }, () => 0)).toBe('어? 분수 바닥에서 무언가 반짝여요! 🌰 도토리 6개를 받았어요!');
    expect(wishMessage({ kind: 'clover' }, () => 0)).toContain('네잎클로버');
    expect(NO_COIN_MESSAGE).toBe('은색 동전이 없어요. 집 안을 찾아보세요!');
  });
});
