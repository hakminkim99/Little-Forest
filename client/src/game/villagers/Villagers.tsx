import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { VILLAGERS, lerpAngle, type VillagerDef } from '@little-forest/shared';
import { Avatar } from '../avatar/Avatar';
import type { AvatarMotion, ModelAppearance } from '../avatar/types';
import { useActivityStore, villagerShown, villagerTargets } from '../../activity/activityStore';
import { AVATAR_TAG_HEIGHT } from '../avatar/avatarRegistry';
import { DailyMark } from './DailyMark';

/**
 * 동물 주민들 (토끼 모모, 곰 곰돌, 여우 여울, 고양이 나루, 다람쥐 보리, 너구리 포근이).
 * 어디로 걸어갈지·무슨 행동을 할지는 서버가 정해서 모두에게 똑같이 보낸다 (state.villagers).
 * 여기서는 받은 위치를 부드럽게 따라가며 그리기만 한다.
 */
export function Villagers({ space }: { space: string }) {
  return (
    <>
      {VILLAGERS.map((v) => (
        // 업데이트 25-C: 주민은 자기 공간에 있을 때만 보인다 (마을 주민은 마을, 포근이는 상점 안). 숨기기만 해서 나왔을 때 그 자리 그대로
        <group key={v.id} visible={villagerVisibleIn(v, space)}>
          <Villager def={v} />
        </group>
      ))}
    </>
  );
}

/** 업데이트 25-C: 지금 공간(마을 '')에서 이 주민이 보이는지 */
export function villagerVisibleIn(def: Pick<VillagerDef, 'space'>, space: string): boolean {
  return (def.space ?? '') === space;
}

const FOLLOW_RATE = 8;
const TURN_RATE = 7;

function Villager({ def }: { def: VillagerDef }) {
  const group = useRef<THREE.Group>(null);
  const motion = useRef<AvatarMotion>({ speed: 0 });
  const view = useRef<{ x: number; z: number; rotY: number } | null>(null);
  const action = useActivityStore((s) => s.villagers.find((v) => v.id === def.id)?.action ?? '');
  const talking = useActivityStore((s) => s.dialogue?.villagerId === def.id);
  const appearance = useMemo<ModelAppearance>(
    () => ({ species: def.species, colorId: def.color.id, name: `${def.emoji} ${def.name}`, color: def.color }),
    [def],
  );

  useFrame((_, rawDt) => {
    const g = group.current;
    const target = villagerTargets.get(def.id);
    if (!g || !target) return;
    const dt = Math.min(rawDt, 0.1);
    let v = view.current;
    if (!v) {
      v = view.current = { x: target.x, z: target.z, rotY: target.rotY };
      g.visible = true;
    }
    const k = 1 - Math.exp(-FOLLOW_RATE * dt);
    const nx = v.x + (target.x - v.x) * k;
    const nz = v.z + (target.z - v.z) * k;
    const speed = dt > 0 ? Math.hypot(nx - v.x, nz - v.z) / dt : 0;
    motion.current.speed += (speed - motion.current.speed) * (1 - Math.exp(-10 * dt));
    if (speed < 0.03 && !target.moving) motion.current.speed *= 0.8;
    v.x = nx;
    v.z = nz;
    v.rotY = lerpAngle(v.rotY, target.rotY, 1 - Math.exp(-TURN_RATE * dt));
    g.position.set(v.x, 0, v.z);
    g.rotation.y = v.rotY;
    villagerShown.set(def.id, { x: v.x, z: v.z });
  });

  return (
    <group ref={group} visible={false} scale={def.scale ?? 1}>
      <Avatar appearance={appearance} motionRef={motion} action={action} emote={talking ? 'heart' : ''} />
      {/* 업데이트 8-2: 오늘의 부탁 📋 / ❗ (말하는 중에는 하트와 겹치지 않게 숨김) */}
      {!talking && <DailyMark villagerId={def.id} height={AVATAR_TAG_HEIGHT[def.species]} />}
    </group>
  );
}
