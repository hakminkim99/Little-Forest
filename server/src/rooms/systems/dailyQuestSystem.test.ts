/**
 * 업데이트 8-2 — 오늘의 부탁 시스템 (게시판·거리·공간 확인, 한 번에 하나, 날짜 바뀜, 사건 뒤 다시 보내기). DB 는 가짜.
 */
import { describe, expect, it } from 'vitest';
import type { Client } from '@colyseus/core';
import { EVENT, VILLAGERS, villagerSpace, dailyKey, pickDailyBoard, type DailyState } from '@little-forest/shared';
import { PlayerState } from '../schema/VillageState';
import { DailyQuestSystem, buildDailyState } from './dailyQuestSystem';
import type { DailyQuestRepo, DailyRow } from '../../db/dailyQuestRepo';

const VILLAGE = 'village-1';
const DAY1 = Date.parse('2026-12-15T03:00:00Z'); // 한국 12시
const home = (id: string) => VILLAGERS.find((v) => v.id === id)!.home;

function setup() {
  let now = DAY1;
  const rows = new Map<string, DailyRow[]>();
  const calls: string[] = [];
  let hold: Promise<void> | null = null;
  const repo = {
    getRows: async (u: string, day: string) => {
      calls.push(`get:${u}:${day}`);
      return rows.get(u) ?? [];
    },
    start: async (u: string, _v: string, day: string, villager: string, template: string) => {
      calls.push(`start:${day}:${villager}:${template}`);
      if (hold) await hold;
      const list = [...(rows.get(u) ?? []), { villagerId: villager, templateId: template, status: 'active', progress: {} } as DailyRow];
      rows.set(u, list);
      return { ok: true, templateId: template, board: list };
    },
    claim: async (u: string, _v: string, day: string, villager: string) => {
      calls.push(`claim:${day}:${villager}`);
      return { ok: false, code: 'not_enough_items', itemId: 'apple' };
    },
  } as unknown as DailyQuestRepo;
  const toUser: { userId: string; type: string; payload: any }[] = [];
  const daily = new DailyQuestSystem({
    villageId: VILLAGE,
    repo,
    now: () => now,
    villagerPosition: (id) => home(id),
    sendProgress: () => undefined,
    sendToUser: (userId, type, payload) => toUser.push({ userId, type, payload }),
    userIds: () => ['u', 'u'],
  });
  const sent: { type: string; payload: any }[] = [];
  const client = { sessionId: 's', send: (type: string, payload: unknown) => sent.push({ type, payload }) } as unknown as Client;
  const player = new PlayerState({ userId: 'u', name: 'x', species: 'rabbit', colorId: 'snow', x: 0, z: 0, rotY: 0, moving: false, emote: '', lastInputSeq: 0, connected: true, action: '', jumpSeq: 0, space: '' });
  const standBy = (id: string) => {
    // 업데이트 25-C: 주민이 사는 공간으로 (포근이 = 상점 안)
    player.space = villagerSpace(id);
    player.x = home(id).x + 1;
    player.z = home(id).z;
  };
  const states = () => toUser.filter((t) => t.type === EVENT.DAILY_STATE).map((t) => t.payload.state as DailyState);
  const results = () => sent.filter((s) => s.type === EVENT.DAILY_RESULT).map((s) => s.payload);
  return {
    daily, client, player, sent, calls, rows, standBy, states, results,
    setNow: (t: number) => (now = t),
    holdNext: () => {
      let release!: () => void;
      hold = new Promise<void>((r) => (release = r));
      return () => {
        hold = null;
        release();
      };
    },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const onBoard = (t: number) => pickDailyBoard(VILLAGE, dailyKey(t)).map((s) => s.villagerId);
const notOnBoard = (t: number) => VILLAGERS.map((v) => v.id).find((id) => !onBoard(t).includes(id))!;

describe('buildDailyState', () => {
  it('게시판 4명 + 내 행 합치기, 없는 주민은 not_started', () => {
    const board = pickDailyBoard(VILLAGE, dailyKey(DAY1));
    const s = buildDailyState(VILLAGE, DAY1, [{ villagerId: board[1].villagerId, templateId: board[1].templateId, status: 'active', progress: { x: 1 } }]);
    expect(s.day).toBe('2026-12-15');
    expect(s.resetAt).toBe(Date.parse('2026-12-15T15:00:00Z'));
    expect(s.board.map((e) => e.status)).toEqual(['not_started', 'active', 'not_started', 'not_started']);
    expect(s.board[1].progress).toEqual({ x: 1 });
  });
});

describe('DailyQuestSystem (업데이트 8-2)', () => {
  it('입장 때 게시판을 그 사람에게 보낸다', async () => {
    const { daily, states, calls } = setup();
    await daily.sendState('u');
    expect(calls).toEqual(['get:u:2026-12-15']);
    expect(states()[0].board.map((e) => e.villagerId)).toEqual(onBoard(DAY1));
  });

  it('게시판의 주민 가까이에서 받으면 서버가 정한 템플릿으로 DB 에 간다', async () => {
    const { daily, client, player, standBy, calls, results, states } = setup();
    const slot = pickDailyBoard(VILLAGE, dailyKey(DAY1))[0];
    standBy(slot.villagerId);
    await daily.start(client, player, slot.villagerId);
    expect(calls).toEqual([`start:2026-12-15:${slot.villagerId}:${slot.templateId}`]);
    expect(results()[0]).toMatchObject({ ok: true, action: 'start', villagerId: slot.villagerId, templateId: slot.templateId });
    expect(states().at(-1)!.board[0].status).toBe('active');
  });

  it('오늘 게시판에 없는 주민·멀리·집 안이면 DB 에 가지 않고 거절', async () => {
    const { daily, client, player, standBy, calls, results } = setup();
    const off = notOnBoard(DAY1);
    standBy(off);
    await daily.start(client, player, off);
    expect(results().at(-1)).toMatchObject({ ok: false, code: 'not_today' });
    const on = onBoard(DAY1)[0];
    standBy(on);
    player.x += 6;
    await daily.start(client, player, on);
    expect(results().at(-1)).toMatchObject({ ok: false, code: 'not_allowed' });
    standBy(on);
    player.space = 'house-sky';
    await daily.claim(client, player, on);
    expect(results().at(-1)).toMatchObject({ ok: false, code: 'not_allowed' });
    expect(calls).toEqual([]);
  });

  it('같은 사람의 요청은 한 번에 하나', async () => {
    const { daily, client, player, standBy, results, holdNext } = setup();
    const [a, b] = onBoard(DAY1);
    standBy(a);
    const release = holdNext();
    const first = daily.start(client, player, a);
    await daily.start(client, player, a);
    expect(results().at(-1)).toMatchObject({ ok: false, code: 'busy' });
    release();
    await first;
    standBy(b);
    await daily.start(client, player, b);
    expect(results().at(-1)).toMatchObject({ ok: true, villagerId: b });
  });

  it('건네줄 물건이 모자라면 아이템 이름으로 알려 준다', async () => {
    const { daily, client, player, standBy, results } = setup();
    const on = onBoard(DAY1)[0];
    standBy(on);
    await daily.claim(client, player, on);
    expect(results().at(-1)).toMatchObject({ ok: false, code: 'not_enough_items' });
    expect(results().at(-1).message).toContain('사과가');
  });

  it('진행 중인 부탁이 없으면 사건 뒤에 DB 를 다시 읽지 않고, 있으면 다시 읽어 보낸다', async () => {
    const { daily, client, player, standBy, calls, states } = setup();
    await daily.sendState('u');
    calls.length = 0;
    daily.afterTrackedEvent('u');
    await flush();
    expect(calls).toEqual([]);
    standBy(onBoard(DAY1)[0]);
    await daily.start(client, player, onBoard(DAY1)[0]);
    calls.length = 0;
    const before = states().length;
    daily.afterTrackedEvent('u');
    await flush();
    expect(calls).toEqual(['get:u:2026-12-15']);
    expect(states().length).toBe(before + 1);
  });

  it('한국 자정이 지나면 tick 이 접속자에게 새 게시판을 보낸다 (시계 주입), 게시판도 바뀐다', async () => {
    const { daily, states, setNow, calls } = setup();
    daily.tick();
    expect(calls).toEqual([]);
    const DAY2 = Date.parse('2026-12-15T15:00:30Z');
    setNow(DAY2);
    daily.tick();
    await flush();
    expect(calls).toEqual(['get:u:2026-12-16']); // 같은 사용자 창 두 개여도 한 번
    expect(states().at(-1)!.day).toBe('2026-12-16');
    expect(states().at(-1)!.board.map((e) => e.villagerId)).not.toEqual(onBoard(DAY1));
    daily.tick();
    expect(calls).toHaveLength(1);
  });
});
