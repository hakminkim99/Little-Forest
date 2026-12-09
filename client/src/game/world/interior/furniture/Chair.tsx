import type { FurniturePiece } from '@little-forest/shared';
import { ArchTop, Legs, RoundBox } from './parts';
import type { InteriorTheme } from './themes';

const SEAT_H = 0.45;

/** 원목 의자: 방석 + 다리 + 등받이(복숭아색 집은 아치형). 앉는 쪽 = 로컬 +z, 등받이 = -z */
export function Chair({ piece, theme }: { piece: FurniturePiece; theme: InteriorTheme }) {
  const { width: w, depth: d, height: h } = piece;
  const backH = h - SEAT_H - (theme.rounded ? w * 0.32 : 0);
  return (
    <group>
      <Legs width={w} depth={d} height={SEAT_H - 0.03} inset={0.05} radius={0.025} color={theme.wood} />
      <RoundBox size={[w, 0.05, d]} position={[0, SEAT_H - 0.025, 0]} radius={0.02} color={theme.woodLight} />
      <RoundBox size={[w - 0.08, 0.05, d - 0.1]} position={[0, SEAT_H + 0.02, 0.02]} radius={0.025} color={theme.seat} shadow={false} />
      {/* 등받이: 양쪽 기둥 + 판 */}
      {[-1, 1].map((side) => (
        <RoundBox key={side} size={[0.05, backH, 0.05]} position={[side * (w / 2 - 0.04), SEAT_H + backH / 2, -d / 2 + 0.03]} radius={0.015} color={theme.wood} shadow={false} />
      ))}
      <RoundBox size={[w - 0.04, backH * 0.45, 0.05]} position={[0, SEAT_H + backH * 0.7, -d / 2 + 0.03]} radius={0.02} color={theme.woodLight} />
      {theme.rounded && <ArchTop radius={w * 0.32} thickness={0.05} position={[0, SEAT_H + backH, -d / 2 + 0.03]} color={theme.woodLight} />}
    </group>
  );
}
