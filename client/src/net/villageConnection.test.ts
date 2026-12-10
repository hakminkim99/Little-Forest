/**
 * 연결 수명과 손님 방문 상태 (개인 집 4-11단계).
 * - 잠깐 끊김(onDrop → onReconnect): 같은 연결이 이어지므로 방문 상태를 그대로 둔다
 * - 완전히 끝남(onLeave): 그 연결의 손님 방문 상태(남의 집 배치·주인 이름·실내 등록)를 지운다
 * - 끝난 예전 방의 늦은 메시지는 새 연결의 손님 상태를 바꾸지 않는다
 * 서버 대신 가짜 방(FakeRoom)으로 SDK 의 콜백 순서만 흉내 낸다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSE_CODES, EVENT, getHouseInterior, homeSpaceId, type VisitHomeEvent } from '@little-forest/shared';

type Handler = (...args: any[]) => void;

/** @colyseus/sdk 의 Room 중 연결 코드가 쓰는 부분만 */
class FakeRoom {
  readonly handlers = new Map<string, Handler>();
  readonly drop: Handler[] = [];
  readonly reconnect: Handler[] = [];
  readonly leaveCbs: Handler[] = [];
  reconnection = { maxRetries: 0, minUptime: 0 };
  constructor(readonly sessionId: string) {}
  onStateChange(): void {}
  onMessage(type: string, cb: Handler): void {
    this.handlers.set(type, cb);
  }
  onDrop(cb: Handler): void {
    this.drop.push(cb);
  }
  onReconnect(cb: Handler): void {
    this.reconnect.push(cb);
  }
  onLeave(cb: Handler): void {
    this.leaveCbs.push(cb);
  }
  onError(): void {}
  send(): void {}
  ping(): void {}
  leave(): Promise<void> {
    return Promise.resolve();
  }
  removeAllListeners(): void {
    this.handlers.clear();
  }
  /** 서버가 보낸 메시지가 도착한 것처럼 (removeAllListeners 뒤에는 아무것도 하지 않는다) */
  emit(type: string, payload: unknown): void {
    this.handlers.get(type)?.(payload);
  }
  /** SDK: 연결이 완전히 끝남 → onLeave 한 번 */
  finish(code = 4000): void {
    for (const cb of this.leaveCbs) cb(code);
  }
}

const sdk = vi.hoisted(() => ({ rooms: [] as unknown[], joins: 0 }));
vi.mock('@colyseus/sdk', () => ({
  Client: class {
    auth = { token: '' };
    joinOrCreate() {
      const room = sdk.rooms[sdk.joins++];
      return room ? Promise.resolve(room) : Promise.reject(new Error('no room'));
    }
  },
}));
vi.mock('./config', () => ({ GAME_SERVER_URL: 'http://localhost:2567' }));
vi.mock('../auth/supabaseClient', () => ({ getAccessToken: async () => 'test-token' }));
vi.mock('../progress/progressStore', () => {
  const state = { settings: { mutedUserIds: [] }, reset() {}, receive() {}, flushPending: async () => undefined };
  return { useProgressStore: { getState: () => state, setState() {}, subscribe: () => () => undefined } };
});

// 모듈을 불러오기 전에 있어야 한다 (import 보다 먼저 실행되도록 hoisted)
vi.hoisted(() => {
  (globalThis as any).window ??= { addEventListener() {}, removeEventListener() {}, location: { protocol: 'http:', hostname: 'localhost' } };
});

import { VillageConnection } from './villageConnection';
import { interiorPlaceName, useGuestHomeStore } from './guestHomeStore';
import { useNetworkStore } from './networkStore';

const FRIEND_SPACE = homeSpaceId('55555555-5555-4555-8555-555555555555');
const OTHER_SPACE = homeSpaceId('88888888-8888-4888-8888-888888888888');
const SOFA = { id: '66666666-6666-4666-8666-666666666666', kind: 'sofa' as const, x: 0, z: -3.4, rotY: 0, variant: null };
const CHAIR = { id: '77777777-7777-4777-8777-777777777777', kind: 'chair' as const, x: 2.6, z: -1, rotY: 0, variant: null };
const visit = (space = FRIEND_SPACE, furniture: VisitHomeEvent['furniture'] = [SOFA]): VisitHomeEvent => ({ space, ownerName: '친구', template: 'cozy-basic', furniture });
const g = () => useGuestHomeStore.getState();

let conn: VillageConnection | null = null;

/** 연결을 시작하고 첫 방이 붙을 때까지 */
async function connect(): Promise<{ c: VillageConnection; first: FakeRoom }> {
  const first = new FakeRoom('s-1');
  sdk.rooms.push(first);
  const c = new VillageConnection('village-1');
  conn = c;
  c.start();
  await vi.waitFor(() => expect(useNetworkStore.getState().selfSessionId).toBe('s-1'));
  return { c, first };
}

/** 손님으로 친구 집에 들어간 상태 (서버: VISIT_HOME → 내 공간이 그 집) */
function becomeGuest(room: FakeRoom) {
  room.emit(EVENT.VISIT_HOME, visit());
  useNetworkStore.setState({ selfSpace: FRIEND_SPACE });
  expect(g().space).toBe(FRIEND_SPACE);
  expect(getHouseInterior(FRIEND_SPACE)).not.toBeNull();
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  sdk.rooms.length = 0;
  sdk.joins = 0;
  g().reset();
  useNetworkStore.setState({ status: 'connecting', selfSessionId: null, selfSpace: '' });
});

afterEach(() => {
  conn?.dispose();
  conn = null;
  vi.useRealTimers();
});

describe('연결이 완전히 끝나면', () => {
  it('손님 방문 상태(배치·주인 이름·실내 등록)를 지운다', async () => {
    const { first } = await connect();
    becomeGuest(first);
    first.finish();
    expect(g()).toMatchObject({ space: '', ownerName: '', interior: null });
    expect(getHouseInterior(FRIEND_SPACE)).toBeNull();
    expect(interiorPlaceName(FRIEND_SPACE, '내 집')).toBe('내 집');
    expect(useNetworkStore.getState().status).toBe('offline');
  });

  it('다른 창이 넘겨받아 끝난 경우(REPLACED)에도 지운다', async () => {
    const { first } = await connect();
    becomeGuest(first);
    first.finish(CLOSE_CODES.REPLACED);
    expect(g().space).toBe('');
    expect(getHouseInterior(FRIEND_SPACE)).toBeNull();
    expect(useNetworkStore.getState().status).toBe('replaced');
  });

  it('새로 입장한 연결에는 예전 손님 정보가 없고, 예전 방의 늦은 메시지는 무시된다', async () => {
    const { first } = await connect();
    becomeGuest(first);
    const second = new FakeRoom('s-2');
    sdk.rooms.push(second);
    first.finish();
    await vi.advanceTimersByTimeAsync(4100);
    await vi.waitFor(() => expect(useNetworkStore.getState().selfSessionId).toBe('s-2'));
    useNetworkStore.setState({ selfSpace: '' });
    expect(g().space).toBe('');
    // 끝난 예전 방에서 늦게 도착한 방문·배치 메시지 → 아무것도 바뀌지 않는다
    first.emit(EVENT.VISIT_HOME, visit());
    first.emit(EVENT.HOME_LAYOUT_UPDATE, { space: FRIEND_SPACE, template: 'cozy-basic', furniture: [CHAIR] });
    expect(g()).toMatchObject({ space: '', interior: null });
    expect(getHouseInterior(FRIEND_SPACE)).toBeNull();
    // 새 방의 방문 메시지는 평소처럼 받는다 (서버가 방문을 이어 주는 경우)
    second.emit(EVENT.VISIT_HOME, visit(OTHER_SPACE));
    expect(g().space).toBe(OTHER_SPACE);
    // 새 방에서 방문 중일 때 예전 방의 방문 끝 메시지가 와도 새 방문은 그대로
    first.emit(EVENT.HOME_VISIT_ENDED, { space: OTHER_SPACE, reason: 'kicked', message: '' });
    expect(g().space).toBe(OTHER_SPACE);
  });
});

describe('잠깐 끊겼다 다시 붙으면', () => {
  it('방문 상태를 그대로 두고, 다시 온 배치를 평소처럼 받는다', async () => {
    const { first } = await connect();
    becomeGuest(first);
    for (const cb of first.drop) cb();
    expect(useNetworkStore.getState().status).toBe('reconnecting');
    expect(g().space).toBe(FRIEND_SPACE);
    for (const cb of first.reconnect) cb();
    expect(useNetworkStore.getState().status).toBe('connected');
    expect(g().space).toBe(FRIEND_SPACE);
    expect(getHouseInterior(FRIEND_SPACE)).not.toBeNull();
    // 서버가 재접속 뒤 배치를 다시 보낸다
    first.emit(EVENT.VISIT_HOME, visit(FRIEND_SPACE, [SOFA, CHAIR]));
    expect(getHouseInterior(FRIEND_SPACE)!.furniture.map((f) => f.id)).toEqual([SOFA.id, CHAIR.id]);
  });
});

describe('손님이 정상적으로 나가면', () => {
  it('HOME_VISIT_ENDED 로 지금처럼 정리된다 (내 공간이 이미 마을이면 바로)', async () => {
    const { first } = await connect();
    becomeGuest(first);
    useNetworkStore.setState({ selfSpace: '' });
    first.emit(EVENT.HOME_VISIT_ENDED, { space: FRIEND_SPACE, reason: 'left', message: '' });
    expect(g().space).toBe('');
    expect(getHouseInterior(FRIEND_SPACE)).toBeNull();
  });
});

describe('dispose', () => {
  it('여러 번 불러도 오류가 없고 손님 상태를 지운다. 그 뒤 예전 방 메시지는 무시된다', async () => {
    const { c, first } = await connect();
    becomeGuest(first);
    expect(() => {
      c.dispose();
      c.dispose();
    }).not.toThrow();
    conn = null;
    expect(g().space).toBe('');
    expect(getHouseInterior(FRIEND_SPACE)).toBeNull();
    first.emit(EVENT.VISIT_HOME, visit());
    first.finish();
    expect(g().space).toBe('');
  });
});
