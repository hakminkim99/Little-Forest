import { beforeEach, describe, expect, it } from 'vitest';
import { getHouseInterior, type MyHome } from '@little-forest/shared';
import { HOME_MAX_ATTEMPTS, HOME_REQUEST_TIMEOUT_MS, useHomeStore } from './homeStore';

const home: MyHome = {
  homeId: '33333333-3333-4333-8333-333333333333',
  template: 'cozy-basic',
  templateVersion: 1,
  name: null,
  revision: 0,
  furniture: [{ id: '44444444-4444-4444-8444-444444444444', kind: 'bed', x: -4.2, z: -3, rotY: 0, variant: null }],
};
const s = () => useHomeStore.getState();

beforeEach(() => s().reset());

describe('내 개인 집 상태 (소유자 화면)', () => {
  it('처음 한 번 요청 → 기다리는 동안은 다시 보내지 않는다 → 받으면 ready, 그 뒤로는 묻지 않는다', () => {
    expect(s().beginRequest(1000)).toBe(true);
    expect(s().status).toBe('loading');
    expect(s().beginRequest(1500)).toBe(false);
    s().receive({ ok: true, created: true, home });
    expect(s()).toMatchObject({ status: 'ready', created: true, home });
    expect(s().beginRequest(99_999)).toBe(false);
  });

  it('답이 오지 않으면 시간이 지난 뒤 다시 보낼 수 있고, 정해진 횟수를 넘으면 error', () => {
    let now = 0;
    for (let i = 0; i < HOME_MAX_ATTEMPTS; i++) {
      expect(s().beginRequest(now)).toBe(true);
      now += HOME_REQUEST_TIMEOUT_MS;
      s().checkTimeout(now);
    }
    expect(s().status).toBe('error');
    expect(s().beginRequest(now + 1)).toBe(false);
  });

  it('보내지 못하면(연결 없음) 시도 횟수를 되돌린다', () => {
    expect(s().beginRequest(0)).toBe(true);
    s().cancelRequest();
    expect(s()).toMatchObject({ status: 'idle', attempts: 0 });
  });

  it('실패 답은 다시 시도할 수 있게 idle, 이미 받은 집은 늦게 온 실패로 지워지지 않는다', () => {
    s().beginRequest(0);
    s().receive({ ok: false, reason: '잠시 후에 다시 해 주세요.' });
    expect(s()).toMatchObject({ status: 'idle', error: '잠시 후에 다시 해 주세요.' });
    s().beginRequest(10);
    s().receive({ ok: true, created: false, home });
    s().receive({ ok: false, reason: '늦은 실패' });
    expect(s()).toMatchObject({ status: 'ready', home });
  });

  it('모양이 이상한 답은 무시', () => {
    s().beginRequest(0);
    s().receive({ ok: true, created: true, home: { ...home, furniture: 'x' } as unknown as MyHome });
    s().receive(null as never);
    expect(s().status).toBe('loading');
  });

  it('3단계: 받은 배치로 실내를 만들어 등록, revision 이 바뀌면 새 실내 (예전 화면을 그대로 쓰지 않게)', () => {
    s().receive({ ok: true, created: true, home });
    const first = s().interior!;
    expect(first.id).toBe(`home:${home.homeId}`);
    expect(getHouseInterior(first.id)).toBe(first);
    s().receive({ ok: true, created: false, home: { ...home, revision: 1, furniture: [{ ...home.furniture[0], z: -2.8 }] } });
    const second = s().interior!;
    expect(second).not.toBe(first);
    expect(second.revision).toBe(1);
    expect(getHouseInterior(first.id)).toBe(second);
  });

  it('3단계: 규칙에 어긋난 배치는 실내를 만들지 않는다 (같은 가구 id 두 번)', () => {
    s().beginRequest(0);
    s().receive({ ok: true, created: false, home: { ...home, furniture: [home.furniture[0], home.furniture[0]] } });
    expect(s()).toMatchObject({ status: 'error', interior: null });
    expect(getHouseInterior(`home:${home.homeId}`)).toBeNull();
  });

  it('reset (로그아웃·마을 이동): 처음 상태로', () => {
    s().beginRequest(0);
    s().receive({ ok: true, created: true, home });
    s().reset();
    expect(s()).toMatchObject({ status: 'idle', home: null, interior: null, attempts: 0 });
    expect(getHouseInterior(`home:${home.homeId}`)).toBeNull();
  });
});
