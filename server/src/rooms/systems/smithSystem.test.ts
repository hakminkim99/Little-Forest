/**
 * 업데이트 8-3C — 대장간 시스템 (거리·공간·등급 확인, 한 번에 하나, 성공하면 장비 반영). DB 는 가짜.
 */
import { describe, expect, it } from 'vitest';
import type { Client } from '@colyseus/core';
import { EVENT, SMITH_ID, type Equipment, type EquipmentSlot } from '@little-forest/shared';
import { PlayerState } from '../schema/VillageState';
import { SmithSystem } from './smithSystem';
import type { SmithRepo, SmithCraftResult } from '../../db/smithRepo';

const SMITH_AT = { x: -22, z: -1 };

function setup(result: (slot: EquipmentSlot, toTier: number) => SmithCraftResult = (slot, toTier) => ({
  ok: true,
  slot,
  tier: toTier as never,
  equipment: { weapon: slot === 'weapon' ? (toTier as never) : 0, armor: slot === 'armor' ? (toTier as never) : 0 },
  progress: { currency: 0, inventory: [] } as never,
})) {
  const calls: { slot: EquipmentSlot; toTier: number }[] = [];
  let release: (() => void) | null = null;
  let hold = false;
  const repo = {
    equipment: async () => ({ weapon: 0, armor: 0 }),
    craft: async (_u: string, _v: string, _r: string, slot: EquipmentSlot, toTier: number) => {
      calls.push({ slot, toTier });
      if (hold) await new Promise<void>((r) => (release = r));
      return result(slot, toTier);
    },
  } as unknown as SmithRepo;
  const applied: { userId: string; eq: Equipment }[] = [];
  const progress: string[] = [];
  const smith = new SmithSystem({
    villageId: 'v',
    repo,
    villagerPosition: (id) => (id === SMITH_ID ? SMITH_AT : null),
    sendProgress: (userId) => progress.push(userId),
    applyEquipment: (userId, eq) => applied.push({ userId, eq }),
  });
  const sent: { type: string; payload: any }[] = [];
  const client = { sessionId: 's', send: (type: string, payload: unknown) => sent.push({ type, payload }) } as unknown as Client;
  const player = new PlayerState({ userId: 'u', name: 'x', species: 'rabbit', colorId: 'snow', x: SMITH_AT.x + 1, z: SMITH_AT.z, rotY: 0, moving: false, emote: '', lastInputSeq: 0, connected: true, action: '', jumpSeq: 0, space: '' });
  return { smith, client, player, sent, calls, applied, progress, holdNext: () => (hold = true), release: () => release?.() };
}

const rid = () => crypto.randomUUID();
const results = (sent: { type: string; payload: any }[]) => sent.filter((s) => s.type === EVENT.SMITH_RESULT).map((s) => s.payload);

describe('SmithSystem (업데이트 8-3C)', () => {
  it('뚝딱 가까이에서 열면 지금 장비를 알려 준다, 멀거나 집·숲 안이면 거절', () => {
    const { smith, client, player, sent } = setup();
    player.weaponTier = 2;
    smith.open(client, player);
    expect(sent.at(-1)).toEqual({ type: EVENT.SMITH_STATE, payload: { ok: true, equipment: { weapon: 2, armor: 0 } } });
    player.x += 5;
    smith.open(client, player);
    expect(sent.at(-1)!.payload).toMatchObject({ ok: false });
    expect(sent.at(-1)!.payload.reason).toContain('가까이');
    player.x -= 5;
    player.space = 'adventure';
    smith.open(client, player);
    expect(sent.at(-1)!.payload.ok).toBe(false);
  });

  it('성공하면 장비를 반영하고 가방을 보내고, 뚝딱 멘트로 답한다', async () => {
    const { smith, client, player, sent, applied, progress } = setup();
    await smith.craft(client, player, { requestId: rid(), slot: 'weapon', toTier: 1 });
    expect(applied).toEqual([{ userId: 'u', eq: { weapon: 1, armor: 0 } }]);
    expect(progress).toEqual(['u']);
    const r = results(sent)[0];
    expect(r).toMatchObject({ ok: true, slot: 'weapon', tier: 1 });
    expect(r.message).toContain('…좋군. 잘 어울린다.');
  });

  it('지금 등급 + 1 이 아니면 DB 에 가지 않고 거절 (등급 건너뛰기 X)', async () => {
    const { smith, client, player, sent, calls } = setup();
    player.weaponTier = 1;
    await smith.craft(client, player, { requestId: rid(), slot: 'weapon', toTier: 3 });
    player.armorTier = 5;
    await smith.craft(client, player, { requestId: rid(), slot: 'armor', toTier: 5 });
    expect(calls).toHaveLength(0);
    expect(results(sent).map((r) => r.code)).toEqual(['wrong_tier', 'max_tier']);
  });

  it('재료가 모자라면 DB 거절 그대로 (장비 안 바뀜)', async () => {
    const { smith, client, player, sent, applied } = setup(() => ({ ok: false, code: 'not_enough_items' }));
    await smith.craft(client, player, { requestId: rid(), slot: 'armor', toTier: 1 });
    expect(applied).toHaveLength(0);
    expect(results(sent)[0]).toMatchObject({ ok: false, code: 'not_enough_items', message: '재료가 조금 모자라요.' });
  });

  it('같은 사람의 만들기는 한 번에 하나', async () => {
    const { smith, client, player, sent, calls, holdNext, release } = setup();
    holdNext();
    const first = smith.craft(client, player, { requestId: rid(), slot: 'weapon', toTier: 1 });
    await smith.craft(client, player, { requestId: rid(), slot: 'armor', toTier: 1 });
    expect(results(sent)[0].code).toBe('busy');
    await Promise.resolve();
    release();
    await first;
    expect(calls).toHaveLength(1);
  });
});
