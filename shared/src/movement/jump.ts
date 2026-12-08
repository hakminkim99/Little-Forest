/**
 * 점프 (업데이트 3단계) — 클라와 서버가 함께 쓰는 값과 계산.
 *
 * 점프는 "보이는 높이"만 바꾼다. 이동(stepMovement)·충돌·속도는 그대로라서
 * 점프로 장애물·물·난간을 넘을 수는 없다.
 *
 * 최종 높이 = 지면 높이(groundHeightAt, 다리 위면 판자 윗면) + 점프 높이(jumpOffset).
 */

/** 점프 최고 높이 (유닛, 캐릭터 키는 약 2) */
export const JUMP_HEIGHT = 0.75;
/** 뛰어올라 다시 땅에 닿을 때까지 걸리는 시간 (ms) */
export const JUMP_DURATION_MS = 650;
/**
 * 서버가 다음 점프를 받아 주기까지의 최소 간격 (ms, 서버 시계 기준).
 * 착지하기 전에는 다시 뛸 수 없다 → 점프 시간과 같다.
 */
export const JUMP_COOLDOWN_MS = JUMP_DURATION_MS;
/**
 * 클라는 착지 후 이만큼 더 기다렸다가 다음 점프를 보낸다.
 * 네트워크 지연이 들쭉날쭉해도 서버 쿨다운에 걸려 거절되는 일이 거의 없게 하는 여유.
 */
export const JUMP_CLIENT_EXTRA_GAP_MS = 120;
/** 착지할 때 몸이 살짝 눌리는(찌그러지는) 시간 (ms) */
export const JUMP_LAND_SQUASH_MS = 160;
/** 이 활동 중에는 점프할 수 없다 (서버가 거절하고, 클라도 보내지 않는다) */
export const JUMP_BLOCKING_ACTIONS: readonly string[] = ['fishing', 'fishBite'];

/**
 * 점프 진행도 (0 = 막 뛰어오름, 1 = 착지). 점프 중이 아니면 -1.
 * @param elapsedMs 점프를 시작한 뒤 흐른 시간
 */
export function jumpProgress(elapsedMs: number): number {
  if (!(elapsedMs >= 0) || elapsedMs >= JUMP_DURATION_MS) return -1;
  return elapsedMs / JUMP_DURATION_MS;
}

/**
 * 점프로 더해지는 높이. 포물선 4·h·t·(1−t) — t=0.5 에서 최고(JUMP_HEIGHT), 양 끝에서 0.
 * 점프 중이 아니면(시작 전·착지 후·잘못된 값) 0.
 */
export function jumpOffset(elapsedMs: number): number {
  const t = jumpProgress(elapsedMs);
  if (t < 0) return 0;
  return 4 * JUMP_HEIGHT * t * (1 - t);
}

/** 서버가 이 점프를 받아 줘야 하는가 (서버 시계 기준, 클라가 보낸 시간·높이는 쓰지 않는다) */
export function isJumpCooldownOver(lastJumpAt: number | undefined, now: number): boolean {
  return lastJumpAt === undefined || now - lastJumpAt >= JUMP_COOLDOWN_MS;
}

// ───────────── Space 키 우선순위 ─────────────

export type SpaceKeyAction = 'none' | 'dialogue' | 'fish' | 'jump';

export interface SpaceKeyContext {
  /** 채팅 등 글자 입력창에 포커스가 있다 */
  typing: boolean;
  /** 꾹 누르고 있어서 반복되는 keydown */
  repeat?: boolean;
  /** 주민 대화창이 열려 있다 */
  dialogueOpen: boolean;
  /** 지금 상호작용 대상이 낚시 자리다 */
  fishingTarget: boolean;
  /** 낚시가 진행 중이다 ('idle' 이 아닌 단계) */
  fishingActive: boolean;
  /** 메뉴·가방·관리 창 등 게임 조작을 막는 창이 열려 있다 */
  uiBlocking: boolean;
}

/**
 * Space 를 눌렀을 때 할 일을 하나만 고른다.
 * 1) 입력창에 글자를 치는 중 → 아무것도 안 함 (스페이스가 그대로 입력됨)
 * 2) 대화창이 열려 있으면 → 다음 대사
 * 3) 낚시 자리·낚시 중이면 → 기존 낚시 동작
 * 4) 그 밖에는 → 점프 (메뉴 등 창이 열려 있으면 하지 않음)
 */
export function decideSpaceAction(ctx: SpaceKeyContext): SpaceKeyAction {
  if (ctx.typing || ctx.repeat) return 'none';
  if (ctx.dialogueOpen) return 'dialogue';
  if (ctx.uiBlocking) return 'none';
  if (ctx.fishingTarget || ctx.fishingActive) return 'fish';
  return 'jump';
}
