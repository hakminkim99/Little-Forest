/**
 * 잠든 무료 서버 깨우기.
 *
 * Render 무료 서버는 15분 동안 아무도 오지 않으면 잠들고, 다음 접속 때 깨어나는 데 1분쯤 걸린다.
 * 깨어나는 동안 Render 는 자기 "로딩 페이지"를 돌려주는데, 거기에는 CORS 헤더가 없어서
 * 브라우저의 fetch 는 "연결할 수 없어요" 오류로 보인다. 그래서:
 *  1) 페이지를 열자마자 /api/health 를 불러 서버를 미리 깨우고 (로그인하는 동안 깨어난다)
 *  2) 깨어날 때까지 몇 초마다 다시 물어보고
 *  3) 1.5초 안에 대답이 없으면 "숲을 깨우는 중" 화면을 보여 준다.
 * /api/health 는 로그인 없이 부를 수 있고 비밀 정보가 없다.
 */
import { create } from 'zustand';
import { GAME_SERVER_URL } from './config';
import { waitUntilAwake, type WakeStatus } from './wakeLoop';

export type { WakeStatus };

interface WakeState {
  status: WakeStatus;
  /** 깨우기를 시작한 시각 (Date.now) */
  startedAt: number;
}

export const useServerWakeStore = create<WakeState>(() => ({ status: 'idle', startedAt: 0 }));

/** 한 번 물어볼 때 최대 기다리는 시간 */
const ATTEMPT_TIMEOUT_MS = 10_000;

async function pingHealth(): Promise<boolean> {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ATTEMPT_TIMEOUT_MS);
  try {
    const res = await fetch(`${GAME_SERVER_URL}/api/health`, { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { ok?: unknown } | null;
    return body?.ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(id);
  }
}

let inFlight: Promise<boolean> | null = null;

/**
 * 서버를 깨우고, 깨어나면 true. 여러 곳에서 불러도 한 번만 돈다.
 * 이미 깨어 있으면 바로 true. 지난번에 포기했으면 처음부터 다시 시도한다.
 */
export function wakeServer(): Promise<boolean> {
  if (useServerWakeStore.getState().status === 'awake') return Promise.resolve(true);
  if (inFlight) return inFlight;
  useServerWakeStore.setState({ startedAt: Date.now() });
  inFlight = waitUntilAwake({
    ping: pingHealth,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    onStatus: (status) => useServerWakeStore.setState({ status }),
  }).finally(() => {
    inFlight = null;
  });
  return inFlight;
}
