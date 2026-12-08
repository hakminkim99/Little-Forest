import { describe, expect, it } from 'vitest';
import {
  JUMP_COOLDOWN_MS,
  JUMP_DURATION_MS,
  JUMP_HEIGHT,
  decideSpaceAction,
  isJumpCooldownOver,
  jumpOffset,
  jumpProgress,
  type SpaceKeyContext,
} from './jump';
import { BRIDGE_END_TOP, bridgeDeckTopAt, groundHeightAt } from '../world/height';
import { BRIDGE } from '../world/layout';
import { localToWorld } from '../math';

describe('점프 곡선', () => {
  it('시작·끝에서 0, 가운데서 최고 높이 (포물선 4·h·t·(1−t))', () => {
    expect(jumpOffset(0)).toBe(0);
    expect(jumpOffset(JUMP_DURATION_MS / 2)).toBeCloseTo(JUMP_HEIGHT, 6);
    expect(jumpOffset(JUMP_DURATION_MS)).toBe(0);
    for (const t of [0.1, 0.25, 0.4, 0.7, 0.9]) {
      expect(jumpOffset(t * JUMP_DURATION_MS)).toBeCloseTo(4 * JUMP_HEIGHT * t * (1 - t), 6);
    }
  });

  it('좌우 대칭이고 위로만 (땅 아래로 내려가지 않음)', () => {
    for (let ms = 0; ms <= JUMP_DURATION_MS; ms += 13) {
      const y = jumpOffset(ms);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(JUMP_HEIGHT + 1e-9);
      expect(y).toBeCloseTo(jumpOffset(JUMP_DURATION_MS - ms), 6);
    }
  });

  it('점프 전·착지 후·잘못된 값은 0 (끝난 점프가 남지 않음)', () => {
    for (const ms of [-1, -500, JUMP_DURATION_MS + 1, 10_000, Infinity, -Infinity, NaN]) expect(jumpOffset(ms)).toBe(0);
    expect(jumpProgress(Infinity)).toBe(-1);
    expect(jumpProgress(-1)).toBe(-1);
    expect(jumpProgress(JUMP_DURATION_MS / 2)).toBeCloseTo(0.5);
  });

  it('높이·시간은 요구 범위 (약 0.75, 600~700ms)', () => {
    expect(JUMP_HEIGHT).toBeGreaterThanOrEqual(0.7);
    expect(JUMP_HEIGHT).toBeLessThanOrEqual(0.8);
    expect(JUMP_DURATION_MS).toBeGreaterThanOrEqual(600);
    expect(JUMP_DURATION_MS).toBeLessThanOrEqual(700);
  });

  it('서버 쿨다운: 처음은 허용, 착지 전에는 거절', () => {
    expect(isJumpCooldownOver(undefined, 0)).toBe(true);
    expect(isJumpCooldownOver(1000, 1000 + JUMP_COOLDOWN_MS - 1)).toBe(false);
    expect(isJumpCooldownOver(1000, 1000 + JUMP_COOLDOWN_MS)).toBe(true);
  });
});

describe('지면 높이 + 점프 높이', () => {
  const peak = JUMP_DURATION_MS / 2;
  const at = (lx: number, lz: number) => localToWorld(BRIDGE.x, BRIDGE.z, BRIDGE.rotY, lx, lz);

  it('평지: 0 + 점프', () => {
    expect(groundHeightAt(-6, 3) + jumpOffset(peak)).toBeCloseTo(JUMP_HEIGHT, 6);
    expect(groundHeightAt(-6, 3) + jumpOffset(JUMP_DURATION_MS)).toBe(0);
  });

  it('다리 가운데: 판자 윗면 + 점프, 착지하면 다시 판자 윗면', () => {
    const c = at(0, 0);
    const ground = groundHeightAt(c.x, c.z);
    expect(ground).toBeCloseTo(bridgeDeckTopAt(0), 6);
    expect(ground).toBeGreaterThan(0.5);
    expect(ground + jumpOffset(peak)).toBeCloseTo(ground + JUMP_HEIGHT, 6);
    expect(ground + jumpOffset(JUMP_DURATION_MS + 1)).toBe(ground);
  });

  it('경사로: 경사로 높이 + 점프 (땅과 다리 끝 사이)', () => {
    const end = BRIDGE.length / 2;
    const p = at(0, end + BRIDGE.rampLength / 2);
    const ground = groundHeightAt(p.x, p.z);
    expect(ground).toBeGreaterThan(0);
    expect(ground).toBeLessThan(BRIDGE_END_TOP);
    expect(ground + jumpOffset(peak)).toBeCloseTo(ground + JUMP_HEIGHT, 6);
  });

  it('점프 중에도 지면 높이는 (x, z) 만으로 정해진다 (점프가 위치·충돌을 바꾸지 않음)', () => {
    const c = at(0, 1);
    const before = groundHeightAt(c.x, c.z);
    jumpOffset(peak);
    expect(groundHeightAt(c.x, c.z)).toBe(before);
  });
});

describe('Space 키 우선순위', () => {
  const base: SpaceKeyContext = { typing: false, dialogueOpen: false, fishingTarget: false, fishingActive: false, uiBlocking: false };
  const decide = (over: Partial<SpaceKeyContext>) => decideSpaceAction({ ...base, ...over });

  it('아무 상황도 아니면 점프', () => {
    expect(decide({})).toBe('jump');
  });
  it('입력창에 글자를 치는 중이면 아무것도 안 함 (대화·낚시 중이어도)', () => {
    expect(decide({ typing: true })).toBe('none');
    expect(decide({ typing: true, dialogueOpen: true, fishingTarget: true })).toBe('none');
  });
  it('꾹 눌러 반복되는 입력은 무시 (한 번 누르면 한 번만)', () => {
    expect(decide({ repeat: true })).toBe('none');
  });
  it('대화창이 열려 있으면 다음 대사 (낚시 자리여도)', () => {
    expect(decide({ dialogueOpen: true })).toBe('dialogue');
    expect(decide({ dialogueOpen: true, fishingTarget: true, fishingActive: true })).toBe('dialogue');
  });
  it('낚시 자리·낚시 중이면 낚시 동작 (점프하지 않음)', () => {
    expect(decide({ fishingTarget: true })).toBe('fish');
    expect(decide({ fishingActive: true })).toBe('fish');
  });
  it('메뉴·가방·관리 창이 열려 있으면 점프·낚시를 하지 않는다', () => {
    expect(decide({ uiBlocking: true })).toBe('none');
    expect(decide({ uiBlocking: true, fishingTarget: true })).toBe('none');
  });
});
