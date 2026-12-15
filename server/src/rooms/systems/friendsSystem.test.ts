/**
 * 업데이트 18 — 친구와 함께: 선물(거리·공간·아이템·개수·쪽지 확인, 저장된 뒤에만 알림) · 마을 게시판(목록 캐시·쓰기). DB 는 가짜.
 */
import { describe, expect, it } from 'vitest';
import type { Client } from '@colyseus/core';
import { EVENT, GIFT_COOLDOWN_MS, type BoardPost } from '@little-forest/shared';
import { PlayerState } from '../schema/VillageState';
import { FriendsSystem, sanitizeBoardText, sanitizeGiftNote } from './friendsSystem';
import type { BoardResult, FriendsRepo, SendGiftResult } from '../../db/friendsRepo';

const progress = { currency: 0, inventory: [], collection: [], decorations: [], settings: {}, settingsVersion: 0 } as never;

function makePlayer(userId: string, x: number, z: number, space = ''): PlayerState {
  return new PlayerState({ userId, name: userId === 'a' ? '토끼' : '곰돌', species: 'rabbit', colorId: 'snow', x, z, rotY: 0, moving: false, emote: '', lastInputSeq: 0, connected: true, action: '', jumpSeq: 0, space });
}

const post = (id: string, text: string): BoardPost => ({ id, userId: 'a', name: '토끼', text, color: 'yellow', createdAt: 1, hearts: [] });

function setup(opts: { gift?: () => SendGiftResult; board?: () => BoardResult } = {}) {
  let now = 10_000;
  const gifts: unknown[][] = [];
  const boardCalls: string[] = [];
  const repo = {
    sendGift: async (...args: unknown[]) => {
      gifts.push(args);
      return opts.gift?.() ?? { ok: true, newEntries: ['peach'], giftsToday: 3, senderProgress: progress, receiverProgress: progress };
    },
    boardList: async () => {
      boardCalls.push('list');
      return { ok: true, posts: [post('11111111-1111-4111-8111-111111111111', '처음 쪽지')] };
    },
    boardPost: async (_u: string, _v: string, _r: string, text: string) => {
      boardCalls.push(`post:${text}`);
      return opts.board?.() ?? { ok: true, posts: [post('22222222-2222-4222-8222-222222222222', text)] };
    },
    boardDelete: async () => {
      boardCalls.push('delete');
      return opts.board?.() ?? { ok: true, posts: [] };
    },
    boardHeart: async () => {
      boardCalls.push('heart');
      return opts.board?.() ?? { ok: true, posts: [], hearted: true };
    },
  } as unknown as FriendsRepo;
  const players = new Map<string, PlayerState>([
    ['sa', makePlayer('a', 0, 0)],
    ['sb', makePlayer('b', 2, 0)],
  ]);
  const toUser: { userId: string; type: string; payload: any }[] = [];
  const broadcasts: { type: string; payload: any }[] = [];
  const progressTo: string[] = [];
  const hearts: string[] = [];
  const announced: string[] = [];
  const sys = new FriendsSystem({
    villageId: 'v',
    repo,
    now: () => now,
    player: (sid) => players.get(sid),
    sendProgress: (userId) => progressTo.push(userId),
    sendToUser: (userId, type, payload) => toUser.push({ userId, type, payload }),
    broadcast: (type, payload) => broadcasts.push({ type, payload }),
    showHeart: (sid) => hearts.push(sid),
    announceGift: (from, to) => announced.push(`${from.player.userId}->${to.player.userId}`),
  });
  const sent: { type: string; payload: any }[] = [];
  const client = { sessionId: 'sa', send: (type: string, payload: unknown) => sent.push({ type, payload }) } as unknown as Client;
  const last = (type: string) => sent.filter((s) => s.type === type).at(-1)?.payload;
  return {
    sys,
    client,
    players,
    gifts,
    boardCalls,
    toUser,
    broadcasts,
    progressTo,
    hearts,
    announced,
    last,
    a: players.get('sa')!,
    tick: (ms: number) => (now += ms),
  };
}

const rid = () => crypto.randomUUID();

describe('선물 (업데이트 18)', () => {
  it('가까운 친구에게: DB 에 저장한 뒤 두 사람 가방 · 받은 사람 카드 · 하트 · 마을 알림', async () => {
    const t = setup();
    await t.sys.sendGift(t.client, t.a, { requestId: rid(), targetSessionId: 'sb', itemId: 'peach', quantity: 2, note: '  맛있게   먹어! ' });
    expect(t.gifts).toHaveLength(1);
    expect(t.gifts[0].slice(0, 3)).toEqual(['a', 'b', 'v']);
    expect(t.gifts[0].slice(4)).toEqual(['peach', 2, '맛있게 먹어!']);
    expect(t.progressTo).toEqual(['a', 'b']);
    expect(t.last(EVENT.GIFT_RESULT)).toMatchObject({ ok: true, giftsLeftToday: 17 });
    expect(t.last(EVENT.GIFT_RESULT).message).toContain('곰돌 님에게 🍑 복숭아 2개를 선물했어요');
    expect(t.toUser).toEqual([
      { userId: 'b', type: EVENT.GIFT_RECEIVED, payload: { fromName: '토끼', fromSessionId: 'sa', itemId: 'peach', quantity: 2, note: '맛있게 먹어!', newEntries: ['peach'] } },
    ]);
    expect(t.hearts).toEqual(['sa']);
    expect(t.announced).toEqual(['a->b']);
  });

  it('멀거나 · 다른 공간 · 연결 끊김 · 나 자신 · 모르는 아이템 · 잘못된 개수 · 긴 쪽지는 DB 를 부르지 않는다', async () => {
    const t = setup();
    const b = t.players.get('sb')!;
    const send = (over: Partial<{ targetSessionId: string; itemId: string; quantity: number; note: string }> = {}) =>
      t.sys.sendGift(t.client, t.a, { requestId: rid(), targetSessionId: 'sb', itemId: 'peach', quantity: 1, ...over });
    b.x = 10;
    await send();
    expect(t.last(EVENT.GIFT_RESULT)).toMatchObject({ ok: false, code: 'too_far' });
    b.x = 2;
    b.space = 'house-sky';
    await send();
    expect(t.last(EVENT.GIFT_RESULT)).toMatchObject({ ok: false, code: 'target_not_found' });
    b.space = '';
    b.connected = false;
    await send();
    expect(t.last(EVENT.GIFT_RESULT)).toMatchObject({ ok: false, code: 'target_not_found' });
    b.connected = true;
    await send({ targetSessionId: 'sa' });
    expect(t.last(EVENT.GIFT_RESULT)).toMatchObject({ ok: false, code: 'target_not_found' });
    await send({ itemId: 'flower_pot' });
    expect(t.last(EVENT.GIFT_RESULT)).toMatchObject({ ok: false, code: 'bad_item' });
    await send({ quantity: 11 });
    expect(t.last(EVENT.GIFT_RESULT)).toMatchObject({ ok: false, code: 'bad_quantity' });
    await send({ note: '가'.repeat(41) });
    expect(t.last(EVENT.GIFT_RESULT)).toMatchObject({ ok: false, code: 'bad_note' });
    // 같은 사용자의 다른 창 (연결 id 는 다르지만 사용자는 같다)
    t.players.set('sa2', makePlayer('a', 1, 0));
    await send({ targetSessionId: 'sa2' });
    expect(t.last(EVENT.GIFT_RESULT)).toMatchObject({ ok: false, code: 'self_gift' });
    expect(t.gifts).toHaveLength(0);
    expect(t.toUser).toHaveLength(0);
  });

  it('연달아 보내면 잠깐 기다리게 한다', async () => {
    const t = setup();
    await t.sys.sendGift(t.client, t.a, { requestId: rid(), targetSessionId: 'sb', itemId: 'peach', quantity: 1 });
    await t.sys.sendGift(t.client, t.a, { requestId: rid(), targetSessionId: 'sb', itemId: 'peach', quantity: 1 });
    expect(t.last(EVENT.GIFT_RESULT)).toMatchObject({ ok: false, code: 'cooldown' });
    t.tick(GIFT_COOLDOWN_MS);
    await t.sys.sendGift(t.client, t.a, { requestId: rid(), targetSessionId: 'sb', itemId: 'peach', quantity: 1 });
    expect(t.gifts).toHaveLength(2);
  });

  it('DB 가 거절하면 알림·하트 없이 이유만', async () => {
    const t = setup({ gift: () => ({ ok: false, code: 'not_enough_items' }) });
    await t.sys.sendGift(t.client, t.a, { requestId: rid(), targetSessionId: 'sb', itemId: 'peach', quantity: 3 });
    expect(t.last(EVENT.GIFT_RESULT)).toMatchObject({ ok: false, code: 'not_enough_items', message: '가방에 그만큼 없어요.' });
    expect(t.toUser).toHaveLength(0);
    expect(t.hearts).toHaveLength(0);
    expect(t.announced).toHaveLength(0);
    expect(t.progressTo).toHaveLength(0);
  });
});

describe('마을 게시판 (업데이트 18)', () => {
  it('처음 한 번만 DB 에서 읽고, 그다음은 방에 있는 목록을 보낸다', async () => {
    const t = setup();
    await Promise.all([t.sys.sendState(t.client, 'a'), t.sys.sendState(t.client, 'a')]);
    await t.sys.sendState(t.client, 'a');
    expect(t.boardCalls).toEqual(['list']);
    expect(t.last(EVENT.BOARD_STATE).posts[0].text).toBe('처음 쪽지');
  });

  it('붙이면 다듬은 글로 저장하고 마을 모두에게 새 목록', async () => {
    const t = setup();
    await t.sys.post(t.client, t.a, { requestId: rid(), text: '  같이   낚시해요 ', color: 'mint' });
    expect(t.boardCalls).toEqual(['post:같이 낚시해요']);
    expect(t.broadcasts.at(-1)).toMatchObject({ type: EVENT.BOARD_STATE, payload: { posts: [{ text: '같이 낚시해요' }] } });
    expect(t.last(EVENT.BOARD_RESULT)).toMatchObject({ ok: true, action: 'post' });
  });

  it('빈 글 · 긴 글 · 모르는 색 · 연타는 거절', async () => {
    const t = setup();
    await t.sys.post(t.client, t.a, { requestId: rid(), text: '   ', color: 'mint' });
    expect(t.last(EVENT.BOARD_RESULT)).toMatchObject({ ok: false, code: 'bad_text' });
    await t.sys.post(t.client, t.a, { requestId: rid(), text: '가'.repeat(81), color: 'mint' });
    expect(t.last(EVENT.BOARD_RESULT)).toMatchObject({ ok: false, code: 'bad_text' });
    await t.sys.post(t.client, t.a, { requestId: rid(), text: '안녕', color: 'black' });
    expect(t.last(EVENT.BOARD_RESULT)).toMatchObject({ ok: false, code: 'bad_color' });
    await t.sys.post(t.client, t.a, { requestId: rid(), text: '안녕', color: 'pink' });
    await t.sys.heart(t.client, t.a, '22222222-2222-4222-8222-222222222222');
    expect(t.last(EVENT.BOARD_RESULT)).toMatchObject({ ok: false, code: 'cooldown' });
    expect(t.boardCalls).toEqual(['post:안녕']);
  });

  it('DB 가 not_found 와 목록을 주면 목록을 맞추고 이유를 알린다', async () => {
    const t = setup({ board: () => ({ ok: false, code: 'not_found', posts: [] }) });
    await t.sys.remove(t.client, t.a, '33333333-3333-4333-8333-333333333333');
    expect(t.broadcasts.at(-1)).toMatchObject({ type: EVENT.BOARD_STATE, payload: { posts: [] } });
    expect(t.last(EVENT.BOARD_RESULT)).toMatchObject({ ok: false, code: 'not_found' });
    // uuid 가 아니면 DB 를 부르지 않는다
    t.tick(5000);
    await t.sys.heart(t.client, t.a, 'nope');
    expect(t.boardCalls).toEqual(['delete']);
  });
});

describe('글 다듬기', () => {
  it('쪽지·선물 쪽지', () => {
    expect(sanitizeBoardText('a​b\n c')).toEqual({ ok: true, text: 'a b c' });
    expect(sanitizeBoardText(3)).toMatchObject({ ok: false });
    expect(sanitizeBoardText('🌸'.repeat(80))).toMatchObject({ ok: true });
    expect(sanitizeGiftNote(undefined)).toEqual({ ok: true, text: '' });
    expect(sanitizeGiftNote('   ')).toEqual({ ok: true, text: '' });
    expect(sanitizeGiftNote('고마워')).toEqual({ ok: true, text: '고마워' });
  });
});
