import { groundHeightAt } from '@little-forest/shared';

/**
 * 장식물을 그릴 자리 [x, y, z].
 * 높이는 캐릭터 발과 같은 규칙(groundHeightAt)을 쓴다 → 평지는 0, 나무다리 위는 발판 윗면, 경사로는 그 높이.
 * (예전에는 항상 0 이라 다리 위에 놓은 장식물이 발판 속에 파묻혀 보였다)
 * 서버는 높이를 저장·전송하지 않는다 — (x, z) 만으로 모든 화면이 같은 값을 계산한다.
 */
export function decorationPosition(d: { x: number; z: number }): [number, number, number] {
  return [d.x, groundHeightAt(d.x, d.z), d.z];
}
