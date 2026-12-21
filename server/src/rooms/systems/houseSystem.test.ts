import { describe, expect, it } from 'vitest';
import {
  CHARACTER_CLEARANCE,
  DEFAULT_HOME_TEMPLATE_ID,
  HOME_GATE,
  SPAWN_POINTS,
  buildHomeInterior,
  registerDynamicInterior,
  releaseDynamicInterior,
  doorstep,
  getBuilding,
  getHouseInterior,
  isCircleBlocked,
  isVillagePosition,
  localToWorld,
  adventureDoorstep,
  adventurePortalPoint,
  adventurePortalReturnPose,
  CAVE,
  MINE2,
  mineDoorstep,
  minePortalPoint,
  minePortalReturnPose,
} from '@little-forest/shared';
import { HouseSystem, freeVillagePose, type HouseBody } from './houseSystem';

/** 집 문 앞 길 끝(문에서 0.9)에 서 있는 마을 플레이어 */
function atDoor(buildingId: string, userId = 'u1'): HouseBody {
  const p = doorstep(getBuilding(buildingId));
  return { userId, connected: true, space: '', action: '', x: p.x, z: p.z, rotY: 0.4, moving: true };
}

/** 실내 현관문 바로 앞 */
function atInteriorDoor(body: HouseBody) {
  const h = getHouseInterior(body.space)!;
  body.x = h.door.x;
  body.z = h.door.z - 0.6;
}

const T0 = 1_000_000;

describe('집 들어가기 (서버 검사)', () => {
  it('하늘색 지붕 집: 문 앞이면 들어가고, 실내 시작 자리로 옮겨진다', () => {
    const houses = new HouseSystem();
    const body = atDoor('house-sky');
    expect(houses.enter(body, 'house-sky', T0, false)).toEqual({ ok: true, space: 'house-sky' });
    const h = getHouseInterior('house-sky')!;
    expect(body).toMatchObject({ space: 'house-sky', x: h.spawn.x, z: h.spawn.z, rotY: h.spawn.rotY, moving: false });
  });

  it('같은 집에 먼저 들어온 사람이 있으면 겹치지 않는 옆자리에 선다', () => {
    const houses = new HouseSystem();
    const a = atDoor('house-sky', 'userA');
    const b = atDoor('house-sky', 'userB');
    houses.enter(a, 'house-sky', T0, false);
    houses.enter(b, 'house-sky', T0, false, [{ x: a.x, z: a.z }]);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(0.95);
    expect(b.space).toBe('house-sky');
  });

  it('복숭아색 지붕 집도 들어갈 수 있다', () => {
    const houses = new HouseSystem();
    const body = atDoor('house-peach');
    expect(houses.enter(body, 'house-peach', T0, false)).toEqual({ ok: true, space: 'house-peach' });
    expect(body.space).toBe('house-peach');
  });

  it('문에서 멀면 거절 (위치는 서버 값 기준, 그대로 남는다)', () => {
    const houses = new HouseSystem();
    const b = getBuilding('house-sky');
    const far = localToWorld(b.x, b.z, b.rotY, 0, b.depth / 2 + 2.5);
    const body = { ...atDoor('house-sky'), x: far.x, z: far.z };
    const r = houses.enter(body, 'house-sky', T0, false);
    expect(r.ok).toBe(false);
    expect(body).toMatchObject({ space: '', x: far.x, z: far.z });
  });

  it('다른 집 문 앞에서 이 집에 들어가려 하면 거절', () => {
    const houses = new HouseSystem();
    expect(houses.enter(atDoor('house-peach'), 'house-sky', T0, false).ok).toBe(false);
  });

  it('없는 건물 id 는 거절', () => {
    const houses = new HouseSystem();
    for (const id of ['house-nope', '', '../house-sky', 'HOUSE-SKY']) {
      const body = atDoor('house-sky');
      expect(houses.enter(body, id, T0, false).ok).toBe(false);
      expect(body.space).toBe('');
    }
  });

  it('주민의 집은 문 앞이어도 거절 (업데이트 25-C: 상점은 포근이네 상점으로 들어간다)', () => {
    const houses = new HouseSystem();
    const shop = atDoor('shop');
    expect(houses.enter(shop, 'shop', T0, false)).toEqual({ ok: true, space: 'shop' });
    for (const id of ['villager-house']) {
      const body = atDoor(id);
      const r = houses.enter(body, id, T0, false);
      expect(r).toEqual({ ok: false, reason: '이 건물에는 들어갈 수 없어요.' });
      expect(body.space).toBe('');
    }
  });

  it('이미 집 안이면 중복 입장 거절 — 다른 집으로 순간이동도 안 된다', () => {
    const houses = new HouseSystem(0);
    const body = atDoor('house-sky');
    houses.enter(body, 'house-sky', T0, false);
    // 실내 좌표를 그대로 두고 다른 집에 들어가겠다고 요청
    expect(houses.enter(body, 'house-peach', T0 + 5000, false)).toEqual({ ok: false, reason: '이미 집 안에 있어요.' });
    expect(houses.enter(body, 'house-sky', T0 + 5000, false).ok).toBe(false);
    expect(body.space).toBe('house-sky');
  });

  it('연결이 끊긴 상태·낚시 등 활동 중·점프 중이면 거절', () => {
    const houses = new HouseSystem();
    expect(houses.enter({ ...atDoor('house-sky'), connected: false }, 'house-sky', T0, false).ok).toBe(false);
    expect(houses.enter({ ...atDoor('house-sky'), action: 'fishing' }, 'house-sky', T0, false).ok).toBe(false);
    expect(houses.enter({ ...atDoor('house-sky'), action: 'gather' }, 'house-sky', T0, false).ok).toBe(false);
    expect(houses.enter(atDoor('house-sky'), 'house-sky', T0, true).ok).toBe(false);
    expect(houses.enter(null, 'house-sky', T0, false).ok).toBe(false);
  });
});

describe('집에서 나가기 (서버 검사)', () => {
  it('실내 현관 앞에서 나가면 들어가기 전 마을 위치·방향으로 돌아온다', () => {
    const houses = new HouseSystem();
    const body = atDoor('house-sky');
    const before = { x: body.x, z: body.z, rotY: body.rotY };
    houses.enter(body, 'house-sky', T0, false);
    atInteriorDoor(body);
    expect(houses.exit(body, T0 + 2000)).toEqual({ ok: true, space: '' });
    expect(body).toMatchObject({ space: '', ...before, moving: false });
  });

  it('실내 출구에서 멀면 거절 (집 안에 그대로)', () => {
    const houses = new HouseSystem();
    const body = atDoor('house-sky');
    houses.enter(body, 'house-sky', T0, false);
    // 들어온 자리 = 현관에서 1.9 안쪽 → 서버 나가기 범위(1.3 + 여유 0.3) 밖
    const r = houses.exit(body, T0 + 2000);
    expect(r.ok).toBe(false);
    expect(body.space).toBe('house-sky');
  });

  it('마을에 있으면 나가기 거절, 반복 요청도 막힌다', () => {
    const houses = new HouseSystem();
    expect(houses.exit(atDoor('house-sky'), T0).ok).toBe(false);
    const body = atDoor('house-sky');
    houses.enter(body, 'house-sky', T0, false);
    atInteriorDoor(body);
    // 들어온 직후 연타 → 쿨다운으로 거절
    expect(houses.exit(body, T0 + 100)).toEqual({ ok: false, reason: '잠시 후에 다시 해 주세요.' });
    expect(houses.exit(body, T0 + 2000).ok).toBe(true);
    // 이미 나온 뒤 같은 요청을 또 보내면 거절
    expect(houses.exit(body, T0 + 2001).ok).toBe(false);
    expect(houses.exit(body, T0 + 9000).ok).toBe(false);
    expect(body.space).toBe('');
  });

  it('나온 직후 바로 다시 들어가려 하면 쿨다운으로 거절', () => {
    const houses = new HouseSystem();
    const body = atDoor('house-sky');
    houses.enter(body, 'house-sky', T0, false);
    atInteriorDoor(body);
    houses.exit(body, T0 + 2000);
    expect(houses.enter(body, 'house-sky', T0 + 2100, false).ok).toBe(false);
    expect(houses.enter(body, 'house-sky', T0 + 4000, false).ok).toBe(true);
  });
});

describe('저장할 마을 위치', () => {
  it('집 안에서는 실내 좌표가 아니라 들어가기 전 마을 위치', () => {
    const houses = new HouseSystem();
    const body = atDoor('house-peach');
    const before = { x: body.x, z: body.z, rotY: body.rotY };
    houses.enter(body, 'house-peach', T0, false);
    expect(houses.villagePose(body)).toEqual(before);
    expect(houses.villagePose({ ...body, space: '', x: 1, z: 2, rotY: 3 })).toEqual({ x: 1, z: 2, rotY: 3 });
  });

  it('보관한 위치가 없으면(예: 서버 재시작 직후 넘겨받음) 그 집 문 앞, 모르는 공간이면 저장하지 않음', () => {
    const houses = new HouseSystem();
    const step = doorstep(getBuilding('house-sky'));
    const h = getHouseInterior('house-sky')!;
    expect(houses.villagePose({ userId: 'x', space: 'house-sky', x: h.spawn.x, z: h.spawn.z, rotY: 0 })).toMatchObject({ x: step.x, z: step.z });
    expect(houses.villagePose({ userId: 'x', space: 'house-nope', x: 100, z: 0, rotY: 0 })).toBeNull();
  });

  it('forget 하면 보관한 위치가 지워진다 (사용자 ID 기준)', () => {
    const houses = new HouseSystem();
    const a = atDoor('house-sky', 'userA');
    const b = atDoor('house-sky', 'userB');
    b.x += 0.3;
    houses.enter(a, 'house-sky', T0, false);
    houses.enter(b, 'house-sky', T0, false);
    houses.forget('userA');
    const step = doorstep(getBuilding('house-sky'));
    expect(houses.villagePose(a)).toMatchObject({ x: step.x, z: step.z });
    expect(houses.villagePose(b)!.x).toBeCloseTo(step.x + 0.3, 6);
  });
});

describe('개인 집 손님 (4-7단계)', () => {
  const homeId = '11111111-2222-4333-8444-555555555555';
  const interior = () => {
    const built = buildHomeInterior({ homeId, template: DEFAULT_HOME_TEMPLATE_ID, revision: 0, furniture: [] });
    if (!built.ok) throw new Error(built.reason);
    return built.interior;
  };
  // 마을의 안전한 자리 (광장 입장 지점)
  const P = SPAWN_POINTS[0];
  const inVillage = (userId = 'g1'): HouseBody => ({ userId, connected: true, space: '', action: '', x: P.x, z: P.z, rotY: 0.7, moving: true });

  it('손님 입장 검사: 입구 거리는 보지 않고, 점프·활동·가구·연결·쿨다운·마을 밖이면 거절', () => {
    const houses = new HouseSystem();
    expect(houses.checkGuestEntry(inVillage(), T0, false)).toEqual({ ok: true });
    expect(houses.checkGuestEntry(inVillage(), T0, true).ok).toBe(false);
    expect(houses.checkGuestEntry({ ...inVillage(), action: 'fishing' }, T0, false).ok).toBe(false);
    expect(houses.checkGuestEntry({ ...inVillage(), furnitureAction: 'sit' }, T0, false).ok).toBe(false);
    expect(houses.checkGuestEntry({ ...inVillage(), connected: false }, T0, false).ok).toBe(false);
    expect(houses.checkGuestEntry({ ...inVillage(), space: 'house-sky' }, T0, false).ok).toBe(false);
  });

  it('빈 입장 자리: 집 안 사람과 겹치지 않는 후보, 모두 차 있으면 null', () => {
    const houses = new HouseSystem();
    const h = interior();
    expect(houses.guestSpawn(h, [])).toEqual(h.spawn);
    const second = houses.guestSpawn(h, [h.spawn])!;
    expect(Math.hypot(second.x - h.spawn.x, second.z - h.spawn.z)).toBeGreaterThanOrEqual(CHARACTER_CLEARANCE);
    const all = [0, -1.1, 1.1, -2.2, 2.2].map((dx) => ({ x: h.spawn.x + dx, z: h.spawn.z }));
    expect(houses.guestSpawn(h, all)).toBeNull();
  });

  it('손님으로 들어갔다가 강제로 돌아오면 들어가기 전 자리로, 막혔으면 입구 근처 빈자리로 (쿨다운·현관 거리 무시)', () => {
    const houses = new HouseSystem();
    const h = interior();
    const body = inVillage();
    expect(houses.enterAsGuest(body, h, h.spawn, T0, false)).toEqual({ ok: true, space: h.id });
    expect(body).toMatchObject({ space: h.id, x: h.spawn.x, z: h.spawn.z });
    // 저장할 위치는 들어가기 전 마을 위치
    expect(houses.villagePose(body)).toEqual({ x: P.x, z: P.z, rotY: 0.7 });
    const pose = houses.forceReturn(body, T0 + 1, []);
    expect(pose).toEqual({ x: P.x, z: P.z, rotY: 0.7 });
    expect(body).toMatchObject({ space: '', x: P.x, z: P.z });

    const again = inVillage('g2');
    houses.enterAsGuest(again, h, h.spawn, T0, false);
    const back = houses.forceReturn(again, T0 + 1, [{ x: P.x, z: P.z }]);
    expect(Math.hypot(back.x - P.x, back.z - P.z)).toBeGreaterThanOrEqual(CHARACTER_CLEARANCE);
    expect(isVillagePosition(back.x, back.z)).toBe(true);
  });

  it('freeVillagePose: 비어 있으면 그대로, 겹치면 입구 근처의 막히지 않은 빈자리', () => {
    expect(freeVillagePose({ x: 3, z: 4, rotY: 1 }, [{ x: 10, z: 10 }])).toEqual({ x: 3, z: 4, rotY: 1 });
    const step = doorstep(HOME_GATE);
    const p = freeVillagePose({ x: step.x, z: step.z, rotY: 0 }, [{ x: step.x, z: step.z }]);
    expect(Math.hypot(p.x - step.x, p.z - step.z)).toBeGreaterThanOrEqual(CHARACTER_CLEARANCE);
    expect(isCircleBlocked(p.x, p.z)).toBe(false);
  });

  it('손님 퇴장에 occupied 를 넘기면 겹치지 않는 자리로, 넘기지 않으면(공용 집·내 집) 이전과 같다', () => {
    const houses = new HouseSystem(0);
    const h = interior();
    registerDynamicInterior(h, 'test');
    try {
      const body = inVillage();
      houses.enterAsGuest(body, h, h.spawn, T0, false);
      body.x = h.door.x;
      body.z = h.door.z - 0.6;
      expect(houses.checkExit(body, T0 + 10).ok).toBe(true);
      houses.exit(body, T0 + 10, [{ x: P.x, z: P.z }]);
      expect(body.space).toBe('');
      expect(Math.hypot(body.x - P.x, body.z - P.z)).toBeGreaterThanOrEqual(CHARACTER_CLEARANCE);
      // occupied 없이: 들어가기 전 자리 그대로 (기존 동작)
      const plain = inVillage('g3');
      houses.enterAsGuest(plain, h, h.spawn, T0, false);
      plain.x = h.door.x;
      plain.z = h.door.z - 0.6;
      houses.exit(plain, T0 + 10);
      expect(plain).toMatchObject({ x: P.x, z: P.z, space: '' });
    } finally {
      releaseDynamicInterior(h.id, 'test');
    }
  });
});

describe('업데이트 23-C: 수정 동굴 드나들기 (HouseSystem)', () => {
  it('숲 포탈 → 동굴 → 숲 포탈 앞. 그동안 저장할 위치는 늘 숲에 들어가기 전 마을 자리, 동굴에서 쓰러져도 분수로 보낼 수 있다', () => {
    const houses = new HouseSystem(0);
    const gate = adventureDoorstep(0.6);
    const body: HouseBody = { userId: 'u1', connected: true, space: '', action: '', x: gate.x, z: gate.z, rotY: 0.3, moving: false };
    expect(houses.enterAdventure(body, T0, false).ok).toBe(true);
    // 숲 입구에서는 동굴로 못 간다
    expect(houses.enterCave(body, T0 + 1, false)).toMatchObject({ ok: false });
    const p = adventurePortalPoint();
    body.x = p.x;
    body.z = p.z;
    expect(houses.enterCave(body, T0 + 2, true)).toMatchObject({ ok: false }); // 점프 중
    expect(houses.enterCave(body, T0 + 3, false)).toEqual({ ok: true, space: 'cave' });
    expect(body).toMatchObject({ space: 'cave', x: CAVE.spawn.x, z: CAVE.spawn.z });
    expect(houses.villagePose(body)).toEqual({ x: gate.x, z: gate.z, rotY: 0.3 });
    // 동굴 출구가 아니면 못 나간다
    expect(houses.exitCave(body, T0 + 4)).toMatchObject({ ok: false });
    body.x = CAVE.exit.x;
    body.z = CAVE.exit.z;
    expect(houses.exitCave(body, T0 + 5)).toEqual({ ok: true, space: 'adventure' });
    const back = adventurePortalReturnPose();
    expect(body).toMatchObject({ space: 'adventure', x: back.x, z: back.z });
    expect(houses.villagePose(body)).toEqual({ x: gate.x, z: gate.z, rotY: 0.3 });
    // 다시 동굴 → 쓰러짐 → 마을로
    body.x = p.x;
    body.z = p.z;
    expect(houses.enterCave(body, T0 + 6, false).ok).toBe(true);
    expect(houses.reviveToVillage(body, { x: 1, z: 2, rotY: 0 }, T0 + 7)).toBe(true);
    expect(body).toMatchObject({ space: '', x: 1, z: 2 });
  });

  it('마을·광산에서는 동굴에 들어갈 수 없다', () => {
    const houses = new HouseSystem(0);
    const p = adventurePortalPoint();
    for (const space of ['', 'mine']) {
      const body: HouseBody = { userId: 'u2', connected: true, space, action: '', x: p.x, z: p.z, rotY: 0, moving: false };
      expect(houses.enterCave(body, T0, false)).toMatchObject({ ok: false });
      expect(body.space).toBe(space);
    }
  });
});

describe('업데이트 24-B: 깊은 광산 드나들기 (HouseSystem)', () => {
  it('1층 포탈 → 깊은 광산 → 1층 포탈 앞. 그동안 저장할 위치는 늘 광산에 들어가기 전 마을 자리', () => {
    const houses = new HouseSystem(0);
    const door = mineDoorstep(0.5);
    const body: HouseBody = { userId: 'u1', connected: true, space: '', action: '', x: door.x, z: door.z, rotY: 0.3, moving: false };
    // 마을에서는 깊은 광산에 못 간다
    expect(houses.enterDeepMine(body, T0, false)).toMatchObject({ ok: false });
    expect(houses.enterMine(body, T0 + 1, false).ok).toBe(true);
    // 광산 입구 쪽에서는 못 간다 (포탈 범위 밖)
    expect(houses.enterDeepMine(body, T0 + 2, false)).toMatchObject({ ok: false, reason: '포탈에 조금 더 가까이 가 주세요.' });
    const p = minePortalPoint();
    body.x = p.x;
    body.z = p.z;
    expect(houses.enterDeepMine(body, T0 + 3, true)).toMatchObject({ ok: false }); // 점프 중
    body.action = 'mine';
    expect(houses.enterDeepMine(body, T0 + 4, false)).toMatchObject({ ok: false }); // 곡괭이질 중
    body.action = '';
    expect(houses.enterDeepMine(body, T0 + 5, false)).toEqual({ ok: true, space: 'mine2' });
    expect(body).toMatchObject({ space: 'mine2', x: MINE2.spawn.x, z: MINE2.spawn.z });
    expect(houses.villagePose(body)).toEqual({ x: door.x, z: door.z, rotY: 0.3 });
    expect(houses.enterDeepMine(body, T0 + 6, false)).toMatchObject({ ok: false }); // 이미 안
    // 출구 포탈이 아니면 못 나간다
    expect(houses.exitDeepMine(body, T0 + 7)).toMatchObject({ ok: false });
    body.x = MINE2.exit.x;
    body.z = MINE2.exit.z;
    expect(houses.exitDeepMine(body, T0 + 8)).toEqual({ ok: true, space: 'mine' });
    const back = minePortalReturnPose();
    expect(body).toMatchObject({ space: 'mine', x: back.x, z: back.z });
    expect(houses.villagePose(body)).toEqual({ x: door.x, z: door.z, rotY: 0.3 });
    // 1층에서 다시 깊은 광산으로 들어갈 때 나온 자리에서는 포탈 범위 밖 (바로 다시 들어가지 않는다)
    expect(houses.enterDeepMine(body, T0 + 9, false)).toMatchObject({ ok: false });
  });

  it('드나들기 대기 시간 안에는 거절, 다른 공간(숲·동굴)에서는 들어갈 수 없다', () => {
    const houses = new HouseSystem(1000);
    const p = minePortalPoint();
    const body: HouseBody = { userId: 'u3', connected: true, space: 'mine', action: '', x: p.x, z: p.z, rotY: 0, moving: false };
    expect(houses.enterDeepMine(body, T0, false).ok).toBe(true);
    body.x = MINE2.exit.x;
    body.z = MINE2.exit.z;
    expect(houses.exitDeepMine(body, T0 + 500)).toMatchObject({ ok: false, reason: '잠시 후에 다시 해 주세요.' });
    expect(houses.exitDeepMine(body, T0 + 1000).ok).toBe(true);
    for (const space of ['adventure', 'cave']) {
      const other: HouseBody = { userId: 'u4', connected: true, space, action: '', x: p.x, z: p.z, rotY: 0, moving: false };
      expect(houses.enterDeepMine(other, T0, false)).toMatchObject({ ok: false });
      expect(other.space).toBe(space);
    }
  });
});
