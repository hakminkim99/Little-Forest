/**
 * 업데이트 8-4 — 먹기 시스템 (숲 안만, 기절·앉기 아님, 쿨다운, 가득이면 DB 를 부르지 않음, 최대치까지 회복). DB 는 가짜.
 */
import { describe, expect, it } from 'vitest';
import type { Client } from '@colyseus/core';
import { ADVENTURE_SPACE, EAT_COOLDOWN_MS, EVENT } from '@little-forest/shared';
import { PlayerState } from '../schema/VillageState';
import { ConsumableSystem } from './consumableSystem';
import type { ConsumableRepo, UseConsumableResult } from '../../db/consumableRepo';

function setup(result: (itemId: string, requestId: string) => UseConsumableResult = (itemId) => ({ ok: true, itemId, progress: { currency: 0, inventory: [] } as never })) {
  let now = 10_000;
  let fainted = false;
  const calls: { itemId: string; requestId: string }[] = [];
  const repo = {
    use: async (_u: string, requestId: string, itemId: string) => {
      calls.push({ itemId, requestId });
      return result(itemId, requestId);
    },
  } as unknown as ConsumableRepo;
  const actions: string[] = [];
  const progress: string[] = [];
  const sys = new ConsumableSystem({
    repo,
    now: () => now,
    isFainted: () => fainted,
    sendProgress: (userId) => progress.push(userId),
    setAction: (_s, player, action) => {
      player.action = action;
      actions.push(action);
    },
  });
  const sent: { type: string; payload: any }[] = [];
  const client = { sessionId: 's', send: (type: string, payload: unknown) => sent.push({ type, payload }) } as unknown as Client;
  const player = new PlayerState({ userId: 'u', name: 'x', species: 'rabbit', colorId: 'snow', x: 0, z: 0, rotY: 0, moving: false, emote: '', lastInputSeq: 0, connected: true, action: '', jumpSeq: 0, space: ADVENTURE_SPACE });
  player.maxHp = 100;
  player.hp = 30;
  player.maxMp = 40;
  player.mp = 40;
  const last = () => sent.filter((s) => s.type === EVENT.USE_ITEM_RESULT).at(-1)!.payload;
  return {
    sys, client, player, sent, calls, actions, progress, last,
    advance: (ms: number) => (now += ms),
    faint: (v: boolean) => (fainted = v),
  };
}

const rid = () => crypto.randomUUID();

describe('ConsumableSystem (업데이트 8-4)', () => {
  it('복숭아: HP 40 이 차고(최대치까지) 먹는 동작이 보인다', async () => {
    const t = setup();
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'peach' });
    expect(t.player.hp).toBe(70);
    expect(t.last()).toMatchObject({ ok: true, itemId: 'peach', hp: 70, gainedHp: 40, gainedMp: 0 });
    expect(t.actions).toEqual(['eat']);
    expect(t.progress).toEqual(['u']);
    t.advance(EAT_COOLDOWN_MS);
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'peach' });
    expect(t.player.hp).toBe(100);
    expect(t.last()).toMatchObject({ ok: true, gainedHp: 30 });
  });

  it('레몬: MP 25, 이미 가득이면 DB 를 부르지 않고 거절', async () => {
    const t = setup();
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'lemon' });
    expect(t.last()).toMatchObject({ ok: false, code: 'full', message: 'MP 가 가득 차 있어요!' });
    expect(t.calls).toHaveLength(0);
    t.player.mp = 5;
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'lemon' });
    expect(t.player.mp).toBe(30);
  });

  it('모험의 숲 밖이면 거절 (마을·집·광산)', async () => {
    const t = setup();
    for (const space of ['', 'house-sky', 'mine']) {
      t.player.space = space;
      await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'peach' });
      expect(t.last()).toMatchObject({ ok: false, code: 'outside' });
      expect(t.last().message).toContain('모험의 숲·수정 동굴에서');
    }
    expect(t.calls).toHaveLength(0);
    expect(t.player.hp).toBe(30);
  });

  it('기절 중·앉아 있으면 거절, 먹을 수 없는 아이템도 거절', async () => {
    const t = setup();
    t.faint(true);
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'peach' });
    expect(t.last()).toMatchObject({ ok: false, code: 'fainted' });
    t.faint(false);
    t.player.hp = 0;
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'peach' });
    expect(t.last()).toMatchObject({ ok: false, code: 'fainted' });
    t.player.hp = 30;
    t.player.furnitureAction = 'sit';
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'peach' });
    expect(t.last()).toMatchObject({ ok: false, code: 'seated' });
    t.player.furnitureAction = '';
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'apple' });
    expect(t.last()).toMatchObject({ ok: false, code: 'not_consumable' });
    expect(t.calls).toHaveLength(0);
  });

  it('쿨다운 1초 안에는 다시 먹지 못한다. 동시에 두 번 보내도 한 번만', async () => {
    const t = setup();
    await Promise.all([t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'peach' }), t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'peach' })]);
    expect(t.calls).toHaveLength(1);
    expect(t.player.hp).toBe(70);
    t.advance(EAT_COOLDOWN_MS - 1);
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'peach' });
    expect(t.last()).toMatchObject({ ok: false, code: 'cooldown' });
    t.advance(1);
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'peach' });
    expect(t.calls).toHaveLength(2);
  });

  it('가방에 없으면(DB 거절) 회복하지 않고 쿨다운도 걸지 않는다. 같은 요청(duplicate)은 다시 회복하지 않는다', async () => {
    const empty = setup(() => ({ ok: false, code: 'no_item' }));
    await empty.sys.use(empty.client, empty.player, { requestId: rid(), itemId: 'peach' });
    expect(empty.last()).toMatchObject({ ok: false, code: 'no_item' });
    expect(empty.last().message).toContain('복숭아가 없어요');
    expect(empty.player.hp).toBe(30);
    await empty.sys.use(empty.client, empty.player, { requestId: rid(), itemId: 'peach' });
    expect(empty.calls).toHaveLength(2);

    const dup = setup((itemId) => ({ ok: true, itemId, duplicate: true, progress: { currency: 0, inventory: [] } as never }));
    await dup.sys.use(dup.client, dup.player, { requestId: rid(), itemId: 'peach' });
    expect(dup.player.hp).toBe(30);
    expect(dup.last()).toMatchObject({ ok: true, gainedHp: 0 });
  });
});

describe('ConsumableSystem — 업데이트 20-B 물약·주먹밥·숫돌', () => {
  it('작은 체력 물약 HP 30, 작은 마력 물약 MP 20, 주먹밥 HP 50 — 복숭아·레몬보다 적게 찬다', async () => {
    const t = setup();
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'potion_hp' });
    expect(t.player.hp).toBe(60);
    expect(t.last()).toMatchObject({ ok: true, itemId: 'potion_hp', gainedHp: 30 });
    t.advance(EAT_COOLDOWN_MS);
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'rice_ball' });
    expect(t.player.hp).toBe(100);
    t.player.mp = 10;
    t.advance(EAT_COOLDOWN_MS);
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'potion_mp' });
    expect(t.player.mp).toBe(30);
    expect(t.last()).toMatchObject({ ok: true, gainedMp: 20 });
  });

  it('마을·집·광산에서는 물약도 숫돌도 안 쓰인다 (DB 를 부르지 않는다)', async () => {
    const t = setup();
    for (const itemId of ['potion_hp', 'whetstone']) {
      for (const space of ['', 'house-sky', 'mine']) {
        t.player.space = space;
        await t.sys.use(t.client, t.player, { requestId: rid(), itemId });
        expect(t.last(), `${itemId}@${space}`).toMatchObject({ ok: false, code: 'outside' });
      }
    }
    expect(t.calls).toHaveLength(0);
    expect(t.sys.attackMultiplier('s')).toBe(1);
  });

  it('숫돌: 10분 동안 공격 ×1.15 (HP·MP 는 안 찬다), 시간이 지나면 끝난다', async () => {
    const t = setup();
    expect(t.sys.attackMultiplier('s')).toBe(1);
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'whetstone' });
    expect(t.last()).toMatchObject({ ok: true, itemId: 'whetstone', gainedHp: 0, gainedMp: 0, buffMs: 600_000 });
    expect(t.player.hp).toBe(30);
    expect(t.sys.attackMultiplier('s')).toBe(1.15);
    t.advance(599_000);
    expect(t.sys.attackMultiplier('s')).toBe(1.15);
    expect(t.sys.buffRemainingMs('s')).toBe(1000);
    t.advance(1000);
    expect(t.sys.attackMultiplier('s')).toBe(1);
    expect(t.sys.buffRemainingMs('s')).toBe(0);
  });

  it('숫돌이 듣는 동안 또 쓰면 DB 를 부르지 않고 안내만 (숫돌을 헛되이 쓰지 않는다)', async () => {
    const t = setup();
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'whetstone' });
    t.advance(EAT_COOLDOWN_MS);
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'whetstone' });
    expect(t.last()).toMatchObject({ ok: false, code: 'buffed' });
    expect(t.calls).toHaveLength(1);
  });

  it('가방에 숫돌이 없으면(DB 거절) 효과가 생기지 않는다. 같은 요청(duplicate)도 효과를 주지 않는다', async () => {
    const empty = setup(() => ({ ok: false, code: 'no_item' }));
    await empty.sys.use(empty.client, empty.player, { requestId: rid(), itemId: 'whetstone' });
    expect(empty.last()).toMatchObject({ ok: false, code: 'no_item' });
    expect(empty.sys.attackMultiplier('s')).toBe(1);
    const dup = setup((itemId) => ({ ok: true, itemId, duplicate: true, progress: { currency: 0, inventory: [] } as never }));
    await dup.sys.use(dup.client, dup.player, { requestId: rid(), itemId: 'whetstone' });
    expect(dup.sys.attackMultiplier('s')).toBe(1);
  });

  it('연결이 끊기면 효과도 사라진다 (저장하지 않는다)', async () => {
    const t = setup();
    await t.sys.use(t.client, t.player, { requestId: rid(), itemId: 'whetstone' });
    expect(t.sys.attackMultiplier('s')).toBe(1.15);
    t.sys.removeSession('s');
    expect(t.sys.attackMultiplier('s')).toBe(1);
  });
});
