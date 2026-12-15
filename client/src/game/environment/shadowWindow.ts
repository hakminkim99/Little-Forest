/**
 * 업데이트 12: 그림자 범위의 가운데 (월드 x, z).
 * 내 캐릭터 위치를 따라가되 섬 가운데에서 SHADOW_FOLLOW_MAX 보다 멀리 가지 않는다.
 * → 가운데에 있을 땐 예전처럼 안쪽 마을 전체에 그림자가 있고, 섬 가장자리에 가면 그쪽까지 그림자가 따라온다.
 * (광산·모험의 숲처럼 멀리 떨어진 공간에서도 섬 근처에 머문다)
 */
export const SHADOW_FOLLOW_MAX = 12;

export function shadowWindowCenter(x: number, z: number): { x: number; z: number } {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { x: 0, z: 0 };
  const d = Math.hypot(x, z);
  if (d <= SHADOW_FOLLOW_MAX) return { x, z };
  return { x: (x / d) * SHADOW_FOLLOW_MAX, z: (z / d) * SHADOW_FOLLOW_MAX };
}
