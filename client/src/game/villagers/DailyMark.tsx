import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { useProgressStore } from '../../progress/progressStore';
import { dailyMark } from '../../quest/dailyJournal';
import { useQuestStore } from '../../quest/questStore';
import { drawEmoji } from '../avatar/CombatOverlays';

const SIZE = 0.055;

/**
 * 업데이트 8-2: 오늘의 부탁이 있는 주민 머리 위 작은 말풍선 — 받을 수 있거나 진행 중이면 📋, 보고할 수 있으면 ❗.
 * 보상까지 받았거나 오늘 부탁이 없으면 그리지 않는다. 위아래 흔들림은 useFrame 에서 ref 로 (React 상태 아님).
 */
export function DailyMark({ villagerId, height }: { villagerId: string; height: number }) {
  const daily = useQuestStore((s) => s.daily);
  // 가방도 본다: 건네줄 물건을 다 모으면 ❗ 로 바뀐다
  const inventory = useProgressStore((s) => s.progress?.inventory);
  const shown = dailyMark(daily, villagerId, inventory);
  return shown ? <MarkSprite emoji={shown} height={height} /> : null;
}

function MarkSprite({ emoji, height }: { emoji: string; height: number }) {
  const texture = useMemo(() => drawEmoji(emoji), [emoji]);
  useEffect(() => () => texture.dispose(), [texture]);
  const sprite = useRef<THREE.Sprite>(null);
  useFrame(({ clock }) => {
    if (sprite.current) sprite.current.position.y = height + 0.42 + Math.sin(clock.elapsedTime * 2.5) * 0.04;
  });
  return (
    <sprite ref={sprite} position={[0, height + 0.42, 0]} scale={[SIZE, SIZE, 1]} renderOrder={21}>
      <spriteMaterial map={texture} sizeAttenuation={false} depthTest={false} depthWrite={false} transparent />
    </sprite>
  );
}
