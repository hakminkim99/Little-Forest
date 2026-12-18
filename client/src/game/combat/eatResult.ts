/**
 * 업데이트 8-4: 먹기 결과 받기 (USE_ITEM_RESULT). 회복량은 서버가 정한 값 그대로 보여 준다.
 * (villageConnection 이 부른다 — 연결 모듈을 거꾸로 불러오지 않게 보내기(tryEat)와 나눠 두었다)
 */
import type { UseItemResultEvent } from '@little-forest/shared';
import { useSocialStore } from '../../social/socialStore';
import { showEatSparkle } from './combatFx';
import { useCombatStore } from './combatStore';

export function receiveEatResult(event: UseItemResultEvent, now = performance.now()): void {
  if (event.ok) {
    // 업데이트 20-B: 숫돌 남은 시간 (서버가 정한 값만 보여 준다)
    if (event.buffMs !== undefined) useCombatStore.getState().setBuff(event.buffMs > 0 ? now + event.buffMs : null);
    else showEatSparkle(event.gainedHp, event.gainedMp, now);
    useSocialStore.getState().toast(event.message);
  } else {
    useSocialStore.getState().toast(event.message, 'warn');
  }
}
