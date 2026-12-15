/**
 * 업데이트 10 — 모닥불 부엌 요리 시스템 (마을·솥 거리·앉기/낚시 확인, 요리 동작을 기다린 뒤 DB, 걸으면 멈춤). DB 는 가짜.
 */
import { describe, expect, it } from 'vitest';
import type { Client } from '@colyseus/core';
import { EVENT, kitchenFront } from '@little-forest/shared';
import { PlayerState } from '../schema/VillageState';
import { CookingSystem } from './cookingSystem';
import type { CookingRepo, CookResult } from '../../db/cookingRepo';

function setup(result: (recipeId: string) => CookResult = (recipeId) => ({ ok: true, recipeId, newEntries: [recipeId], progress: { currency: 0, inventory: [] } as never })) {
  const calls: string[] = [];
  const repo = {
    cook: async (_u: string, _v: string, _r: string, recipeId: string) => {
      calls.push(recipeId);
      return result(recipeId);
    },
  } as unknown as CookingRepo;
  const actions: string[] = [];
  let duringWait: () => void = () => {};
  const sys = new CookingSystem({
    villageId: 'v',
    repo,
    sendProgress: () => {},
    setAction: (_s, player, action) => {
      player.action = action;
      actions.push(action);
    },
    wait: async () => {
      duringWait();
    },
  });
  const sent: { type: string; payload: any }[] = [];
  const client = { sessionId: 's', send: (type: string, payload: unknown) => sent.push({ type, payload }) } as unknown as Client;
  const front = kitchenFront();
  const player = new PlayerState({ userId: 'u', name: 'x', species: 'rabbit', colorId: 'snow', x: front.x, z: front.z, rotY: 0, moving: false, emote: '', lastInputSeq: 0, connected: true, action: '', jumpSeq: 0, space: '' });
  const last = () => sent.filter((s) => s.type === EVENT.COOK_RESULT).at(-1)!.payload;
  return { sys, client, player, calls, actions, last, onWait: (fn: () => void) => (duringWait = fn) };
}

const rid = () => crypto.randomUUID();

describe('CookingSystem (업데이트 10)', () => {
  it('솥 앞에서 요리: 젓는 동작을 보이고, 기다린 뒤 DB 가 만든 요리를 알려 준다', async () => {
    const t = setup();
    await t.sys.cook(t.client, t.player, { requestId: rid(), recipeId: 'apple_pie' });
    expect(t.calls).toEqual(['apple_pie']);
    expect(t.actions[0]).toBe('cook');
    expect(t.player.action).toBe('');
    expect(t.last()).toMatchObject({ ok: true, recipeId: 'apple_pie', newEntries: ['apple_pie'] });
    expect(t.last().message).toContain('사과 파이');
  });

  it('모르는 요리 · 솥에서 멂 · 집 안 · 앉음 · 낚시 중이면 DB 를 부르지 않는다', async () => {
    const t = setup();
    await t.sys.cook(t.client, t.player, { requestId: rid(), recipeId: 'apple' });
    expect(t.last()).toMatchObject({ ok: false, code: 'unknown_recipe' });
    t.player.x += 10;
    await t.sys.cook(t.client, t.player, { requestId: rid(), recipeId: 'apple_pie' });
    expect(t.last()).toMatchObject({ ok: false, code: 'not_allowed', message: '모닥불 솥에 조금 더 가까이 가 주세요.' });
    t.player.x -= 10;
    t.player.space = 'house-sky';
    await t.sys.cook(t.client, t.player, { requestId: rid(), recipeId: 'apple_pie' });
    expect(t.last()).toMatchObject({ ok: false, code: 'not_allowed' });
    t.player.space = '';
    t.player.furnitureAction = 'sit';
    await t.sys.cook(t.client, t.player, { requestId: rid(), recipeId: 'apple_pie' });
    expect(t.last()).toMatchObject({ ok: false, code: 'not_allowed' });
    t.player.furnitureAction = '';
    t.player.action = 'fishing';
    await t.sys.cook(t.client, t.player, { requestId: rid(), recipeId: 'apple_pie' });
    expect(t.last()).toMatchObject({ ok: false, code: 'not_allowed' });
    expect(t.calls).toEqual([]);
  });

  it('기다리는 동안 걸으면(동작이 풀리면) 멈추고 재료는 그대로 (DB 를 부르지 않는다)', async () => {
    const t = setup();
    t.onWait(() => {
      t.player.action = '';
      t.player.x += 1;
    });
    await t.sys.cook(t.client, t.player, { requestId: rid(), recipeId: 'lemonade' });
    expect(t.last()).toMatchObject({ ok: false, code: 'moved' });
    expect(t.calls).toEqual([]);
  });

  it('DB 가 재료 부족이라고 하면 그대로 알려 준다', async () => {
    const t = setup(() => ({ ok: false, code: 'not_enough_items' }));
    await t.sys.cook(t.client, t.player, { requestId: rid(), recipeId: 'forest_bento' });
    expect(t.last()).toMatchObject({ ok: false, code: 'not_enough_items', message: '재료가 조금 모자라요.' });
    expect(t.player.action).toBe('');
  });
});
