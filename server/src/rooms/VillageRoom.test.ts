/**
 * 실제 서버를 띄우고 실제 WebSocket 클라이언트(SDK)로 접속해 보는 통합 테스트.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import {
  CLOSE_CODES,
  CHAT_MAX_LENGTH,
  EVENT,
  GREET_RANGE,
  INPUT_DT,
  MAX_PLAYERS,
  MOVE_SPEED,
  ROOM_NAME,
  SPAWN_POINTS,
  type AvatarAppearance,
  type JoinOptions,
  type RejectedEvent,
  type SocialEvent,
} from '@little-forest/shared';
import { createGameServer } from '../app';
import { createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { openLocalDatabase } from '../db/pgliteDb';
import { playerRepo, type PlayerRepo } from '../db/playerRepo';
import { villageRepo } from '../db/villageRepo';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { withDb } from '../services';
import type { PGlite } from '@electric-sql/pglite';

const env = loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true' });
let colyseus: ColyseusTestServer;
let auth: LocalAuth;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 테스트용 마을 2개와 구성원들 (실제 마이그레이션 SQL 을 PGlite 에서 실행) */
const VILLAGE = { main: '', other: '' };
const NOT_A_VILLAGE = '00000000-0000-4000-8000-000000000000';
interface Member {
  token: string;
  userId: string;
}
const members: Record<'main' | 'other', Member[]> = { main: [], other: [] };
let outsiderToken = '';
/** 구성원이지만 캐릭터를 아직 만들지 않은 사람 */
let noCharacterToken = '';
let pg: PGlite;
let players: PlayerRepo;

const look = (name: string, species: AvatarAppearance['species'] = 'cat'): AvatarAppearance => ({
  species,
  colorId: species === 'cat' ? 'calico' : species === 'bear' ? 'honey' : 'snow',
  name,
});

type TestJoin = JoinOptions & { token: string; userId?: string; appearance?: AvatarAppearance };
let memberCounter = { main: 0, other: 0 };
/** 매번 다른 구성원(사용자)으로 입장 옵션을 만든다 */
const options = (name: string, extra: Partial<TestJoin> & { village?: 'main' | 'other' } = {}): TestJoin => {
  const v = extra.village ?? 'main';
  const list = members[v];
  const m = list[memberCounter[v]++ % list.length];
  const { village: _v, ...rest } = extra;
  return { villageId: VILLAGE[v], appearance: look(name), token: m.token, userId: m.userId, ...rest };
};

/** 입장 + 첫 상태를 받을 때까지 기다림. 캐릭터는 화면(REST)에서 저장하듯 DB 에 먼저 저장해 둔다 */
async function join(o: TestJoin): Promise<ClientRoom<any, any>> {
  const { token, userId, appearance, ...joinOptions } = o;
  if (userId && appearance) await players.saveCharacter(userId, appearance);
  colyseus.sdk.auth.token = token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, joinOptions)) as ClientRoom<any, any>;
  await until(() => room.state?.players !== undefined);
  return room;
}

/** 조건이 맞을 때까지 기다림 */
async function until(check: () => boolean, timeout = 3000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('시간 초과');
    await sleep(20);
  }
}

/** 실제 클라이언트처럼 1/30초마다 입력을 보낸다 */
async function walk(room: ClientRoom<any, any>, dx: number, dz: number, seconds: number, startSeq: number) {
  let seq = startSeq;
  const count = Math.round(seconds / INPUT_DT);
  for (let i = 0; i < count; i++) {
    room.send('input', { seq: ++seq, dx, dz });
    await sleep(INPUT_DT * 1000);
  }
  return seq;
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const repo = villageRepo(local.db);
  players = playerRepo(local.db);
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local');

  const owner = await auth.createUser('owner@test.local', 'password-1234');
  const main = await repo.createVillage(owner.userId, '테스트 마을', true);
  const owner2 = await auth.createUser('owner2@test.local', 'password-1234');
  const other = await repo.createVillage(owner2.userId, '옆 마을', true);
  if (!main.ok || !other.ok) throw new Error('마을 생성 실패');
  VILLAGE.main = main.villageId;
  VILLAGE.other = other.villageId;
  members.main.push({ token: owner.accessToken, userId: owner.userId });
  members.other.push({ token: owner2.accessToken, userId: owner2.userId });
  for (let i = 0; i < MAX_PLAYERS + 3; i++) {
    const u = await auth.createUser(`m${i}@test.local`, 'password-1234');
    await pg.query(`insert into public.village_members (village_id, user_id) values ($1, $2)`, [VILLAGE.main, u.userId]);
    members.main.push({ token: u.accessToken, userId: u.userId });
  }
  for (let i = 0; i < 2; i++) {
    const u = await auth.createUser(`o${i}@test.local`, 'password-1234');
    await pg.query(`insert into public.village_members (village_id, user_id) values ($1, $2)`, [VILLAGE.other, u.userId]);
    members.other.push({ token: u.accessToken, userId: u.userId });
  }
  outsiderToken = (await auth.createUser('outsider@test.local', 'password-1234')).accessToken;
  const noChar = await auth.createUser('nochar@test.local', 'password-1234');
  await pg.query(`insert into public.village_members (village_id, user_id) values ($1, $2)`, [VILLAGE.main, noChar.userId]);
  noCharacterToken = noChar.accessToken;

  colyseus = await boot(createGameServer(env, services));
});
afterAll(async () => {
  await colyseus.shutdown();
});
beforeEach(async () => {
  await colyseus.cleanup();
  // 테스트끼리 저장 위치·장식물이 섞이지 않게
  await pg.exec('delete from public.player_positions; delete from public.placed_decorations;');
  memberCounter = { main: 0, other: 0 };
});

describe('입장 검사 (Colyseus onAuth)', () => {
  it('로그인하지 않은 사용자는 게임 방에 직접 접속할 수 없다', async () => {
    await expect(join(options('누구', { token: '' }))).rejects.toThrow(/로그인/);
    await expect(join(options('누구', { token: 'not-a-jwt' }))).rejects.toThrow(/로그인/);
  });

  it('위조·만료된 토큰은 거부', async () => {
    const otherAuth = await createLocalAuth({ pg: (await openLocalDatabase()).pg, publicUrl: 'http://test.local' });
    const forged = await otherAuth.signAccessToken('11111111-1111-4111-8111-111111111111', 'x@test.local');
    await expect(join(options('위조', { token: forged }))).rejects.toThrow(/로그인/);
    const expired = await auth.signAccessToken('11111111-1111-4111-8111-111111111111', 'x@test.local', -10);
    await expect(join(options('만료', { token: expired }))).rejects.toThrow(/만료/);
  });

  it('초대받지 않은 사용자는 마을 ID 를 알아도 들어올 수 없다', async () => {
    await expect(join(options('외부인', { token: outsiderToken }))).rejects.toThrow(/초대받지 않았어요/);
    // 다른 마을 구성원도 이 마을에는 못 들어온다
    await expect(join(options('옆마을', { token: members.other[0].token, userId: undefined }))).rejects.toThrow(/초대받지 않았어요/);
    await expect(join(options('누구', { villageId: NOT_A_VILLAGE }))).rejects.toThrow(/초대받지 않았어요/);
    await expect(join(options('누구', { villageId: 'dev-village' }))).rejects.toThrow(/마을 주소/);
  });

  it('캐릭터를 만들지 않은 구성원은 들어올 수 없다 (클라가 보낸 캐릭터는 쓰지 않음)', async () => {
    colyseus.sdk.auth.token = noCharacterToken;
    await expect(
      colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId: VILLAGE.main, appearance: look('몰래') } as JoinOptions),
    ).rejects.toThrow(/캐릭터를 먼저/);
  });

  it('production 에서 LOCAL_SUPABASE 를 켜면 서버가 시작을 거부, Supabase 설정이 없어도 거부', () => {
    expect(() => loadEnv({ NODE_ENV: 'production', LOCAL_SUPABASE: 'true' })).toThrow(/production/);
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(/SUPABASE_URL/);
  });

  it('구성원은 들어오고, 서버가 정한 userId 는 토큰의 사용자', async () => {
    const a = await join(options('나비'));
    await until(() => a.state.players.size === 1);
    const me = a.state.players.get(a.sessionId);
    expect(me.userId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('공용 마을 방', () => {
  it('같은 villageId 는 같은 방, 다른 villageId 는 다른 방', async () => {
    const a = await join(options('하나'));
    const b = await join(options('두리'));
    const c = await join(options('세찌', { village: 'other' }));
    expect(a.roomId).toBe(b.roomId);
    expect(c.roomId).not.toBe(a.roomId);
    await until(() => a.state.players.size === 2);
    expect(c.state.players.size).toBe(1);
  });

  it(`최대 ${MAX_PLAYERS}명, 그 다음 사람은 거부`, async () => {
    const rooms: ClientRoom<any, any>[] = [];
    for (let i = 0; i < MAX_PLAYERS; i++) rooms.push(await join(options(`친구${i}`)));
    await expect(join(options('아홉째'))).rejects.toThrow(/가득/);
    // 한 명이 나가면 다시 들어올 수 있다
    await rooms[0].leave();
    await sleep(100);
    const late = await join(options('늦은친구'));
    expect(late.roomId).toBe(rooms[1].roomId);
  });

  it('입장하면 서로의 이름·종·색·위치가 보이고, 나가면 사라진다', async () => {
    const a = await join(options('나비'));
    const b = await join({ ...options('곰곰'), appearance: look('곰곰', 'bear') });
    await until(() => a.state.players.size === 2 && b.state.players.size === 2);

    const bInA = a.state.players.get(b.sessionId);
    expect(bInA.name).toBe('곰곰');
    expect(bInA.species).toBe('bear');
    expect(bInA.colorId).toBe('honey');
    expect(bInA.connected).toBe(true);
    // 서로 다른 입장 지점
    const aInB = b.state.players.get(a.sessionId);
    expect(Math.hypot(aInB.x - bInA.x, aInB.z - bInA.z)).toBeGreaterThan(1);

    await b.leave();
    await until(() => a.state.players.size === 1);
    expect(a.state.players.get(b.sessionId)).toBeUndefined();
  });
});

describe('이동 동기화 (서버 권위)', () => {
  it('A 가 움직이면 B 에게도 같은 방향으로 움직임이 보인다 (그리고 반대로도)', async () => {
    const a = await join(options('나비'));
    const b = await join(options('곰곰'));
    await until(() => a.state.players.size === 2 && b.state.players.size === 2);

    const aStart = { ...b.state.players.get(a.sessionId) };
    await walk(a, 0, 1, 0.5, 0); // A: +z 로 0.5초
    await sleep(200);
    const aSeenByB = b.state.players.get(a.sessionId);
    expect(aSeenByB.z - aStart.z).toBeGreaterThan(MOVE_SPEED * 0.4);
    expect(Math.abs(aSeenByB.x - aStart.x)).toBeLessThan(0.05);
    expect(aSeenByB.rotY).toBeCloseTo(0, 3);
    expect(aSeenByB.moving).toBe(false); // 입력을 멈췄으므로 대기 상태

    const bStart = { ...a.state.players.get(b.sessionId) };
    await walk(b, -1, 0, 0.5, 0); // B: -x 로 0.5초
    await sleep(200);
    const bSeenByA = a.state.players.get(b.sessionId);
    expect(bStart.x - bSeenByA.x).toBeGreaterThan(MOVE_SPEED * 0.4);
    expect(bSeenByA.rotY).toBeCloseTo(-Math.PI / 2, 3);
  });

  it('범위를 벗어난 방향 값(속도 조작)은 무시된다', async () => {
    const a = await join(options('나비'));
    const b = await join(options('곰곰'));
    await until(() => b.state.players.size === 2);
    const start = { ...b.state.players.get(a.sessionId) };
    for (let i = 1; i <= 20; i++) a.send('input', { seq: i, dx: 50, dz: 0 });
    a.send('input', { seq: 21, dx: 'fast', dz: 0 });
    await sleep(400);
    const now = b.state.players.get(a.sessionId);
    expect(Math.hypot(now.x - start.x, now.z - start.z)).toBeLessThan(1e-3);
  });

  it('입력을 몰아서 보내도 걷는 속도를 넘지 못한다', async () => {
    const a = await join(options('나비'));
    await until(() => a.state.players.size === 1);
    const start = { ...a.state.players.get(a.sessionId) };
    const t0 = Date.now();
    for (let i = 1; i <= 25; i++) a.send('input', { seq: i, dx: 1, dz: 0 });
    await sleep(150);
    const elapsed = (Date.now() - t0) / 1000;
    const now = a.state.players.get(a.sessionId);
    // 흐른 시간 + 예산 여유(0.25초) 이상은 갈 수 없다
    expect(now.x - start.x).toBeLessThanOrEqual(MOVE_SPEED * (elapsed + 0.25) + 0.01);
  });
});

describe('감정 표현', () => {
  it('허용된 감정만 모두에게 보이고 잠시 후 사라진다', async () => {
    const a = await join(options('나비'));
    const b = await join(options('곰곰'));
    await until(() => b.state.players.size === 2);
    a.send('emote', { emote: 'heart' });
    await until(() => b.state.players.get(a.sessionId).emote === 'heart');
    a.send('emote', { emote: 'hacked' });
    await sleep(150);
    expect(b.state.players.get(a.sessionId).emote).toBe('heart');
  });
});

describe('끊김과 재접속', () => {
  it('갑자기 끊기면 캐릭터가 "연결 끊김"으로 남고, 재접속하면 같은 캐릭터로 돌아온다', async () => {
    const a = await join(options('나비'));
    const b = await join(options('곰곰'));
    await until(() => b.state.players.size === 2);
    const seq = await walk(a, 1, 0, 0.3, 0);
    await sleep(150);
    const before = { ...b.state.players.get(a.sessionId) };
    const token = a.reconnectionToken;
    const sessionId = a.sessionId;

    a.reconnection.enabled = false; // 테스트에서는 직접 재접속
    a.connection.close(); // 비정상 종료 흉내 (네트워크 끊김)
    await until(() => b.state.players.get(sessionId)?.connected === false);
    expect(b.state.players.size).toBe(2);

    const back = (await colyseus.sdk.reconnect(token)) as ClientRoom<any, any>;
    await until(() => back.state?.players !== undefined);
    expect(back.sessionId).toBe(sessionId);
    await until(() => b.state.players.get(sessionId)?.connected === true);
    const after = b.state.players.get(sessionId);
    expect(after.x).toBeCloseTo(before.x, 3);
    expect(after.lastInputSeq).toBe(seq);
  });

  it('완전히 나갔다가 다시 들어오면 마지막 위치에서 시작한다', async () => {
    const o = options('나비');
    const a = await join(o);
    await walk(a, 0, -1, 0.5, 0);
    await sleep(150);
    const last = { ...a.state.players.get(a.sessionId) };
    await a.leave();
    await sleep(100);
    const again = await join(o);
    await until(() => again.state.players.size === 1);
    const me = again.state.players.get(again.sessionId);
    expect(me.x).toBeCloseTo(last.x, 3);
    expect(me.z).toBeCloseTo(last.z, 3);
  });

  it('같은 사용자가 다른 창에서 들어오면 기존 창은 종료되고 캐릭터는 하나만 남는다', async () => {
    const o = options('나비');
    const first = await join(o);
    const watcher = await join(options('곰곰'));
    await walk(first, 1, 0, 0.3, 0);
    await sleep(150);
    const pos = { ...watcher.state.players.get(first.sessionId) };
    let closeCode = 0;
    first.onLeave((code) => (closeCode = code));

    const second = await join(o);
    await until(() => closeCode !== 0);
    expect(closeCode).toBe(CLOSE_CODES.REPLACED);
    await until(() => watcher.state.players.size === 2 && !watcher.state.players.get(first.sessionId));
    const me = watcher.state.players.get(second.sessionId);
    expect(me.x).toBeCloseTo(pos.x, 3);
  });
});

it('입장 지점은 광장', async () => {
  const a = await join(options('나비'));
  await until(() => a.state.players.size === 1);
  const me = a.state.players.get(a.sessionId);
  expect(SPAWN_POINTS.some((s) => Math.hypot(s.x - me.x, s.z - me.z) < 0.01)).toBe(true);
});

/** 방에서 오는 소셜 이벤트·거절을 모아 둔다 */
function collect(room: ClientRoom<any, any>) {
  const social: SocialEvent[] = [];
  const rejected: RejectedEvent[] = [];
  const history: SocialEvent[][] = [];
  room.onMessage(EVENT.SOCIAL, (e: SocialEvent) => social.push(e));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => rejected.push(e));
  room.onMessage(EVENT.SOCIAL_HISTORY, (e: SocialEvent[]) => history.push(e));
  return { social, rejected, history };
}

describe('채팅', () => {
  it('같은 마을 사람에게만 보이고, 이름·캐릭터 정보가 함께 온다', async () => {
    const a = await join(options('나비'));
    const aLog = collect(a);
    const b = await join({ ...options('곰돌'), appearance: look('곰돌', 'bear') });
    const bLog = collect(b);
    const other = await join(options('남의마을', { village: 'other' }));
    const otherLog = collect(other);

    b.send('chat', { text: '  안녕   나비야!  ' });
    await until(() => aLog.social.some((e) => e.kind === 'chat'));
    const msg = aLog.social.find((e) => e.kind === 'chat')!;
    expect(msg.text).toBe('안녕 나비야!');
    expect(msg.name).toBe('곰돌');
    expect(msg.species).toBe('bear');
    expect(msg.userId).toMatch(/^[0-9a-f-]{36}$/);
    // 보낸 사람 자신에게도 오고, 다른 마을에는 안 간다
    await until(() => bLog.social.some((e) => e.kind === 'chat'));
    await sleep(200);
    expect(otherLog.social.filter((e) => e.kind === 'chat')).toHaveLength(0);
  });

  it(`${CHAT_MAX_LENGTH}글자 넘는 메시지와 빈 메시지는 거부`, async () => {
    const a = await join(options('나비'));
    const log = collect(a);
    a.send('chat', { text: '가'.repeat(CHAT_MAX_LENGTH + 1) });
    a.send('chat', { text: '    ' });
    await until(() => log.rejected.length === 2);
    expect(log.rejected[0].reason).toMatch(/글자/);
    expect(log.social.filter((e) => e.kind === 'chat')).toHaveLength(0);
  });

  it('도배하면 거부되고 이유가 돌아온다', async () => {
    const a = await join(options('나비'));
    const b = await join(options('곰돌'));
    const aLog = collect(a);
    const bLog = collect(b);
    for (let i = 0; i < 10; i++) {
      a.send('chat', { text: `도배 ${i}` });
      await sleep(50);
    }
    await until(() => aLog.rejected.length > 0);
    await sleep(200);
    const delivered = bLog.social.filter((e) => e.kind === 'chat').length;
    expect(delivered).toBeGreaterThanOrEqual(1);
    expect(delivered).toBeLessThan(10);
    expect(aLog.rejected.every((r) => r.action === 'chat')).toBe(true);
  });

  it('나중에 들어온 사람은 최근 대화를 받는다', async () => {
    const a = await join(options('나비'));
    a.send('chat', { text: '먼저 온 사람의 말' });
    await sleep(150);
    const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, options('늦은친구'))) as ClientRoom<any, any>;
    const history = await new Promise<SocialEvent[]>((resolve) => room.onMessage(EVENT.SOCIAL_HISTORY, resolve));
    expect(history.some((e) => e.kind === 'chat' && e.text === '먼저 온 사람의 말')).toBe(true);
  });
});

describe('입장·퇴장 알림', () => {
  it('들어오면 join, 나가면 leave 이벤트', async () => {
    const a = await join(options('나비'));
    const log = collect(a);
    const b = await join(options('곰돌'));
    await until(() => log.social.some((e) => e.kind === 'join' && e.name === '곰돌'));
    await b.leave();
    await until(() => log.social.some((e) => e.kind === 'leave' && e.name === '곰돌'));
  });
});

describe('인사하기', () => {
  it('가까우면 인사가 모두에게 전달되고 인사한 쪽은 손을 흔든다', async () => {
    const a = await join(options('나비'));
    const b = await join(options('곰돌'));
    const bLog = collect(b);
    await until(() => a.state.players.size === 2);
    const pa = a.state.players.get(a.sessionId);
    const pb = a.state.players.get(b.sessionId);
    expect(Math.hypot(pa.x - pb.x, pa.z - pb.z)).toBeLessThanOrEqual(GREET_RANGE); // 광장 입장 지점끼리는 가깝다
    a.send('greet', { targetSessionId: b.sessionId });
    await until(() => bLog.social.some((e) => e.kind === 'greet'));
    const g = bLog.social.find((e) => e.kind === 'greet')!;
    expect(g.name).toBe('나비');
    expect(g.targetName).toBe('곰돌');
    expect(g.targetSessionId).toBe(b.sessionId);
    await until(() => b.state.players.get(a.sessionId).emote === 'wave');
  });

  it('멀리 있으면 서버가 거부한다', async () => {
    const a = await join(options('나비'));
    const b = await join(options('곰돌'));
    const aLog = collect(a);
    await walk(a, 0, 1, 1.2, 0); // 광장 밖(+z)으로 약 5 유닛 멀어짐
    await sleep(150);
    a.send('greet', { targetSessionId: b.sessionId });
    await until(() => aLog.rejected.length === 1);
    expect(aLog.rejected[0].reason).toMatch(/가까이/);
    expect(aLog.social.some((e) => e.kind === 'greet')).toBe(false);
  });

  it('자기 자신이나 없는 사람에게는 인사할 수 없다', async () => {
    const a = await join(options('나비'));
    const log = collect(a);
    a.send('greet', { targetSessionId: a.sessionId });
    a.send('greet', { targetSessionId: 'nobody' });
    await until(() => log.rejected.length === 2);
  });
});

describe('감정 표현 (몸 동작)', () => {
  it('앉기는 계속 유지되다가 걷기 시작하면 풀린다', async () => {
    const a = await join(options('나비'));
    const b = await join(options('곰돌'));
    await until(() => b.state.players.size === 2);
    a.send('emote', { emote: 'sit' });
    await until(() => b.state.players.get(a.sessionId).emote === 'sit');
    await sleep(700);
    expect(b.state.players.get(a.sessionId).emote).toBe('sit');
    await walk(a, 1, 0, 0.3, 0);
    await until(() => b.state.players.get(a.sessionId).emote === '');
  });

  it('춤추기·웃기도 다른 사람에게 보인다', async () => {
    const a = await join(options('나비'));
    const b = await join(options('곰돌'));
    await until(() => b.state.players.size === 2);
    a.send('emote', { emote: 'dance' });
    await until(() => b.state.players.get(a.sessionId).emote === 'dance');
    await sleep(700);
    a.send('emote', { emote: 'laugh' });
    await until(() => b.state.players.get(a.sessionId).emote === 'laugh');
  });
});

/** 모든 방에서 서로가 모두 보일 때까지 기다림 */
async function allSeeEachOther(rooms: ClientRoom<any, any>[]) {
  await until(
    () => rooms.every((r) => r.state.players.size === rooms.length && rooms.every((o) => r.state.players.get(o.sessionId))),
    5000,
  );
}

/** 한 명이 움직였을 때 다른 모든 사람에게도 같은 위치로 보이는지 */
async function expectMoveSeenByAll(rooms: ClientRoom<any, any>[], mover: number, dx: number, dz: number, seq: number) {
  const m = rooms[mover];
  const start = { ...m.state.players.get(m.sessionId) };
  const next = await walk(m, dx, dz, 0.3, seq);
  await sleep(200);
  const truth = m.state.players.get(m.sessionId);
  expect(Math.hypot(truth.x - start.x, truth.z - start.z)).toBeGreaterThan(MOVE_SPEED * 0.2);
  for (const r of rooms) {
    const seen = r.state.players.get(m.sessionId);
    expect(seen.x).toBeCloseTo(truth.x, 3);
    expect(seen.z).toBeCloseTo(truth.z, 3);
  }
  return next;
}

describe('멀티플레이 출시 점검 (실제 WebSocket 클라이언트 여러 개)', () => {
  it('2명: 둘 다 서로 보이고 서로의 이동이 같은 위치로 동기화된다', async () => {
    const rooms = [await join(options('하나')), await join(options('두리'))];
    await allSeeEachOther(rooms);
    await expectMoveSeenByAll(rooms, 0, 1, 0, 0);
    await expectMoveSeenByAll(rooms, 1, 0, -1, 0);
  });

  it('4명: 모두 서로 보이고, 각자의 이동이 나머지 3명에게 같은 위치로 보인다', async () => {
    const rooms: ClientRoom<any, any>[] = [];
    for (let i = 0; i < 4; i++) rooms.push(await join(options(`넷${i}`)));
    await allSeeEachOther(rooms);
    const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let i = 0; i < 4; i++) await expectMoveSeenByAll(rooms, i, dirs[i][0], dirs[i][1], 0);
  });

  it(`최대 ${MAX_PLAYERS}명: 모두 서로 보이고, 동시에 움직여도 모두에게 동기화되며, ${MAX_PLAYERS + 1}번째는 거부`, async () => {
    const rooms: ClientRoom<any, any>[] = [];
    for (let i = 0; i < MAX_PLAYERS; i++) rooms.push(await join(options(`가득${i}`)));
    await allSeeEachOther(rooms);
    await expect(join(options('넘침'))).rejects.toThrow(/가득/);
    // 8명이 동시에 걷기
    await Promise.all(rooms.map((r, i) => walk(r, Math.cos(i), Math.sin(i), 0.3, 0)));
    await sleep(250);
    for (const mover of rooms) {
      const truth = mover.state.players.get(mover.sessionId);
      for (const r of rooms) {
        const seen = r.state.players.get(mover.sessionId);
        expect(seen.x).toBeCloseTo(truth.x, 3);
        expect(seen.z).toBeCloseTo(truth.z, 3);
      }
    }
  });

  it('퇴장: 4명 중 1명이 나가면 남은 3명 화면에서 사라지고, 남은 사람끼리 계속 동기화된다', async () => {
    const rooms: ClientRoom<any, any>[] = [];
    for (let i = 0; i < 4; i++) rooms.push(await join(options(`퇴장${i}`)));
    await allSeeEachOther(rooms);
    const gone = rooms[2].sessionId;
    await rooms[2].leave();
    const rest = [rooms[0], rooms[1], rooms[3]];
    await allSeeEachOther(rest);
    for (const r of rest) expect(r.state.players.get(gone)).toBeUndefined();
    await expectMoveSeenByAll(rest, 0, 1, 0, 0);
  });

  it('네트워크 끊김 → 재접속: 다른 사람에게 "끊김"으로 보이다가 돌아오면 다시 움직임이 동기화된다', async () => {
    const rooms: ClientRoom<any, any>[] = [];
    for (let i = 0; i < 3; i++) rooms.push(await join(options(`끊김${i}`)));
    await allSeeEachOther(rooms);
    const a = rooms[0];
    const seq = await walk(a, 1, 0, 0.2, 0);
    await sleep(150);
    const { sessionId, reconnectionToken } = a;
    a.reconnection.enabled = false;
    a.connection.close();
    await until(() => rooms[1].state.players.get(sessionId)?.connected === false && rooms[2].state.players.get(sessionId)?.connected === false);
    // 끊긴 동안에도 나머지 둘은 정상 동기화
    await expectMoveSeenByAll([rooms[1], rooms[2]], 1, 0, 1, 0);

    const back = (await colyseus.sdk.reconnect(reconnectionToken)) as ClientRoom<any, any>;
    await until(() => back.state?.players !== undefined);
    expect(back.sessionId).toBe(sessionId);
    const all = [back, rooms[1], rooms[2]];
    await until(() => all.every((r) => r.state.players.get(sessionId)?.connected === true));
    await expectMoveSeenByAll(all, 0, -1, 0, seq);
  });
});
