/** 잠든 서버가 깨어날 때까지 다시 묻는 규칙 (브라우저 없이 시험할 수 있게 serverWake.ts 에서 떼어 냄) */

export type WakeStatus = 'idle' | 'checking' | 'waking' | 'awake' | 'failed';

/** 이 시간 안에 대답이 오면 "깨우는 중" 화면 없이 바로 넘어간다 */
export const SHOW_WAKING_AFTER_MS = 1_500;
/** 이만큼 기다려도 안 깨어나면 포기하고 평소 오류 화면으로 넘긴다 (Render 는 보통 1분 안에 깨어난다) */
export const GIVE_UP_AFTER_MS = 150_000;
/** n 번째(0부터) 실패 뒤 다시 물어보기까지 쉬는 시간: 1초, 2초, 3초, 이후 4초씩 */
export function retryDelayMs(attempt: number): number {
  return Math.min(4_000, 1_000 * (attempt + 1));
}

export interface WakeDeps {
  /** 서버가 깨어 있으면 true */
  ping: () => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  onStatus: (status: WakeStatus) => void;
  giveUpAfterMs?: number;
  showWakingAfterMs?: number;
}

/** 깨어날 때까지 계속 물어본다. 깨어나면 true, 너무 오래 걸리면 false. (시험하기 쉽게 의존성을 받는다) */
export async function waitUntilAwake(deps: WakeDeps): Promise<boolean> {
  const giveUp = deps.giveUpAfterMs ?? GIVE_UP_AFTER_MS;
  const showWaking = deps.showWakingAfterMs ?? SHOW_WAKING_AFTER_MS;
  const start = deps.now();
  let shownWaking = false;
  deps.onStatus('checking');
  // 첫 대답이 늦으면 기다리는 도중에도 "깨우는 중"으로 바꾼다
  const timer = setTimeout(() => {
    shownWaking = true;
    deps.onStatus('waking');
  }, showWaking);
  try {
    for (let attempt = 0; ; attempt++) {
      if (await deps.ping()) {
        deps.onStatus('awake');
        return true;
      }
      if (!shownWaking) {
        shownWaking = true;
        deps.onStatus('waking');
      }
      if (deps.now() - start >= giveUp) {
        deps.onStatus('failed');
        return false;
      }
      await deps.sleep(retryDelayMs(attempt));
    }
  } finally {
    clearTimeout(timer);
  }
}
