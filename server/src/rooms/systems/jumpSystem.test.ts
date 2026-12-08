import { describe, expect, it } from 'vitest';
import { JUMP_COOLDOWN_MS, JUMP_DURATION_MS } from '@little-forest/shared';
import { PlayerState } from '../schema/VillageState';
import { JumpSystem, type JumpingBody } from './jumpSystem';

const body = (over: Partial<JumpingBody> = {}): JumpingBody => ({ connected: true, action: '', jumpSeq: 0, ...over });

describe('JumpSystem (서버 점프 검증)', () => {
  it('땅에 있는 플레이어의 점프를 승인하고 jumpSeq 를 1 올린다', () => {
    const j = new JumpSystem();
    const b = body();
    expect(j.tryJump('a', b, 1000)).toBe('ok');
    expect(b.jumpSeq).toBe(1);
  });

  it('착지하기 전(쿨다운 안)의 점프는 거절하고 jumpSeq 는 그대로', () => {
    const j = new JumpSystem();
    const b = body();
    expect(j.tryJump('a', b, 1000)).toBe('ok');
    expect(j.tryJump('a', b, 1000 + JUMP_COOLDOWN_MS - 1)).toBe('cooldown');
    expect(b.jumpSeq).toBe(1);
    // 착지한 뒤에는 다시 뛸 수 있다
    expect(j.tryJump('a', b, 1000 + JUMP_COOLDOWN_MS)).toBe('ok');
    expect(b.jumpSeq).toBe(2);
  });

  it('쿨다운은 점프 시간(착지)보다 짧지 않다', () => {
    expect(JUMP_COOLDOWN_MS).toBeGreaterThanOrEqual(JUMP_DURATION_MS);
  });

  it('요청을 몰아서 보내도(도배) 착지 한 번에 한 번만 승인된다', () => {
    const j = new JumpSystem();
    const b = body();
    let ok = 0;
    // 3초 동안 10ms 마다 요청 = 300번
    for (let t = 0; t < 3000; t += 10) if (j.tryJump('a', b, 5000 + t) === 'ok') ok++;
    expect(ok).toBe(Math.ceil(3000 / JUMP_COOLDOWN_MS));
    expect(b.jumpSeq).toBe(ok);
  });

  it('없는 플레이어·연결이 끊긴 플레이어·낚시 중인 플레이어는 거절', () => {
    const j = new JumpSystem();
    expect(j.tryJump('ghost', undefined, 1000)).toBe('unknown');
    const off = body({ connected: false });
    expect(j.tryJump('b', off, 1000)).toBe('offline');
    const fishing = body({ action: 'fishing' });
    const bite = body({ action: 'fishBite' });
    expect(j.tryJump('c', fishing, 1000)).toBe('busy');
    expect(j.tryJump('d', bite, 1000)).toBe('busy');
    expect(off.jumpSeq + fishing.jumpSeq + bite.jumpSeq).toBe(0);
    // 거절은 쿨다운을 시작하지 않는다: 낚시를 끝내면 바로 뛸 수 있다
    fishing.action = '';
    expect(j.tryJump('c', fishing, 1001)).toBe('ok');
  });

  it('플레이어마다 쿨다운이 따로이고, 나간 뒤 다시 들어오면 새로 시작', () => {
    const j = new JumpSystem();
    const a = body();
    const b = body();
    expect(j.tryJump('a', a, 1000)).toBe('ok');
    expect(j.tryJump('b', b, 1001)).toBe('ok');
    j.remove('a');
    expect(j.tryJump('a', a, 1002)).toBe('ok');
  });

  it('실제 동기화 상태(PlayerState)의 jumpSeq 에 반영된다', () => {
    const j = new JumpSystem();
    const p = new PlayerState({
      userId: 'u',
      name: '테스트',
      species: 'cat',
      colorId: 'calico',
      x: 0,
      z: 0,
      rotY: 0,
      moving: false,
      emote: '',
      lastInputSeq: 0,
      connected: true,
      action: '',
      jumpSeq: 0,
    });
    expect(j.tryJump('a', p, 1000)).toBe('ok');
    expect(p.jumpSeq).toBe(1);
    // 위치는 바뀌지 않는다 (점프는 보이는 높이만)
    expect(p.x).toBe(0);
    expect(p.z).toBe(0);
  });
});
