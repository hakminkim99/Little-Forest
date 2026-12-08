import type { Vec2 } from '../math';
import { MAX_PLAYERS } from '../constants';
import { PLAZA } from './layout';

/** 분수 주위에 둥글게 놓인 입장 지점 (최대 인원 수만큼) */
export const SPAWN_POINTS: readonly Vec2[] = Array.from({ length: MAX_PLAYERS }, (_, i) => {
  const a = Math.PI / 2 + (i / MAX_PLAYERS) * Math.PI * 2; // 첫 지점은 분수 남쪽
  const r = PLAZA.fountainRadius + 1.6;
  return { x: PLAZA.x + Math.cos(a) * r, z: PLAZA.z + Math.sin(a) * r };
});
