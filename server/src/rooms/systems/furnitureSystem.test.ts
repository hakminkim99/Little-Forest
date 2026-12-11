/**
 * 가구 사용 서버 검사 (업데이트 4단계): 앉기·눕기·일어나기, 자리 예약, 동시 요청, 자리 비우기,
 * 그리고 앉아 있는 동안 점프·집 나가기가 막히는지.
 */
import { describe, expect, it } from 'vitest';
import { FURNITURE_TOGGLE_COOLDOWN_MS, doorstep, findFurnitureSpot, getBuilding, getHouseInterior } from '@little-forest/shared';
import { FurnitureSystem, isSeated, type SeatBody } from './furnitureSystem';
import { JumpSystem } from './jumpSystem';
import { HouseSystem } from './houseSystem';

const T0 = 1_000_000;
const LATER = T0 + FURNITURE_TOGGLE_COOLDOWN_MS + 1;

/** 그 자리에서 일어났을 때 서는 곳 = 가구 바로 옆 (거리 검사 통과) */
function nextTo(houseId: string, furnitureId: string, index = 0, over: Partial<SeatBody> = {}): SeatBody {
  const spot = findFurnitureSpot(houseId, furnitureId, index)!;
  return {
    connected: true,
    space: houseId,
    action: '',
    x: spot.stand.x,
    z: spot.stand.z,
    rotY: 0.3,
    moving: true,
    furnitureAction: '',
    furnitureId: '',
    furnitureSpot: 0,
    ...over,
  };
}

describe('가구 사용 — 앉기·눕기', () => {
  it('침대: 눕고, 위치·방향은 클라가 아니라 공용 가구 데이터의 자리로 정해진다', () => {
    const f = new FurnitureSystem();
    const body = nextTo('house-sky', 'house-sky:bed');
    const r = f.use('a', body, 'house-sky:bed', 0, T0, false);
    expect(r.ok).toBe(true);
    const spot = findFurnitureSpot('house-sky', 'house-sky:bed', 0)!;
    expect(body).toMatchObject({ x: spot.x, z: spot.z, rotY: spot.rotY, moving: false, furnitureAction: 'lie', furnitureId: 'house-sky:bed', furnitureSpot: 0 });
    expect(isSeated(body)).toBe(true);
    expect(f.ownerOf('house-sky', 'house-sky:bed', 0)).toBe('a');
  });

  it('소파: 두 자리에 두 명이 나란히 앉는다', () => {
    const f = new FurnitureSystem();
    const a = nextTo('house-sky', 'house-sky:sofa', 0);
    const b = nextTo('house-sky', 'house-sky:sofa', 1);
    expect(f.use('a', a, 'house-sky:sofa', 0, T0, false).ok).toBe(true);
    expect(f.use('b', b, 'house-sky:sofa', 1, T0, false).ok).toBe(true);
    expect(a.furnitureAction).toBe('sit');
    expect(b.furnitureAction).toBe('sit');
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.6);
    expect(f.reservedCount).toBe(2);
  });

  it('의자(책상 의자·식탁 의자)에 앉는다 — 두 집 모두', () => {
    for (const houseId of ['house-sky', 'house-peach']) {
      const h = getHouseInterior(houseId)!;
      for (const chair of h.furniture.filter((p) => p.kind === 'chair')) {
        const f = new FurnitureSystem();
        const body = nextTo(houseId, chair.id);
        expect(f.use('a', body, chair.id, 0, T0, false), chair.id).toMatchObject({ ok: true });
        expect(body.furnitureAction).toBe('sit');
        expect(body.rotY).toBeCloseTo(chair.rotY, 6);
      }
    }
  });

  it('복숭아색 집 침대(회전된 배치)에도 눕는다', () => {
    const f = new FurnitureSystem();
    const body = nextTo('house-peach', 'house-peach:bed');
    expect(f.use('a', body, 'house-peach:bed', 0, T0, false).ok).toBe(true);
    expect(body.furnitureAction).toBe('lie');
  });
});

describe('가구 사용 — 거절', () => {
  const tryWith = (over: Partial<SeatBody>, furnitureId = 'house-sky:sofa', index = 0, airborne = false) => {
    const f = new FurnitureSystem();
    const body = { ...nextTo('house-sky', 'house-sky:sofa', 0), ...over };
    const before = { x: body.x, z: body.z };
    const r = f.use('a', body, furnitureId, index, T0, airborne);
    return { r, body, before, f };
  };

  it('플레이어가 없거나 연결이 끊겼으면 거절', () => {
    expect(new FurnitureSystem().use('a', null, 'house-sky:sofa', 0, T0, false).ok).toBe(false);
    expect(tryWith({ connected: false }).r.ok).toBe(false);
  });

  it('마을(집 밖)에서는 집 가구에 앉을 수 없다 (광장 벤치만)', () => {
    const { r } = tryWith({ space: '' });
    expect(r).toEqual({ ok: false, reason: '여기에는 앉을 수 없어요.' });
  });

  it('다른 집의 가구는 거절 (가구 id 를 바꿔 보내도 소용없다)', () => {
    const { r, body, before } = tryWith({}, 'house-peach:sofa');
    expect(r).toEqual({ ok: false, reason: '이 집에 없는 가구예요.' });
    expect(body).toMatchObject({ ...before, furnitureAction: '' });
  });

  it('책상·식탁·탁자·책장은 앉을 수 없다', () => {
    for (const id of ['house-sky:desk', 'house-sky:diningTable', 'house-sky:coffeeTable', 'house-sky:bookshelf']) {
      const h = getHouseInterior('house-sky')!;
      if (!h.furniture.some((p) => p.id === id)) continue;
      expect(tryWith({}, id).r, id).toEqual({ ok: false, reason: '여기에는 앉거나 누울 수 없어요.' });
    }
  });

  it('없는 가구 id, 없는 자리 번호는 거절', () => {
    expect(tryWith({}, 'house-sky:throne').r.ok).toBe(false);
    expect(tryWith({}, 'house-sky:sofa', 2).r).toEqual({ ok: false, reason: '없는 자리예요.' });
    expect(tryWith({}, 'house-sky:bed', 1).r.ok).toBe(false);
  });

  it('멀리 있으면 거절 — 서버가 가진 위치로 잰다', () => {
    const h = getHouseInterior('house-sky')!;
    const { r, body } = tryWith({ x: h.spawn.x, z: h.spawn.z });
    expect(r).toEqual({ ok: false, reason: '조금 더 가까이 가 주세요.' });
    expect(body.furnitureAction).toBe('');
  });

  it('점프 중이거나 낚시 등 다른 활동(action) 중이면 거절, action 은 그대로', () => {
    expect(tryWith({}, 'house-sky:sofa', 0, true).r.ok).toBe(false);
    const { r, body } = tryWith({ action: 'fishing' });
    expect(r).toEqual({ ok: false, reason: '하던 일을 먼저 마쳐 주세요.' });
    expect(body.action).toBe('fishing');
  });

  it('이미 앉아 있으면 다른 가구로 바로 옮겨 앉을 수 없다', () => {
    const f = new FurnitureSystem();
    const body = nextTo('house-sky', 'house-sky:sofa', 0);
    f.use('a', body, 'house-sky:sofa', 0, T0, false);
    expect(f.use('a', body, 'house-sky:sofa', 1, LATER, false)).toEqual({ ok: false, reason: '이미 앉아 있어요. 먼저 일어나 주세요.' });
    expect(f.ownerOf('house-sky', 'house-sky:sofa', 1)).toBeUndefined();
  });

  it('앉자마자 일어나기 / 일어나자마자 앉기 도배는 쿨다운으로 거절', () => {
    const f = new FurnitureSystem();
    const body = nextTo('house-sky', 'house-sky:sofa', 0);
    f.use('a', body, 'house-sky:sofa', 0, T0, false);
    expect(f.leave('a', body, T0 + 10).ok).toBe(false);
    expect(isSeated(body)).toBe(true);
    expect(f.leave('a', body, LATER).ok).toBe(true);
    expect(f.use('a', body, 'house-sky:sofa', 0, LATER + 10, false).ok).toBe(false);
    expect(f.use('a', body, 'house-sky:sofa', 0, LATER * 2, false).ok).toBe(true);
  });
});

describe('가구 사용 — 자리 예약', () => {
  it('이미 사용 중인 자리는 거절되고, 거절된 사람은 제자리에 남는다', () => {
    const f = new FurnitureSystem();
    const a = nextTo('house-sky', 'house-sky:bed');
    const b = nextTo('house-sky', 'house-sky:bed');
    f.use('a', a, 'house-sky:bed', 0, T0, false);
    const before = { x: b.x, z: b.z };
    expect(f.use('b', b, 'house-sky:bed', 0, T0, false)).toEqual({ ok: false, reason: '이미 사용 중이에요.' });
    expect(b).toMatchObject({ ...before, furnitureAction: '' });
    expect(f.ownerOf('house-sky', 'house-sky:bed', 0)).toBe('a');
  });

  it('동시에 같은 자리를 요청하면 먼저 처리된 한 명만 승인된다 (같은 시각 요청 8개)', () => {
    const f = new FurnitureSystem();
    const ids = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];
    const bodies = ids.map(() => nextTo('house-sky', 'house-sky:chair', 0));
    const results = ids.map((id, i) => f.use(id, bodies[i], 'house-sky:chair', 0, T0, false));
    expect(results.filter((r) => r.ok).length).toBe(1);
    expect(results[0].ok).toBe(true);
    expect(bodies.filter(isSeated).length).toBe(1);
    expect(f.ownerOf('house-sky', 'house-sky:chair', 0)).toBe('s1');
    expect(f.reservedCount).toBe(1);
  });

  it('같은 가구 이름이라도 집이 다르면 다른 자리 (두 집의 침대를 동시에 쓸 수 있다)', () => {
    const f = new FurnitureSystem();
    expect(f.use('a', nextTo('house-sky', 'house-sky:bed'), 'house-sky:bed', 0, T0, false).ok).toBe(true);
    expect(f.use('b', nextTo('house-peach', 'house-peach:bed'), 'house-peach:bed', 0, T0, false).ok).toBe(true);
  });

  it('일어나면 자리가 비어 다른 사람이 앉을 수 있다. 다른 사람은 그대로', () => {
    const f = new FurnitureSystem();
    const a = nextTo('house-sky', 'house-sky:sofa', 0);
    const b = nextTo('house-sky', 'house-sky:sofa', 1);
    const c = nextTo('house-sky', 'house-sky:sofa', 0);
    f.use('a', a, 'house-sky:sofa', 0, T0, false);
    f.use('b', b, 'house-sky:sofa', 1, T0, false);
    const bBefore = { ...b };
    expect(f.leave('a', a, LATER).ok).toBe(true);
    expect(b).toEqual(bBefore);
    expect(f.ownerOf('house-sky', 'house-sky:sofa', 0)).toBeUndefined();
    expect(f.use('c', c, 'house-sky:sofa', 0, LATER, false).ok).toBe(true);
  });

  it('완전히 나가면(release) 자리가 비고 가구 상태도 지워진다', () => {
    const f = new FurnitureSystem();
    const a = nextTo('house-sky', 'house-sky:bed');
    f.use('a', a, 'house-sky:bed', 0, T0, false);
    f.release('a', a);
    expect(a.furnitureAction).toBe('');
    expect(f.reservedCount).toBe(0);
    expect(f.use('b', nextTo('house-sky', 'house-sky:bed'), 'house-sky:bed', 0, T0, false).ok).toBe(true);
    // 앉지 않은 사람의 release 는 다른 사람 자리를 건드리지 않는다
    f.release('zz');
    expect(f.ownerOf('house-sky', 'house-sky:bed', 0)).toBe('b');
  });
});

describe('가구 사용 — 일어나기', () => {
  it('서버가 정한 가구 바깥 자리로 옮겨지고 가구 상태가 지워진다', () => {
    for (const houseId of ['house-sky', 'house-peach']) {
      const h = getHouseInterior(houseId)!;
      for (const piece of h.furniture.filter((p) => ['bed', 'sofa', 'chair'].includes(p.kind))) {
        const f = new FurnitureSystem();
        const body = nextTo(houseId, piece.id);
        f.use('a', body, piece.id, 0, T0, false);
        const r = f.leave('a', body, LATER);
        const spot = findFurnitureSpot(houseId, piece.id, 0)!;
        expect(r).toEqual({ ok: true, pose: spot.stand });
        expect(body).toMatchObject({ x: spot.stand.x, z: spot.stand.z, rotY: spot.stand.rotY, furnitureAction: '', furnitureId: '', furnitureSpot: 0, moving: false });
      }
    }
  });

  it('앉아 있지 않으면 일어나기는 거절', () => {
    expect(new FurnitureSystem().leave('a', nextTo('house-sky', 'house-sky:bed'), T0)).toEqual({ ok: false, reason: '앉아 있지 않아요.' });
  });

  it('standPose: 앉아 있으면 일어날 자리, 아니면 지금 자리', () => {
    const f = new FurnitureSystem();
    const body = nextTo('house-sky', 'house-sky:bed');
    const here = { x: body.x, z: body.z, rotY: body.rotY };
    expect(f.standPose(body)).toEqual(here);
    f.use('a', body, 'house-sky:bed', 0, T0, false);
    expect(f.standPose(body)).toEqual(findFurnitureSpot('house-sky', 'house-sky:bed', 0)!.stand);
  });
});

describe('가구 사용 — 앉아 있는 동안 막히는 것', () => {
  it('점프는 busy 로 거절', () => {
    const f = new FurnitureSystem();
    const body = nextTo('house-sky', 'house-sky:sofa');
    f.use('a', body, 'house-sky:sofa', 0, T0, false);
    const jump = { ...body, jumpSeq: 0 };
    expect(new JumpSystem().tryJump('a', jump, T0 + 5000)).toBe('busy');
    expect(jump.jumpSeq).toBe(0);
    jump.furnitureAction = '';
    expect(new JumpSystem().tryJump('a', jump, T0 + 5000)).toBe('ok');
  });

  it('집 나가기는 "먼저 일어나 주세요" 로 거절, 일어나면 나갈 수 있다', () => {
    const houses = new HouseSystem(0);
    const s = doorstep(getBuilding('house-sky'));
    const house = { userId: 'u1', connected: true, space: '', action: '', x: s.x, z: s.z, rotY: 0, moving: false, furnitureAction: '' };
    expect(houses.enter(house, 'house-sky', T0, false).ok).toBe(true);
    const h = getHouseInterior('house-sky')!;
    house.x = h.door.x;
    house.z = h.door.z - 0.6;
    house.furnitureAction = 'sit';
    expect(houses.exit(house, T0 + 10)).toEqual({ ok: false, reason: '먼저 일어나 주세요.' });
    expect(house.space).toBe('house-sky');
    house.furnitureAction = '';
    expect(houses.exit(house, T0 + 20)).toEqual({ ok: true, space: '' });
  });
});

describe('광장 벤치에 앉기 (마을)', () => {
  it('벤치 앞에서 앉으면 서버가 정한 벤치 자리로 옮겨지고, 일어나면 벤치 앞에 선다', () => {
    const fs = new FurnitureSystem();
    const body = nextTo('', 'plaza-bench-0', 1);
    const r = fs.use('a', body, 'plaza-bench-0', 1, T0, false);
    expect(r.ok).toBe(true);
    const spot = findFurnitureSpot('', 'plaza-bench-0', 1)!;
    expect(body).toMatchObject({ x: spot.x, z: spot.z, rotY: spot.rotY, furnitureAction: 'sit', furnitureId: 'plaza-bench-0', furnitureSpot: 1, moving: false });
    const up = fs.leave('a', body, LATER);
    expect(up.ok).toBe(true);
    expect(body).toMatchObject({ x: spot.stand.x, z: spot.stand.z, furnitureAction: '' });
  });

  it('한 벤치에 두 명이 나란히, 같은 자리는 한 명만', () => {
    const fs = new FurnitureSystem();
    expect(fs.use('a', nextTo('', 'plaza-bench-3', 0), 'plaza-bench-3', 0, T0, false).ok).toBe(true);
    expect(fs.use('b', nextTo('', 'plaza-bench-3', 0), 'plaza-bench-3', 0, T0, false)).toEqual({ ok: false, reason: '이미 사용 중이에요.' });
    expect(fs.use('c', nextTo('', 'plaza-bench-3', 1), 'plaza-bench-3', 1, T0, false).ok).toBe(true);
  });

  it('멀리서·없는 자리·벤치가 아닌 소품·집 안에서 벤치 id 는 거절', () => {
    const fs = new FurnitureSystem();
    expect(fs.use('a', nextTo('', 'plaza-bench-0', 0, { x: 0, z: 0 }), 'plaza-bench-0', 0, T0, false)).toEqual({ ok: false, reason: '조금 더 가까이 가 주세요.' });
    expect(fs.use('a', nextTo('', 'plaza-bench-0', 0), 'plaza-bench-0', 2, T0, false)).toEqual({ ok: false, reason: '없는 자리예요.' });
    expect(fs.use('a', nextTo('', 'plaza-bench-0', 0), 'sign-forest', 0, T0, false)).toEqual({ ok: false, reason: '여기에는 앉을 수 없어요.' });
    expect(fs.use('a', nextTo('', 'plaza-bench-0', 0, { space: 'house-sky' }), 'plaza-bench-0', 0, T0, false).ok).toBe(false);
  });

  it('앉아 있으면 점프가 안 된다', () => {
    const fs = new FurnitureSystem();
    const body = nextTo('', 'plaza-bench-0', 0);
    fs.use('a', body, 'plaza-bench-0', 0, T0, false);
    expect(isSeated(body)).toBe(true);
    expect(new JumpSystem().tryJump('a', { ...body, jumpSeq: 0 }, T0 + 5000)).toBe('busy');
  });
});
