import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { VILLAGERS, lerpAngle } from '@little-forest/shared';
import { Avatar } from '../../avatar/Avatar';
import type { AvatarMotion, ModelAppearance } from '../../avatar/types';
import { duriPose, useHideSeekStore } from '../../../hideseek/hideSeekStore';

/**
 * 두리가 술래일 때 숲에서 걸어 다니는 모습 (업데이트 20-C). 두리는 술래라 공개 정보 — 서버가 보낸 자리를 부드럽게 따라가며 그리기만 한다.
 * 서버가 찾는 자리를 하나씩 돌아보는 것이라 두리가 어디를 보고 있는지는 숨은 사람 정보와 무관하다.
 */
const DURI = VILLAGERS.find((v) => v.id === 'duri')!;
const FOLLOW_RATE = 10;

export function ForestDuri() {
  const showing = useHideSeekStore((s) => !!s.state && s.state.duriSeeker && (s.state.phase === 'counting' || s.state.phase === 'seeking'));
  if (!showing) return null;
  return <DuriBody />;
}

function DuriBody() {
  const group = useRef<THREE.Group>(null);
  const motion = useRef<AvatarMotion>({ speed: 0 });
  const view = useRef<{ x: number; z: number; rotY: number } | null>(null);
  const appearance = useMemo<ModelAppearance>(
    () => ({ species: DURI.species, colorId: DURI.color.id, name: `${DURI.emoji} ${DURI.name}`, color: DURI.color }),
    [],
  );
  useFrame((_, rawDt) => {
    const g = group.current;
    if (!g || !duriPose.active) return;
    const dt = Math.min(rawDt, 0.1);
    let v = view.current;
    if (!v) {
      v = view.current = { x: duriPose.x, z: duriPose.z, rotY: duriPose.rotY };
      g.visible = true;
    }
    const k = 1 - Math.exp(-FOLLOW_RATE * dt);
    const nx = v.x + (duriPose.x - v.x) * k;
    const nz = v.z + (duriPose.z - v.z) * k;
    const speed = dt > 0 ? Math.hypot(nx - v.x, nz - v.z) / dt : 0;
    motion.current.speed += (speed - motion.current.speed) * (1 - Math.exp(-10 * dt));
    v.x = nx;
    v.z = nz;
    v.rotY = lerpAngle(v.rotY, duriPose.rotY, 1 - Math.exp(-8 * dt));
    g.position.set(v.x, 0, v.z);
    g.rotation.y = v.rotY;
  });
  return (
    <group ref={group} visible={false} scale={DURI.scale ?? 1}>
      <Avatar appearance={appearance} motionRef={motion} />
    </group>
  );
}
