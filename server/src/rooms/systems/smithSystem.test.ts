/**
 * 업데이트 8-3C — 대장간 시스템 (거리·공간·등급 확인, 한 번에 하나, 성공하면 장비 반영). DB 는 가짜.
 */
import { describe, expect, it } from 'vitest';
import type { Client } from '@colyseus/core';
import { EVENT, SMITH_ID, toolsToMask, type Equipment, type EquipmentSlot } from '@little-forest/shared';
import { PlayerState } from '../schema/VillageState';
import { SmithSystem } from './smithSystem';
import type { SmithRepo, SmithCraftResult, SmithMakeResult } from '../../db/smithRepo';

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
    expect(sent.at(-1)).toEqual({ type: EVENT.SMITH_STATE, payload: { ok: true, equipment: { weapon: 2, armor: 0, weaponPlus: 0, tools: [] } } });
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

describe('SmithSystem 칼 강화 (업데이트 23-D)', () => {
  function enhanceSetup(random: number, dbResult?: (from: number, success: boolean) => unknown) {
    const calls: { from: number; success: boolean }[] = [];
    let t = 10_000;
    const announced: string[] = [];
    const applied: Equipment[] = [];
    const repo = {
      enhance: async (_u: string, _v: string, _r: string, from: number, success: boolean) => {
        calls.push({ from, success });
        if (dbResult) return dbResult(from, success);
        const to = success ? from + 1 : from <= 1 ? from : from - 1;
        return { ok: true, success, fromPlus: from, toPlus: to, equipment: { weapon: 5, armor: 0, weaponPlus: to }, progress: { currency: 0, inventory: [] } };
      },
    } as unknown as SmithRepo;
    const smith = new SmithSystem({
      villageId: 'v',
      repo,
      villagerPosition: (id) => (id === SMITH_ID ? SMITH_AT : null),
      sendProgress: () => undefined,
      applyEquipment: (_u, eq) => applied.push(eq),
      random: () => random,
      now: () => t,
      announceMagicSword: (sid) => announced.push(sid),
    });
    const sent: { type: string; payload: any }[] = [];
    const client = { sessionId: 's', send: (type: string, payload: unknown) => sent.push({ type, payload }) } as unknown as Client;
    const player = new PlayerState({ userId: 'u', name: 'x', species: 'rabbit', colorId: 'snow', x: SMITH_AT.x + 1, z: SMITH_AT.z, rotY: 0, moving: false, emote: '', lastInputSeq: 0, connected: true, action: '', jumpSeq: 0, space: '' });
    player.weaponTier = 5;
    const last = () => sent.filter((s) => s.type === EVENT.ENHANCE_RESULT).at(-1)!.payload;
    return { smith, client, player, calls, announced, applied, last, tick: (ms: number) => (t += ms) };
  }

  it('서버가 지금 수치로 굴린다: 성공 → +1, 실패 → 한 단계 아래', async () => {
    const s = enhanceSetup(0);
    s.player.weaponPlus = 4;
    await s.smith.enhance(s.client, s.player, { requestId: rid() });
    expect(s.calls).toEqual([{ from: 4, success: true }]);
    expect(s.last()).toMatchObject({ ok: true, success: true, toPlus: 5 });
    const f = enhanceSetup(0.99);
    f.player.weaponPlus = 4;
    await f.smith.enhance(f.client, f.player, { requestId: rid() });
    expect(f.last()).toMatchObject({ ok: true, success: false, toPlus: 3 });
    expect(f.last().message).toContain('흠… 다음엔 될 거다.');
  });

  it('다이아 칼이 아니거나 +10 이면 DB 에 가지 않는다, 연타는 쿨다운', async () => {
    const s = enhanceSetup(0);
    s.player.weaponTier = 4;
    await s.smith.enhance(s.client, s.player, { requestId: rid() });
    expect(s.last()).toMatchObject({ ok: false, code: 'not_diamond' });
    s.player.weaponTier = 5;
    s.player.weaponPlus = 10;
    await s.smith.enhance(s.client, s.player, { requestId: rid() });
    expect(s.last()).toMatchObject({ ok: false, code: 'max_plus' });
    s.player.weaponPlus = 0;
    await s.smith.enhance(s.client, s.player, { requestId: rid() });
    await s.smith.enhance(s.client, s.player, { requestId: rid() });
    expect(s.last()).toMatchObject({ ok: false, code: 'cooldown' });
    s.tick(1500);
    await s.smith.enhance(s.client, s.player, { requestId: rid() });
    expect(s.calls).toHaveLength(2);
  });

  it('+10 이 되면 한 번만 알리고, 같은 요청 되풀이(duplicate)는 알리지 않는다', async () => {
    const s = enhanceSetup(0);
    s.player.weaponPlus = 9;
    await s.smith.enhance(s.client, s.player, { requestId: rid() });
    expect(s.last()).toMatchObject({ ok: true, magicSword: true });
    expect(s.announced).toEqual(['s']);
    const d = enhanceSetup(0, () => ({ ok: true, duplicate: true, success: true, fromPlus: 9, toPlus: 10, equipment: { weapon: 5, armor: 0, weaponPlus: 10 }, progress: { currency: 0, inventory: [] } }));
    d.player.weaponPlus = 9;
    await d.smith.enhance(d.client, d.player, { requestId: rid() });
    expect(d.announced).toEqual([]);
  });

  it('재료가 모자라면 DB 답대로 거절하고 장비는 그대로', async () => {
    const s = enhanceSetup(0, () => ({ ok: false, code: 'not_enough_items' }));
    await s.smith.enhance(s.client, s.player, { requestId: rid() });
    expect(s.last()).toMatchObject({ ok: false, code: 'not_enough_items' });
    expect(s.applied).toEqual([]);
  });
});

describe('SmithSystem 구리·철 도구·장식물 (업데이트 25-B)', () => {
  function makeSetup(result: (itemId: string) => SmithMakeResult) {
    const base = setup();
    const calls: string[] = [];
    (base.smith as unknown as { host: { repo: SmithRepo } }).host.repo = {
      make: async (_u: string, _v: string, _r: string, itemId: string) => {
        calls.push(itemId);
        return result(itemId);
      },
    } as unknown as SmithRepo;
    return { ...base, calls };
  }
  const ok = (itemId: string, tools: string[] = []): SmithMakeResult => ({
    ok: true,
    itemId: itemId as never,
    kind: itemId.includes('lantern') || itemId.includes('weathervane') ? 'decoration' : 'tool',
    equipment: { weapon: 0, armor: 0, weaponPlus: 0, tools: tools as never },
    progress: { currency: 0, inventory: [] } as never,
  });
  const makes = (sent: { type: string; payload: any }[]) => sent.filter((s) => s.type === EVENT.SMITH_MAKE_RESULT).map((s) => s.payload);

  it('도구를 만들면 장비(도구 목록)를 반영하고 가방을 보내고 이름을 알려 준다', async () => {
    const { smith, client, player, sent, calls, applied, progress } = makeSetup((id) => ok(id, [id]));
    await smith.make(client, player, { requestId: rid(), itemId: 'iron_pickaxe' });
    expect(calls).toEqual(['iron_pickaxe']);
    expect(applied.at(-1)!.eq.tools).toEqual(['iron_pickaxe']);
    expect(progress).toEqual(['u']);
    expect(makes(sent).at(-1)).toMatchObject({ ok: true, itemId: 'iron_pickaxe' });
    expect(makes(sent).at(-1).message).toContain('철 곡괭이');
  });

  it('이미 가진 도구·모르는 물건·뚝딱과 멀면 DB 에 가지 않고 거절', async () => {
    const { smith, client, player, sent, calls } = makeSetup((id) => ok(id));
    player.tools = toolsToMask(['sturdy_rod']);
    await smith.make(client, player, { requestId: rid(), itemId: 'sturdy_rod' });
    expect(makes(sent).at(-1)).toMatchObject({ ok: false, code: 'already_have' });
    await smith.make(client, player, { requestId: rid(), itemId: 'diamond' as never });
    expect(makes(sent).at(-1)).toMatchObject({ ok: false, code: 'unknown_item' });
    player.x += 6;
    await smith.make(client, player, { requestId: rid(), itemId: 'copper_lantern' });
    expect(makes(sent).at(-1)).toMatchObject({ ok: false, code: 'not_allowed' });
    expect(calls).toEqual([]);
  });

  it('장식물은 이미 있어도 또 만들 수 있고, 재료가 모자라면 DB 답대로 거절', async () => {
    let enough = true;
    const { smith, client, player, sent, calls, applied } = makeSetup((id) => (enough ? ok(id) : { ok: false, code: 'not_enough_items' }));
    await smith.make(client, player, { requestId: rid(), itemId: 'copper_lantern' });
    await smith.make(client, player, { requestId: rid(), itemId: 'copper_lantern' });
    expect(makes(sent).filter((r) => r.ok)).toHaveLength(2);
    expect(makes(sent).at(-1).message).toContain('마을에 놓아');
    enough = false;
    await smith.make(client, player, { requestId: rid(), itemId: 'iron_weathervane' });
    expect(makes(sent).at(-1)).toMatchObject({ ok: false, code: 'not_enough_items', message: '재료가 조금 모자라요.' });
    expect(calls).toHaveLength(3);
    expect(applied).toHaveLength(2);
  });
});
