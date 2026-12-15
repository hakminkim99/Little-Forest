import { useMemo } from 'react';
import { BOARD_COLOR_INFO, NOTICE_BOARD } from '@little-forest/shared';
import { useFriendsStore } from '../../../friends/friendsStore';
import { LowPolyMaterial } from '../../theme/materials';

/** 판 위에 붙일 쪽지 자리 (판 가운데 기준, 왼쪽 위부터) */
const SLOTS: readonly [number, number, number][] = [
  [-0.45, 1.5, 0.08],
  [-0.05, 1.52, -0.1],
  [0.38, 1.48, 0.12],
  [-0.38, 1.12, -0.06],
  [0.02, 1.1, 0.1],
  [0.42, 1.14, -0.12],
];

/**
 * 업데이트 18: 마을 게시판 위의 쪽지 — 실제로 붙은 쪽지(최신 6장)의 색으로. 쪽지가 붙거나 떨어지면 바로 바뀐다.
 * (게시판 몸체는 Decor 의 NoticeBoard — 합쳐 그리는 쪽)
 */
export function NoticeBoardNotes() {
  const colors = useFriendsStore((s) => s.posts.slice(0, SLOTS.length).map((p) => p.color).join(','));
  const list = useMemo(() => (colors ? colors.split(',') : []), [colors]);
  return (
    <group position={[NOTICE_BOARD.x, 0, NOTICE_BOARD.z]} rotation-y={NOTICE_BOARD.rotY}>
      {list.map((c, i) => {
        const [x, y, tilt] = SLOTS[i];
        const paper = BOARD_COLOR_INFO[c as keyof typeof BOARD_COLOR_INFO]?.paper ?? '#fff3b8';
        return (
          <group key={i} position={[x, y, 0.075]} rotation-z={tilt}>
            <mesh>
              <boxGeometry args={[0.3, 0.26, 0.01]} />
              <LowPolyMaterial color={paper} />
            </mesh>
            <mesh position={[0, 0.1, 0.012]}>
              <sphereGeometry args={[0.025, 6, 4]} />
              <LowPolyMaterial color="#e06a5a" />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}
