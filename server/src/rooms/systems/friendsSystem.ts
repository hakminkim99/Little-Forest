/**
 * 업데이트 18: 친구와 함께 — 선물 주고받기 · 마을 게시판 (서버 권한).
 *
 * 선물
 *  - 보내는 사람은 입장 때 인증된 사용자, 받는 사람은 메시지의 연결 id 로 서버가 찾은 실제 플레이어.
 *  - 서버가 확인: 같은 공간·서로 연결됨·서버가 아는 위치로 GIFT_RANGE 안·자기 자신 아님·선물할 수 있는 아이템·개수·쪽지 길이·연타.
 *  - 가방에서 빼고 넣기, 하루 횟수, 같은 요청 id 한 번만은 DB(lf_send_gift)가 한 트랜잭션으로.
 *  - 저장된 뒤에만: 두 사람에게 새 가방, 받은 사람에게 선물 카드, 같은 공간 사람들에게 "선물했어요" 한 줄.
 *
 * 마을 게시판
 *  - 쪽지 목록은 방 메모리에 들고 있다가 (처음 한 번 DB 에서 읽음) 바뀌면 마을 모두에게 다시 보낸다.
 *  - 붙이기·떼기·하트는 DB 함수가 구성원·주인·하루 개수를 확인한다. 글은 서버가 먼저 다듬는다.
 *
 * 업데이트 23-B: 선물 쪽지·게시판 글은 저장하기 전에 욕을 숲 낱말로 바꾼다. 이미 저장된 예전 글·글쓴이 이름도
 * 보낼 때 한 번 더 거른다 (DB 는 고치지 않는다. 같은 글은 늘 같은 결과가 되게 방 메모리에 기억한다).
 */
import type { Client } from '@colyseus/core';
import {
  BOARD_COOLDOWN_MS,
  BOARD_DAILY_LIMIT,
  BOARD_TEXT_MAX_LENGTH,
  EVENT,
  GIFT_COOLDOWN_MS,
  GIFT_DAILY_LIMIT,
  GIFT_MAX_QUANTITY,
  GIFT_NOTE_MAX_LENGTH,
  GIFT_RANGE,
  chatLength,
  giftLabel,
  isBoardColor,
  isGiftableItem,
  withJosa,
  type BoardPost,
  type BoardResultEvent,
  type BoardStateEvent,
  type GiftReceivedEvent,
  type GiftResultEvent,
  type PlayerProgress,
} from '@little-forest/shared';
import type { BoardResult, FriendsRepo } from '../../db/friendsRepo';
import { filterProfanity, safeCharacterName } from '../../safety/profanity';
import type { PlayerState } from '../schema/VillageState';

export interface FriendsHost {
  villageId: string;
  repo: FriendsRepo;
  now(): number;
  /** 욕을 바꿀 숲 낱말 고르기 (테스트용, 기본 Math.random) */
  random?: () => number;
  player(sessionId: string): PlayerState | undefined;
  sendProgress(userId: string, progress: PlayerProgress): void;
  sendToUser(userId: string, type: string, payload: unknown): void;
  broadcast(type: string, payload: unknown): void;
  /** 보낸 사람 머리 위에 하트 (모두에게 보이는 감정 표현) */
  showHeart(sessionId: string): void;
  /** 같은 공간 사람들에게 "선물했어요" 한 줄 (집 안이면 그 집 사람에게만 — 인사와 같은 규칙) */
  announceGift(from: { sessionId: string; player: PlayerState }, to: { sessionId: string; player: PlayerState }, itemId: string, quantity: number): void;
}

export interface GiftRequest {
  requestId: string;
  targetSessionId: string;
  itemId: string;
  quantity: number;
  note?: string;
}

const GIFT_ERRORS: Record<string, string> = {
  not_enough_items: '가방에 그만큼 없어요.',
  daily_limit: `선물은 하루에 ${GIFT_DAILY_LIMIT}번까지 할 수 있어요. 내일 또 나눠 주세요.`,
  self_gift: '나 자신에게는 선물할 수 없어요.',
  not_member: '이 마을 친구에게만 선물할 수 있어요.',
  request_conflict: '이미 다른 선물에 쓴 번호예요. 다시 시도해 주세요.',
  bad_request: '선물을 이해하지 못했어요.',
};

const BOARD_ERRORS: Record<string, string> = {
  daily_limit: `쪽지는 하루에 ${BOARD_DAILY_LIMIT}장까지 붙일 수 있어요.`,
  not_found: '이미 떼어진 쪽지예요.',
  forbidden: '내가 붙인 쪽지만 뗄 수 있어요. (관리자는 모두 가능)',
  not_member: '이 마을 구성원만 쓸 수 있어요.',
  bad_request: '쪽지를 이해하지 못했어요.',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 보이지 않는 제어 문자 제거 · 연속 공백 하나로 · 앞뒤 공백 제거 (채팅과 같은 규칙) */
function tidy(raw: string): string {
  return raw
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 쪽지 글: 채팅처럼 다듬고 1~80자 */
export function sanitizeBoardText(raw: unknown): { ok: true; text: string } | { ok: false; reason: string } {
  if (typeof raw !== 'string') return { ok: false, reason: '쪽지 형식이 올바르지 않아요.' };
  const text = tidy(raw);
  if (!text) return { ok: false, reason: '빈 쪽지는 붙일 수 없어요.' };
  if (chatLength(text) > BOARD_TEXT_MAX_LENGTH) return { ok: false, reason: `쪽지는 ${BOARD_TEXT_MAX_LENGTH}글자까지 쓸 수 있어요.` };
  return { ok: true, text };
}

/** 선물 쪽지: 비어 있어도 된다 */
export function sanitizeGiftNote(raw: unknown): { ok: true; text: string } | { ok: false; reason: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, text: '' };
  if (typeof raw !== 'string') return { ok: false, reason: '쪽지 형식이 올바르지 않아요.' };
  const text = tidy(raw);
  if (chatLength(text) > GIFT_NOTE_MAX_LENGTH) return { ok: false, reason: `쪽지는 ${GIFT_NOTE_MAX_LENGTH}글자까지 쓸 수 있어요.` };
  return { ok: true, text };
}

export class FriendsSystem {
  /** 선물: 처리 중인 보낸 사람 + 마지막으로 보낸 시각 (사용자 id 기준) */
  private giftPending = new Set<string>();
  private lastGiftAt = new Map<string, number>();
  /** 게시판: 쓰기 처리 중인 사람 + 마지막 쓰기 시각 */
  private boardPending = new Set<string>();
  private lastBoardAt = new Map<string, number>();
  /** 방 메모리의 쪽지 목록 (null = 아직 읽지 않음) */
  private posts: BoardPost[] | null = null;
  private loading: Promise<BoardPost[] | null> | null = null;
  /** 23-B: 쪽지 id → 거른 글 (원문이 같으면 다시 거르지 않아 읽을 때마다 바뀌지 않는다) */
  private cleaned = new Map<string, { raw: string; text: string }>();

  constructor(private host: FriendsHost) {}

  // ───────────── 선물 ─────────────

  async sendGift(client: Client, from: PlayerState, msg: GiftRequest): Promise<void> {
    const { host } = this;
    const fail = (code: string, message: string) =>
      client.send(EVENT.GIFT_RESULT, { ok: false, requestId: msg.requestId, code, message } satisfies GiftResultEvent);

    if (!isGiftableItem(msg.itemId)) return fail('bad_item', '선물할 수 없는 물건이에요.');
    if (!Number.isInteger(msg.quantity) || msg.quantity < 1 || msg.quantity > GIFT_MAX_QUANTITY) {
      return fail('bad_quantity', `한 번에 1~${GIFT_MAX_QUANTITY}개까지 줄 수 있어요.`);
    }
    const checked = sanitizeGiftNote(msg.note);
    if (!checked.ok) return fail('bad_note', checked.reason);
    const note = { text: this.filter(checked.text, GIFT_NOTE_MAX_LENGTH) };

    const to = host.player(msg.targetSessionId);
    if (!to || msg.targetSessionId === client.sessionId || !to.connected || to.space !== from.space) {
      return fail('target_not_found', '선물할 친구를 찾을 수 없어요.');
    }
    if (to.userId === from.userId) return fail('self_gift', GIFT_ERRORS.self_gift);
    if (Math.hypot(from.x - to.x, from.z - to.z) > GIFT_RANGE) {
      return fail('too_far', `${to.name} 님에게 조금 더 가까이 가서 건네주세요.`);
    }
    const userId = from.userId;
    if (this.giftPending.has(userId)) return fail('busy', '앞의 선물을 건네는 중이에요.');
    const now = host.now();
    const since = now - (this.lastGiftAt.get(userId) ?? -Infinity);
    if (since < GIFT_COOLDOWN_MS) return fail('cooldown', '잠깐만요, 조금 뒤에 다시 건네주세요.');

    this.giftPending.add(userId);
    this.lastGiftAt.set(userId, now);
    try {
      let r;
      try {
        r = await host.repo.sendGift(userId, to.userId, host.villageId, msg.requestId, msg.itemId, msg.quantity, note.text);
      } catch (e) {
        console.error(`[village ${host.villageId}] 선물 저장 실패:`, e);
        return fail('save_failed', '선물을 건네지 못했어요. 가방은 그대로예요. 잠시 후 다시 해 주세요.');
      }
      if (!r.ok) return fail(r.code, GIFT_ERRORS[r.code] ?? '선물을 건네지 못했어요.');
      host.sendProgress(userId, r.senderProgress);
      if (r.receiverProgress) host.sendProgress(to.userId, r.receiverProgress);
      const label = giftLabel(msg.itemId, msg.quantity);
      client.send(EVENT.GIFT_RESULT, {
        ok: true,
        requestId: msg.requestId,
        message: r.duplicate ? '이미 건넨 선물이에요.' : `🎁 ${to.name} 님에게 ${withJosa(label, '을/를')} 선물했어요!`,
        giftsLeftToday: Math.max(0, GIFT_DAILY_LIMIT - r.giftsToday),
      } satisfies GiftResultEvent);
      if (r.duplicate) return;
      host.sendToUser(to.userId, EVENT.GIFT_RECEIVED, {
        fromName: from.name,
        fromSessionId: client.sessionId,
        itemId: msg.itemId,
        quantity: msg.quantity,
        note: note.text,
        newEntries: r.newEntries,
      } satisfies GiftReceivedEvent);
      host.showHeart(client.sessionId);
      host.announceGift({ sessionId: client.sessionId, player: from }, { sessionId: msg.targetSessionId, player: to }, msg.itemId, msg.quantity);
    } finally {
      this.giftPending.delete(userId);
    }
  }

  // ───────────── 마을 게시판 ─────────────

  /** 쪽지 목록 (방에 없으면 DB 에서 한 번 읽는다. 동시에 여러 명이 들어와도 한 번만) */
  private async load(userId: string): Promise<BoardPost[] | null> {
    if (this.posts) return this.posts;
    this.loading ??= this.host.repo
      .boardList(userId, this.host.villageId)
      .then((r) => {
        if (r.ok) this.posts = this.clean(r.posts);
        return r.ok ? this.posts : null;
      })
      .catch((e) => {
        console.error(`[village ${this.host.villageId}] 게시판 불러오기 실패:`, e);
        return null;
      })
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  /** 입장할 때·다시 열 때: 나에게 지금 목록 */
  async sendState(client: Client, userId: string): Promise<void> {
    const posts = await this.load(userId);
    if (posts) client.send(EVENT.BOARD_STATE, { posts } satisfies BoardStateEvent);
  }

  private publish(raw: BoardPost[]) {
    const posts = this.clean(raw);
    this.posts = posts;
    this.host.broadcast(EVENT.BOARD_STATE, { posts } satisfies BoardStateEvent);
  }

  /** 23-B: 사람이 쓴 글의 욕을 숲 낱말로 (바꾼 뒤에도 길이 제한 안) */
  private filter(text: string, max: number): string {
    return filterProfanity(text, { random: this.host.random, maxLength: max }).text;
  }

  /** 23-B: 보내기 전에 예전 글·글쓴이 이름을 거른다 */
  private clean(posts: BoardPost[]): BoardPost[] {
    const keep = new Map<string, { raw: string; text: string }>();
    const out = posts.map((p) => {
      const memo = this.cleaned.get(p.id);
      const text = memo && memo.raw === p.text ? memo.text : this.filter(p.text, BOARD_TEXT_MAX_LENGTH);
      keep.set(p.id, { raw: p.text, text });
      return { ...p, text, name: safeCharacterName(p.name) };
    });
    this.cleaned = keep;
    return out;
  }

  /** 쓰기 공통: 한 사람씩, 너무 빠른 연타는 거절 */
  private async write(
    client: Client,
    player: PlayerState,
    action: 'post' | 'delete' | 'heart',
    requestId: string | undefined,
    run: () => Promise<BoardResult>,
    okMessage: (r: { hearted?: boolean }) => string,
  ): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.BOARD_RESULT, { ok: false, action, ...(requestId ? { requestId } : {}), code, message } satisfies BoardResultEvent);
    const userId = player.userId;
    if (this.boardPending.has(userId)) return fail('busy', '앞의 일을 처리하는 중이에요.');
    const now = this.host.now();
    if (now - (this.lastBoardAt.get(userId) ?? -Infinity) < BOARD_COOLDOWN_MS) return fail('cooldown', '조금 천천히 해 주세요.');
    this.boardPending.add(userId);
    this.lastBoardAt.set(userId, now);
    try {
      let r;
      try {
        r = await run();
      } catch (e) {
        console.error(`[village ${this.host.villageId}] 게시판 저장 실패:`, e);
        return fail('save_failed', '저장하지 못했어요. 잠시 후 다시 해 주세요.');
      }
      if (!r.ok) {
        if (r.posts) this.publish(r.posts);
        return fail(r.code, BOARD_ERRORS[r.code] ?? '지금은 할 수 없어요.');
      }
      this.publish(r.posts);
      client.send(EVENT.BOARD_RESULT, { ok: true, action, ...(requestId ? { requestId } : {}), message: okMessage(r) } satisfies BoardResultEvent);
    } finally {
      this.boardPending.delete(userId);
    }
  }

  async post(client: Client, player: PlayerState, msg: { requestId: string; text: string; color: string }): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.BOARD_RESULT, { ok: false, action: 'post', requestId: msg.requestId, code, message } satisfies BoardResultEvent);
    const checked = sanitizeBoardText(msg.text);
    if (!checked.ok) return fail('bad_text', checked.reason);
    if (!isBoardColor(msg.color)) return fail('bad_color', '쪽지 색을 골라 주세요.');
    const text = this.filter(checked.text, BOARD_TEXT_MAX_LENGTH);
    await this.write(client, player, 'post', msg.requestId, () => this.host.repo.boardPost(player.userId, this.host.villageId, msg.requestId, text, msg.color), () => '📌 게시판에 쪽지를 붙였어요!');
  }

  async remove(client: Client, player: PlayerState, postId: string): Promise<void> {
    if (!UUID.test(postId)) {
      return client.send(EVENT.BOARD_RESULT, { ok: false, action: 'delete', code: 'not_found', message: BOARD_ERRORS.not_found } satisfies BoardResultEvent);
    }
    await this.write(client, player, 'delete', undefined, () => this.host.repo.boardDelete(player.userId, this.host.villageId, postId), () => '쪽지를 뗐어요.');
  }

  async heart(client: Client, player: PlayerState, postId: string): Promise<void> {
    if (!UUID.test(postId)) {
      return client.send(EVENT.BOARD_RESULT, { ok: false, action: 'heart', code: 'not_found', message: BOARD_ERRORS.not_found } satisfies BoardResultEvent);
    }
    await this.write(client, player, 'heart', undefined, () => this.host.repo.boardHeart(player.userId, this.host.villageId, postId), (r) => (r.hearted ? '💗 하트를 보냈어요.' : '하트를 거뒀어요.'));
  }

  forget(userId: string): void {
    this.lastGiftAt.delete(userId);
    this.lastBoardAt.delete(userId);
  }
}
