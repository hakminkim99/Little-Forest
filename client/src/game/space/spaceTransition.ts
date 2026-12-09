import { create } from 'zustand';
import type { SpaceResultEvent } from '@little-forest/shared';
import { useNetworkStore } from '../../net/networkStore';
import { useSocialStore } from '../../social/socialStore';
import { touchInput } from '../../input/touchInput';
import { requestCameraSnap } from '../camera/cameraFocus';

/**
 * 마을 ↔ 집 안 화면 전환 (집 입장·퇴장).
 * 순서: 화면 어두워짐 → 서버에 요청 → 서버 승인 → 서버가 바꾼 공간·위치가 도착 → 카메라 맞춤 → 화면 밝아짐.
 * 서버가 거절하거나 응답이 없으면 공간·위치는 그대로 두고 화면만 다시 밝힌다 (위치는 서버가 기준이라 바뀐 것이 없다).
 * 전환하는 동안(phase ≠ idle)에는 이동·조이스틱·E·점프 입력을 받지 않는다.
 */
export type TransitionPhase = 'idle' | 'out' | 'waiting' | 'in';

export const FADE_OUT_MS = 250;
export const FADE_IN_MS = 320;
/** 서버 응답을 기다리는 최대 시간 */
const RESULT_TIMEOUT_MS = 4000;
/** 승인 뒤 바뀐 상태(내 공간)가 도착하기를 기다리는 최대 시간 */
const STATE_TIMEOUT_MS = 2000;

export const useSpaceTransition = create<{ phase: TransitionPhase }>(() => ({ phase: 'idle' }));

export function isSpaceTransitioning(): boolean {
  return useSpaceTransition.getState().phase !== 'idle';
}

let waitingResult: ((event: SpaceResultEvent | null) => void) | null = null;

/** 서버의 SPACE_RESULT (villageConnection 이 부른다). 기다리는 요청이 없으면 무시 */
export function receiveSpaceResult(event: SpaceResultEvent): void {
  const resolve = waitingResult;
  waitingResult = null;
  resolve?.(event);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** 다음 화면 그리기까지 (다른 탭으로 가 있어 그리기가 멈춘 경우에도 잠시 뒤엔 넘어간다 → 입력이 잠긴 채 남지 않게) */
const nextFrame = () =>
  new Promise<void>((r) => {
    requestAnimationFrame(() => r());
    setTimeout(r, 120);
  });

async function waitUntil(check: () => boolean, timeoutMs: number): Promise<boolean> {
  const start = performance.now();
  while (!check()) {
    if (performance.now() - start > timeoutMs) return false;
    await sleep(30);
  }
  return true;
}

/**
 * 전환 한 번. send 는 요청을 보내는 함수 (연결이 없어 못 보냈으면 false).
 * 이미 전환 중이면 아무것도 하지 않고 false.
 */
export async function runSpaceTransition(send: () => boolean): Promise<boolean> {
  if (isSpaceTransitioning()) return false;
  const set = (phase: TransitionPhase) => useSpaceTransition.setState({ phase });
  set('out');
  // 조이스틱을 놓은 상태로 (전환 뒤 엉뚱한 방향으로 걷지 않게)
  touchInput.reset();
  let ok = false;
  try {
    await sleep(FADE_OUT_MS);
    set('waiting');
    const result = await new Promise<SpaceResultEvent | null>((resolve) => {
      waitingResult = resolve;
      if (!send()) {
        waitingResult = null;
        resolve(null);
        return;
      }
      setTimeout(() => {
        if (waitingResult === resolve) {
          waitingResult = null;
          resolve(null);
        }
      }, RESULT_TIMEOUT_MS);
    });
    if (result?.ok) {
      // 서버가 바꾼 내 공간이 방 상태로 도착하면 내 캐릭터가 새 자리로 옮겨진다 (LocalPlayer)
      ok = await waitUntil(() => useNetworkStore.getState().selfSpace === result.space, STATE_TIMEOUT_MS);
      requestCameraSnap();
      // 새 자리·카메라가 한두 프레임 그려진 뒤에 밝힌다 (휙 지나가는 장면이 보이지 않게)
      await nextFrame();
      await nextFrame();
    } else {
      useSocialStore.getState().toast(result?.reason ?? '마을 서버의 응답이 없어서 그대로 있을게요.', 'warn');
    }
  } finally {
    waitingResult = null;
    set('in');
    await sleep(FADE_IN_MS);
    set('idle');
  }
  return ok;
}
