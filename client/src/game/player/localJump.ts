import { JUMP_BLOCKING_ACTIONS, JUMP_CLIENT_EXTRA_GAP_MS, JUMP_DURATION_MS, jumpOffset } from '@little-forest/shared';
import { useHideSeekStore } from '../../hideseek/hideSeekStore';
import { isHideFrozen, isHider } from '../../hideseek/hideSeekModel';
import { useNetworkStore } from '../../net/networkStore';
import { getVillageConnection } from '../../net/villageConnection';
import { isSpaceTransitioning } from '../space/spaceTransition';

/**
 * 내 캐릭터의 점프 (업데이트 3단계).
 *
 * 반응이 빠르도록 Space 를 누르는 즉시 화면에서 뛰기 시작하고(낙관적 예측), 동시에 서버에 요청한다.
 * - 서버가 승인하면 jumpSeq 가 올라 다른 사람 화면에서도 뛴다 (내 화면은 이미 뛰는 중이라 그대로).
 * - 서버가 거절하면(REJECTED 'jump') cancel() 로 남은 점프를 짧게 내려앉히고 끝낸다 → 점프 상태가 남지 않는다.
 *
 * 높이는 "보이는 것"만 바뀐다. 위치·충돌·속도는 그대로 (MovementPredictor/서버가 계산).
 */

/** 거절된 점프를 내려앉히는 시간 (ms) */
const CANCEL_FALL_MS = 120;

const state = {
  /** 이번 점프를 시작한 시각 (performance.now). 점프한 적 없으면 -Infinity */
  startedAt: -Infinity,
  /** 거절로 거둔 시각과 그때의 높이 */
  cancelledAt: -Infinity,
  cancelledFrom: 0,
};

export const localJump = {
  /** 지금 새로 뛸 수 있는가: 착지한 뒤 조금 더 지났다 (공중에서 다시 뛰지 않음) */
  canStart(now: number): boolean {
    return now - state.startedAt >= JUMP_DURATION_MS + JUMP_CLIENT_EXTRA_GAP_MS && now - state.cancelledAt >= CANCEL_FALL_MS;
  },

  start(now: number): void {
    state.startedAt = now;
    state.cancelledAt = -Infinity;
  },

  /** 서버가 거절함: 공중이면 그 높이에서 빠르게 내려오고, 다음 점프는 바로 다시 시도할 수 있다 */
  cancel(now: number): void {
    const elapsed = now - state.startedAt;
    if (!(elapsed >= 0 && elapsed < JUMP_DURATION_MS)) return; // 이미 착지 → 거둘 것 없음
    state.cancelledFrom = jumpOffset(elapsed);
    state.cancelledAt = now;
    state.startedAt = -Infinity;
  },

  /** 점프를 시작한 뒤 흐른 시간 (애니메이션용). 거둔 점프·점프 없음 = Infinity */
  elapsed(now: number): number {
    const e = now - state.startedAt;
    return Number.isFinite(e) ? e : Infinity;
  },

  /** 지금 더할 높이 */
  offset(now: number): number {
    const since = now - state.cancelledAt;
    if (since >= 0 && since < CANCEL_FALL_MS) return state.cancelledFrom * (1 - since / CANCEL_FALL_MS);
    return jumpOffset(now - state.startedAt);
  },

  /** 새로 입장했거나 화면을 떠날 때 */
  reset(): void {
    state.startedAt = -Infinity;
    state.cancelledAt = -Infinity;
    state.cancelledFrom = 0;
  },
};

/**
 * Space 로 점프 시도 (GameScreen 의 키 처리에서 부른다). 뛰었으면 true.
 * - 공중이거나 착지 직후면 무시 (공중 점프 없음)
 * - 다른 창에 넘겨준 상태·낚시 중이면 무시
 * - 서버에 요청을 보내고, 화면에서는 바로 뛰기 시작한다 (승인·거절은 서버가 정함)
 * - 서버에 연결되어 있지 않은 "혼자 걷기" 상태에서는 내 화면에서만 뛴다
 */
export function tryLocalJump(): boolean {
  const now = performance.now();
  if (!localJump.canStart(now)) return false;
  // 집에 들어가거나 나오는 화면 전환 중에는 뛰지 않는다
  if (isSpaceTransitioning()) return false;
  const net = useNetworkStore.getState();
  if (net.status === 'replaced') return false;
  const selfAction = net.players.find((p) => p.isSelf)?.action ?? '';
  if (JUMP_BLOCKING_ACTIONS.includes(selfAction)) return false;
  // 가구에 앉거나 누워 있으면 뛰지 않는다 (서버도 거절한다)
  if (net.players.find((p) => p.isSelf)?.furnitureAction) return false;
  // 업데이트 20-C: 숨바꼭질에서 숨은 사람(숨기 전 포함)과 세는 술래는 뛰지 않는다 (서버도 거절한다)
  const hs = useHideSeekStore.getState().state;
  if (isHider(hs) || isHideFrozen(hs)) return false;
  localJump.start(now);
  getVillageConnection()?.sendJump();
  return true;
}
