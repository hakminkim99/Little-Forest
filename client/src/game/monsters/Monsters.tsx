import { memo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { MONSTERS, MONSTER_SPAWNS, lerpAngle, type MonsterSpawn } from '@little-forest/shared';
import { palette } from '../theme/palette';
import { MonsterModel, type MonsterAnim } from './MonsterModel';
import { monsterShown, monsterTargets } from './monsterTargets';

/**
 * 모험의 숲 몬스터들 (업데이트 8-3A). 어디로 갈지·무엇을 할지는 서버가 정해서 모두에게 똑같이 보낸다 (state.monsters).
 * 여기서는 받은 위치를 부드럽게 따라가며 그리기만 한다 (주민과 같은 방식). 위치는 React 상태에 넣지 않는다.
 * 모험의 숲 안에 있을 때만 그려진다 (GameCanvas).
 */
export const Monsters = memo(function Monsters() {
  return (
    <>
      {MONSTER_SPAWNS.map((s, i) => (
        <Monster key={s.id} spawn={s} seed={i} />
      ))}
    </>
  );
});

const FOLLOW_RATE = 8;
const TURN_RATE = 9;
/** 머리 위 체력바 높이 (종류별 키) */
const BAR_Y = { jelly: 0.95, thornbean: 1.3, shroomkin: 1.25, pebblem: 1.4 } as const;
const BAR_W = 0.7;

function Monster({ spawn, seed }: { spawn: MonsterSpawn; seed: number }) {
  const group = useRef<THREE.Group>(null);
  const bar = useRef<THREE.Group>(null);
  const fill = useRef<THREE.Mesh>(null);
  const view = useRef<{ x: number; z: number; rotY: number; seq: number } | null>(null);
  const anim = useRef<MonsterAnim>({ speed: 0, angry: false, attackAt: -1 });

  useFrame(({ clock, camera }, rawDt) => {
    const g = group.current;
    const target = monsterTargets.get(spawn.id);
    if (!g) return;
    if (!target || target.state === 'dead') {
      g.visible = false;
      monsterShown.delete(spawn.id);
      view.current = null;
      return;
    }
    const dt = Math.min(rawDt, 0.1);
    let v = view.current;
    if (!v) {
      v = view.current = { x: target.x, z: target.z, rotY: target.rotY, seq: target.seq };
      g.visible = true;
    }
    const k = 1 - Math.exp(-FOLLOW_RATE * dt);
    const nx = v.x + (target.x - v.x) * k;
    const nz = v.z + (target.z - v.z) * k;
    const speed = dt > 0 ? Math.hypot(nx - v.x, nz - v.z) / dt : 0;
    const a = anim.current;
    a.speed += (speed - a.speed) * (1 - Math.exp(-10 * dt));
    a.angry = target.state === 'chase' || target.state === 'attack';
    // 공격 몸짓: 서버의 seq 가 바뀔 때마다 한 번
    if (target.seq !== v.seq) {
      v.seq = target.seq;
      a.attackAt = clock.elapsedTime;
    }
    v.x = nx;
    v.z = nz;
    v.rotY = lerpAngle(v.rotY, target.rotY, 1 - Math.exp(-TURN_RATE * dt));
    g.position.set(v.x, 0, v.z);
    g.rotation.y = v.rotY;
    monsterShown.set(spawn.id, { x: v.x, z: v.z });

    // 체력바: 쫓아오거나 맞은 적이 있을 때만, 늘 화면을 향하게
    const b = bar.current;
    if (b) {
      const show = a.angry || target.hp < target.maxHp;
      b.visible = show;
      if (show) {
        // 몸의 회전(rotY)을 되돌린 뒤 카메라 방향 → 늘 화면을 향한다
        b.quaternion.setFromAxisAngle(UP, -v.rotY).multiply(camera.quaternion);
        const ratio = target.maxHp > 0 ? Math.max(0, Math.min(1, target.hp / target.maxHp)) : 0;
        if (fill.current) {
          fill.current.scale.x = Math.max(0.001, ratio);
          fill.current.position.x = (-BAR_W / 2) * (1 - ratio);
        }
      }
    }
  });

  const def = MONSTERS[spawn.kind];
  return (
    <group ref={group} visible={false} name={`${def.name}`}>
      <MonsterModel kind={spawn.kind} anim={anim} seed={seed} />
      <group position-y={BAR_Y[spawn.kind]}>
        <group ref={bar} visible={false}>
          <mesh renderOrder={10}>
            <planeGeometry args={[BAR_W + 0.06, 0.13]} />
            <meshBasicMaterial color={palette.monster.hpBack} transparent opacity={0.8} depthTest={false} />
          </mesh>
          <mesh ref={fill} position-z={0.001} renderOrder={11}>
            <planeGeometry args={[BAR_W, 0.08]} />
            <meshBasicMaterial color={palette.monster.hpFill} depthTest={false} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

const UP = new THREE.Vector3(0, 1, 0);
