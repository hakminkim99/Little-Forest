import { HIDE_ENTER_MESSAGE } from '@little-forest/shared';
import { getVillageConnection } from '../net/villageConnection';
import { useSocialStore } from '../social/socialStore';
import { runSpaceTransition } from '../game/space/spaceTransition';

/** 숨바꼭질 숲에 들어가기 (정자 문 앞·두리 대화에서 같이 쓴다). 서버가 정자·두리와의 거리를 확인한다 */
export function enterHideSeek(): boolean {
  const connection = getVillageConnection();
  if (!connection) {
    useSocialStore.getState().toast('마을 서버와 연결되어 있을 때만 들어갈 수 있어요.', 'warn');
    return false;
  }
  void runSpaceTransition(() => connection.hideEnter()).then((ok) => {
    if (ok) useSocialStore.getState().toast(HIDE_ENTER_MESSAGE);
  });
  return true;
}
