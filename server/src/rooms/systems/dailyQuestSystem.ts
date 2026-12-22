/**
 * 업데이트 8-2: 오늘의 부탁 — 받기·보고하기·상태 보내기 (서버 권한).
 *
 * - 오늘(한국 시간) 어느 주민이 어떤 부탁을 하는지는 서버가 pickDailyBoard(마을 id, 날짜)로 정한다.
 *   클라는 주민 id 만 보낸다. 게시판에 없는 주민이면 DB 에 가지 않고 거절한다.
 * - 거리·공간 확인은 연속 퀘스트와 같다 (villagerRequestBlocked).
 * - 목표 달성·건네줄 아이템·보상·중복 방지는 DB(lf_daily_start / lf_daily_claim)가 정한다.
 * - 진행도는 사건(채집·판매·낚시·소원·사냥)이 DB 에 저장되는 같은 트랜잭션에서 오른다 (lf_quest_record → lf_daily_record).
 *   사건 뒤에는 afterTrackedEvent 로 오늘 진행 중인 부탁이 있는 사람에게만 다시 읽어 보낸다.
 * - 상태는 그 사람에게만 보낸다.
 */
import type { Client } from '@colyseus/core';
import {
  EVENT,
  dailyKey,
  dailyResetAt,
  getCollectible,
  getDailyTemplate,
  pickDailyBoard,
  withJosa,
  type DailyResultEvent,
  type DailyState,
  type DailyStateEvent,
  type PlayerProgress,
} from '@little-forest/shared';
import type { DailyQuestRepo, DailyRow } from '../../db/dailyQuestRepo';
import type { PlayerState } from '../schema/VillageState';
import { villagerRequestBlocked } from './questSystem';

export interface DailyQuestHost {
  villageId: string;
  repo: DailyQuestRepo;
  now: () => number;
  villagerPosition: (id: string) => { x: number; z: number } | null;
  sendProgress: (userId: string, progress: PlayerProgress) => void;
  /** 그 사용자의 모든 창에 */
  sendToUser: (userId: string, type: string, payload: unknown) => void;
  /** 지금 접속해 있는 사용자 id (날짜가 바뀌면 다시 보낸다) */
  userIds: () => Iterable<string>;
  /** 업데이트 26-B: 보상까지 받은 뒤 — 부탁한 주민과의 친밀도 */
  onClaimed?: (userId: string, villagerId: string, day: string) => void;
}

const ERRORS: Record<string, string> = {
  already_started: '이 부탁은 이미 받았어요.',
  nothing_to_claim: '받을 보상이 없어요.',
  not_ready: '아직 부탁한 걸 다 하지 못했어요.',
  currency_full: '도토리를 더 가질 수 없어요.',
  wrong_day: '날짜가 바뀌었어요. 오늘의 부탁을 다시 확인해 주세요.',
  not_member: '이 마을 구성원만 할 수 있어요.',
  no_progress: '캐릭터 정보를 불러오지 못했어요.',
  bad_request: '요청이 올바르지 않아요.',
};

/** 게시판(서버가 정함) + DB 에 있는 내 행 → 보낼 상태 */
export function buildDailyState(villageId: string, nowMs: number, rows: readonly DailyRow[]): DailyState {
  const day = dailyKey(nowMs);
  const mine = new Map(rows.map((r) => [r.villagerId, r]));
  return {
    day,
    resetAt: dailyResetAt(nowMs),
    board: pickDailyBoard(villageId, day).map((slot) => {
      const r = mine.get(slot.villagerId);
      // 같은 주민인데 템플릿이 다르면(정의가 바뀐 경우) DB 에 저장된 것을 따른다
      return r ? { villagerId: slot.villagerId, templateId: r.templateId, status: r.status, progress: r.progress } : { ...slot, status: 'not_started', progress: {} };
    }),
  };
}

export class DailyQuestSystem {
  /** DB 응답을 기다리는 사용자 (같은 사람의 받기·보고는 한 번에 하나) */
  private pending = new Set<string>();
  /** 오늘 진행 중(active)인 부탁이 있는 사용자 → 그 날짜. 없으면 사건 뒤에 DB 를 다시 읽지 않는다 */
  private active = new Map<string, string>();
  private lastDay: string;

  constructor(private host: DailyQuestHost) {
    this.lastDay = dailyKey(host.now());
  }

  private remember(userId: string, state: DailyState): void {
    if (state.board.some((e) => e.status === 'active')) this.active.set(userId, state.day);
    else this.active.delete(userId);
  }

  private publish(userId: string, rows: readonly DailyRow[]): DailyState {
    const state = buildDailyState(this.host.villageId, this.host.now(), rows);
    this.remember(userId, state);
    this.host.sendToUser(userId, EVENT.DAILY_STATE, { state } satisfies DailyStateEvent);
    return state;
  }

  /** 입장·재접속·날짜가 바뀔 때: DB 에서 오늘 행을 읽어 그 사람에게 */
  async sendState(userId: string): Promise<void> {
    try {
      this.publish(userId, await this.host.repo.getRows(userId, dailyKey(this.host.now())));
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 오늘의 부탁 읽기 실패:`, e);
    }
  }

  /** 채집·판매·낚시·소원·사냥이 저장된 뒤: 오늘 진행 중인 부탁이 있을 때만 다시 읽어 보낸다 */
  afterTrackedEvent(userId: string): void {
    if (this.active.get(userId) !== dailyKey(this.host.now())) return;
    void this.sendState(userId);
  }

  /** 주기적으로 (1분): 한국 시간 날짜가 바뀌었으면 접속자 모두에게 새 게시판 */
  tick(): void {
    const day = dailyKey(this.host.now());
    if (day === this.lastDay) return;
    this.lastDay = day;
    this.active.clear();
    for (const userId of new Set(this.host.userIds())) void this.sendState(userId);
  }

  async start(client: Client, player: PlayerState, villagerId: string): Promise<void> {
    return this.run(client, player, villagerId, 'start');
  }

  async claim(client: Client, player: PlayerState, villagerId: string): Promise<void> {
    return this.run(client, player, villagerId, 'claim');
  }

  private async run(client: Client, player: PlayerState, villagerId: string, action: 'start' | 'claim'): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.DAILY_RESULT, { ok: false, action, villagerId, code, message } satisfies DailyResultEvent);
    const why = villagerRequestBlocked(player, villagerId, this.host.villagerPosition);
    if (why) return fail('not_allowed', why);
    const day = dailyKey(this.host.now());
    const slot = pickDailyBoard(this.host.villageId, day).find((s) => s.villagerId === villagerId);
    if (!slot) return fail('not_today', '오늘은 이 주민에게 받을 부탁이 없어요.');
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞의 요청을 처리하는 중이에요.');
    this.pending.add(userId);
    try {
      if (action === 'start') {
        const r = await this.host.repo.start(userId, this.host.villageId, day, villagerId, slot.templateId);
        if (!r.ok) {
          if (r.code === 'wrong_day' || r.code === 'already_started') void this.sendState(userId);
          return fail(r.code, ERRORS[r.code] ?? '부탁을 받지 못했어요.');
        }
        this.publish(userId, r.board);
        const t = getDailyTemplate(r.templateId);
        client.send(EVENT.DAILY_RESULT, {
          ok: true,
          action,
          villagerId,
          templateId: r.templateId,
          message: `📋 「${t?.title ?? r.templateId}」 부탁을 받았어요.`,
        } satisfies DailyResultEvent);
      } else {
        const r = await this.host.repo.claim(userId, this.host.villageId, day, villagerId);
        if (!r.ok) {
          if (r.code === 'not_enough_items') {
            const item = r.itemId ? getCollectible(r.itemId) : undefined;
            return fail(r.code, item ? `${item.emoji} ${withJosa(item.name, '이/가')} 가방에 모자라요.` : '건네줄 물건이 가방에 모자라요.');
          }
          if (r.code === 'wrong_day' || r.code === 'nothing_to_claim') void this.sendState(userId);
          return fail(r.code, ERRORS[r.code] ?? '보상을 받지 못했어요.');
        }
        this.host.sendProgress(userId, r.progress);
        this.publish(userId, r.board);
        const t = getDailyTemplate(r.templateId);
        const coins = r.reward.coins > 0 ? `와 은색 동전 ${r.reward.coins}개` : '';
        client.send(EVENT.DAILY_RESULT, {
          ok: true,
          action,
          villagerId,
          templateId: r.templateId,
          reward: r.reward,
          message: `🎉 「${t?.title ?? r.templateId}」 완료! 도토리 ${r.reward.currency}개${coins}를 받았어요.`,
        } satisfies DailyResultEvent);
        this.host.onClaimed?.(userId, villagerId, day);
      }
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 오늘의 부탁 저장 실패:`, e);
      fail('save_failed', '저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
  }
}
