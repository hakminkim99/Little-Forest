/**
 * 업데이트 21-B: 마을 이벤트 — 점수 쌓기·단계 보상·열림/닫힘 알림 (서버 권한).
 *
 * - 이벤트가 열려 있는지·몇 번째 회차인지는 서버 시계(host.now)로만 정한다 (shared 의 activeEvent). 클라가 보낸 시각·점수는 읽지 않는다.
 * - 점수는 낚시·꽃 채집이 성공한 서버 지점에서만 오른다 (addPoints). 이벤트가 아니면 아무 일도 안 한다. 하루 한도가 있다.
 * - 점수는 서버 메모리에 쌓고, 단계가 오를 때·60초마다(바뀐 사람만)·접속을 끊을 때·방이 닫힐 때 DB 에 저장한다.
 *   (서버가 갑자기 꺼져도 잃는 것은 최대 1분치 점수뿐이다. 받은 보상은 DB 가 기준이라 사라지지 않는다.)
 * - 단계 보상은 DB(lf_event_reward)가 한 번만, 한 단계씩, 점수를 확인하고 준다. 금액·장식은 shared 의 eventRewardFor 표.
 * - 상태는 그 사람에게만 보낸다 (그 사람의 모든 창).
 */
import { randomUUID } from 'node:crypto';
import type { Client } from '@colyseus/core';
import {
  EVENT,
  EVENT_DAILY_POINT_MAX,
  EVENT_STAGE_COUNT,
  activeEvent,
  dailyKey,
  eventPointsFor,
  eventRewardFor,
  eventStageFor,
  getDecoration,
  withJosa,
  type ActiveEvent,
  type EventActivity,
  type EventResultEvent,
  type PlayerProgress,
  type VillageEventEvent,
  type VillageEventState,
} from '@little-forest/shared';
import type { EventRepo } from '../../db/eventRepo';

export interface EventHost {
  villageId: string;
  repo: EventRepo;
  now: () => number;
  sendProgress: (userId: string, progress: PlayerProgress) => void;
  /** 그 사용자의 모든 창에 */
  sendToUser: (userId: string, type: string, payload: unknown) => void;
  /** 지금 접속해 있는 사용자 id (이벤트가 열리고 닫힐 때 모두에게 알린다) */
  userIds: () => Iterable<string>;
}

/** 점수를 DB 에 저장하는 간격 (바뀐 사람만) */
export const EVENT_SAVE_INTERVAL_MS = 60_000;

const ERRORS: Record<string, string> = {
  not_open: '지금은 열려 있는 이벤트가 없어요.',
  bad_stage: '받을 수 없는 단계예요.',
  not_enough_points: '아직 점수가 모자라요.',
  already_claimed: '이미 받은 보상이에요.',
  wrong_stage: '앞 단계 보상부터 차례로 받아 주세요.',
  busy: '잠시만요, 처리하고 있어요.',
  unavailable: '지금은 보상을 받을 수 없어요. 잠시 후 다시 해 주세요.',
};

interface Entry {
  eventId: string;
  period: string;
  points: number;
  /** 마지막으로 점수를 올린 한국 시간 날짜와 그날 올린 점수 */
  day: string;
  dayPoints: number;
  claimedStage: number;
  /** 저장하지 않은 점수가 있다 */
  dirty: boolean;
}

export class EventSystem {
  /** 사용자 → 지금 열린 이벤트에서의 내 진행 (회차가 바뀌면 비운다) */
  private entries = new Map<string, Entry>();
  private loading = new Map<string, Promise<Entry | null>>();
  /** 보상 받는 중인 사용자 (같은 사람의 받기는 한 번에 하나) */
  private claiming = new Set<string>();
  /** 마지막으로 본 열린 이벤트 ('이벤트id|회차', 없으면 '') */
  private lastKey: string;
  private lastSaveAt: number;

  constructor(private host: EventHost) {
    this.lastKey = keyOf(activeEvent(host.now()));
    this.lastSaveAt = host.now();
  }

  /** 지금 열린 이벤트 (서버 시계) */
  current(): ActiveEvent | null {
    return activeEvent(this.host.now());
  }

  private stateOf(active: ActiveEvent, e: Entry): VillageEventState {
    const today = dailyKey(this.host.now());
    return {
      id: active.event.id,
      period: active.period,
      endsAt: active.endsAt,
      points: e.points,
      dayPoints: e.day === today ? e.dayPoints : 0,
      claimedStage: e.claimedStage,
    };
  }

  private publish(userId: string, active: ActiveEvent | null, e: Entry | null): void {
    const event = active && e ? this.stateOf(active, e) : null;
    this.host.sendToUser(userId, EVENT.VILLAGE_EVENT, { event, serverNow: this.host.now() } satisfies VillageEventEvent);
  }

  /** 지금 열린 이벤트에서의 내 진행을 메모리에 올린다 (없으면 DB 에서 읽음). 이벤트가 없거나 읽지 못하면 null */
  private async ensure(userId: string, active: ActiveEvent): Promise<Entry | null> {
    const have = this.entries.get(userId);
    if (have && have.eventId === active.event.id && have.period === active.period) return have;
    const pending = this.loading.get(userId);
    if (pending) {
      const e = await pending;
      return e && e.eventId === active.event.id && e.period === active.period ? e : null;
    }
    const task = (async (): Promise<Entry | null> => {
      try {
        const row = await this.host.repo.get(userId, active.event.id, active.period);
        const today = dailyKey(this.host.now());
        const entry: Entry = {
          eventId: active.event.id,
          period: active.period,
          points: row.points ?? 0,
          day: today,
          dayPoints: row.day === today ? (row.dayPoints ?? 0) : 0,
          claimedStage: row.claimedStage ?? 0,
          dirty: false,
        };
        // 읽는 동안 회차가 바뀌었으면 버린다
        const now = this.current();
        if (!now || now.event.id !== entry.eventId || now.period !== entry.period) return null;
        this.entries.set(userId, entry);
        return entry;
      } catch (e) {
        console.error(`[village ${this.host.villageId}] 이벤트 진행 읽기 실패:`, e);
        return null;
      } finally {
        this.loading.delete(userId);
      }
    })();
    this.loading.set(userId, task);
    return task;
  }

  /** 입장·재접속: 지금 열린 이벤트와 내 진행을 그 사람에게 (이벤트가 없으면 null) */
  async sendState(userId: string): Promise<void> {
    const active = this.current();
    if (!active) return this.publish(userId, null, null);
    const entry = await this.ensure(userId, active);
    if (entry) this.publish(userId, active, entry);
  }

  /** 낚시·꽃 채집이 저장된 직후 (서버 지점에서만 부른다). 이벤트가 아니거나 점수가 없는 활동이면 아무 일도 안 한다 */
  addPoints(userId: string, activity: EventActivity): void {
    const active = this.current();
    if (!active || eventPointsFor(active.event, activity) <= 0) return;
    void this.add(userId, activity, active).catch((e) => console.error('[event]', e));
  }

  private async add(userId: string, activity: EventActivity, active: ActiveEvent): Promise<void> {
    const entry = await this.ensure(userId, active);
    if (!entry) return;
    // 읽는 사이에 이벤트가 닫히거나 회차가 바뀌었으면 점수를 주지 않는다
    const now = this.current();
    if (!now || now.event.id !== entry.eventId || now.period !== entry.period) return;
    const today = dailyKey(this.host.now());
    if (entry.day !== today) {
      entry.day = today;
      entry.dayPoints = 0;
    }
    const room = EVENT_DAILY_POINT_MAX - entry.dayPoints;
    if (room <= 0) return;
    const add = Math.min(eventPointsFor(active.event, activity), room);
    const before = eventStageFor(active.event, entry.points);
    entry.points += add;
    entry.dayPoints += add;
    entry.dirty = true;
    this.publish(userId, active, entry);
    // 새 단계에 도달하면 바로 저장 (잃지 않게)
    if (eventStageFor(active.event, entry.points) > before) void this.save(userId, entry);
  }

  private async save(userId: string, entry: Entry): Promise<void> {
    if (!entry.dirty) return;
    entry.dirty = false;
    try {
      const ok = await this.host.repo.save(userId, entry.eventId, entry.period, entry.points, entry.day, entry.dayPoints);
      if (!ok) entry.dirty = true;
    } catch (e) {
      entry.dirty = true;
      console.error(`[village ${this.host.villageId}] 이벤트 점수 저장 실패:`, e);
    }
  }

  private async flushAll(): Promise<void> {
    await Promise.all([...this.entries].map(([userId, entry]) => this.save(userId, entry)));
  }

  /** 주기적으로 (30초 안팎): 이벤트가 열리거나 닫히거나 회차가 바뀌었으면 접속자 모두에게, 60초마다 바뀐 점수를 저장 */
  tick(): void {
    const now = this.host.now();
    const key = keyOf(this.current());
    if (key !== this.lastKey) {
      this.lastKey = key;
      // 지난 회차 점수를 마저 저장하고 비운다
      const old = [...this.entries];
      this.entries.clear();
      this.lastSaveAt = now;
      void Promise.all(old.map(([userId, entry]) => this.save(userId, entry))).catch((e) => console.error('[event]', e));
      for (const userId of new Set(this.host.userIds())) void this.sendState(userId).catch((e) => console.error('[event]', e));
      return;
    }
    if (now - this.lastSaveAt >= EVENT_SAVE_INTERVAL_MS) {
      this.lastSaveAt = now;
      void this.flushAll().catch((e) => console.error('[event]', e));
    }
  }

  /** 그 사용자의 모든 창이 닫혔다: 점수를 저장하고 메모리에서 비운다 */
  release(userId: string): void {
    const entry = this.entries.get(userId);
    this.entries.delete(userId);
    if (entry) void this.save(userId, entry);
  }

  /** 방이 닫힐 때 */
  async dispose(): Promise<void> {
    await this.flushAll();
  }

  /** 단계 보상 받기. 이벤트가 열려 있고, 점수가 되고, 앞 단계를 받았을 때만 (DB 가 한 번 더 확인) */
  async claim(client: Client, userId: string, stage: number): Promise<void> {
    const fail = (code: string) =>
      client.send(EVENT.EVENT_RESULT, { ok: false, stage, code, message: ERRORS[code] ?? ERRORS.unavailable! } satisfies EventResultEvent);
    const active = this.current();
    if (!active) return fail('not_open');
    const reward = Number.isInteger(stage) && stage >= 1 && stage <= EVENT_STAGE_COUNT ? eventRewardFor(active.event, stage) : null;
    if (!reward) return fail('bad_stage');
    if (this.claiming.has(userId)) return fail('busy');
    this.claiming.add(userId);
    try {
      const entry = await this.ensure(userId, active);
      if (!entry) return fail('unavailable');
      const need = active.event.stages[stage - 1]!.need;
      if (stage <= entry.claimedStage) return fail('already_claimed');
      if (stage !== entry.claimedStage + 1) return fail('wrong_stage');
      if (entry.points < need) return fail('not_enough_points');
      let r;
      try {
        r = await this.host.repo.reward(userId, randomUUID(), entry.eventId, entry.period, stage, entry.points, need, reward.acorns, reward.decoration, reward.dupAcorns);
      } catch (e) {
        console.error(`[village ${this.host.villageId}] 이벤트 보상 실패:`, e);
        return fail('unavailable');
      }
      if (!r.ok) {
        // DB 가 이미 받았다고 하면 내 기록도 맞춘다
        if (r.code === 'already_claimed') entry.claimedStage = Math.max(entry.claimedStage, stage);
        this.publish(userId, active, entry);
        return fail(r.code in ERRORS ? r.code : 'unavailable');
      }
      entry.claimedStage = Math.max(entry.claimedStage, stage);
      this.host.sendProgress(userId, r.progress);
      const deco = reward.decoration ? getDecoration(reward.decoration) : undefined;
      let message = `${active.event.emoji} ${stage}단계 보상! 🌰 ${r.acorns}`;
      if (r.decoration === 'given' && deco) message += ` · ${deco.emoji} ${withJosa(deco.name, '을/를')} 받았어요!`;
      else if (r.decoration === 'dup' && deco) message += ` (${deco.name}은 이미 있어서 도토리로 드려요)`;
      client.send(EVENT.EVENT_RESULT, {
        ok: true,
        stage,
        acorns: r.acorns,
        decoration: r.decoration === 'given' ? reward.decoration : null,
        duplicate: r.decoration === 'dup',
        message,
      } satisfies EventResultEvent);
      this.publish(userId, active, entry);
    } finally {
      this.claiming.delete(userId);
    }
  }
}

function keyOf(active: ActiveEvent | null): string {
  return active ? `${active.event.id}|${active.period}` : '';
}
