import { useRef, type MutableRefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import type { MonsterKind } from '@little-forest/shared';
import { palette } from '../theme/palette';
import { LowPolyMaterial } from '../theme/materials';

/**
 * 몬스터 모델 (업데이트 8-3A). 외부 파일 없이 기본 도형 + palette 색. 무섭지 않고 귀엽게 (2등신, 큰 눈, 볼터치).
 * 움직임은 Monsters.tsx 가 채우는 anim 값을 매 프레임 읽어서:
 *  - 걷기: 말랑이는 통통 튀고, 가시콩·버섯도깨비는 종종걸음, 돌돌이는 데굴데굴 흔들
 *  - 쫓아올 때(angry): 눈썹이 생기고, 버섯도깨비는 갓이 부푼다
 *  - 공격 몸짓(attackAt 부터 0.4초): 앞으로 콩! 박치기
 */
export interface MonsterAnim {
  /** 걷는 빠르기 (유닛/초, 화면 기준) */
  speed: number;
  /** 쫓거나 공격 중 */
  angry: boolean;
  /** 마지막 공격 몸짓 시작 시각 (clock 초, 없으면 -1) */
  attackAt: number;
}

const ATTACK_TIME = 0.4;

/** 공격 몸짓 진행 0~1 (없으면 0) */
function attackPhase(anim: MonsterAnim, t: number): number {
  if (anim.attackAt < 0) return 0;
  const k = (t - anim.attackAt) / ATTACK_TIME;
  return k >= 0 && k <= 1 ? Math.sin(k * Math.PI) : 0;
}

export function MonsterModel({ kind, anim, seed }: { kind: MonsterKind; anim: MutableRefObject<MonsterAnim>; seed: number }) {
  const body = useRef<THREE.Group>(null);
  const brows = useRef<THREE.Group>(null);
  const cap = useRef<THREE.Group>(null);
  const legL = useRef<THREE.Object3D>(null);
  const legR = useRef<THREE.Object3D>(null);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime + seed * 0.37;
    const a = anim.current;
    const walk = Math.min(1, a.speed / 1.2);
    const hit = attackPhase(a, clock.elapsedTime);
    const b = body.current;
    if (b) {
      if (kind === 'jelly') {
        // 통통: 걸을 때 높이 튀고, 서 있어도 말랑말랑 숨쉬기
        const hop = Math.abs(Math.sin(t * 7)) * (0.08 + walk * 0.22);
        b.position.y = hop;
        const squash = 1 + Math.sin(t * 3) * 0.04 - (hop < 0.03 ? 0.08 * walk : 0);
        b.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
      } else if (kind === 'pebblem') {
        // 데굴데굴: 좌우로 천천히 흔들
        b.rotation.z = Math.sin(t * 4) * 0.12 * walk;
        b.position.y = Math.abs(Math.sin(t * 4)) * 0.04 * walk;
      } else {
        // 종종걸음: 몸이 살짝 위아래
        b.position.y = Math.abs(Math.sin(t * 10)) * 0.06 * walk + Math.sin(t * 2) * 0.01;
        b.rotation.z = Math.sin(t * 10) * 0.06 * walk;
      }
      // 공격: 앞으로 콩! (몸을 앞으로 내밀고 살짝 숙인다)
      b.position.z = hit * 0.35;
      b.rotation.x = hit * 0.35;
    }
    if (legL.current && legR.current) {
      const swing = Math.sin(t * 10) * 0.5 * walk;
      legL.current.rotation.x = swing;
      legR.current.rotation.x = -swing;
    }
    if (brows.current) brows.current.visible = a.angry;
    if (cap.current) {
      // 버섯도깨비: 화나면 갓이 부푼다
      const target = a.angry ? 1.22 : 1;
      const s = cap.current.scale.x + (target - cap.current.scale.x) * 0.15;
      cap.current.scale.set(s, s, s);
    }
  });

  return (
    <group>
      {/* 바닥 동그란 그림자 (실시간 그림자 대신) */}
      <mesh position-y={0.01} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[kind === 'pebblem' ? 0.55 : 0.42, 12]} />
        <meshBasicMaterial color="#000000" transparent opacity={0.18} depthWrite={false} />
      </mesh>
      <group ref={body}>
        {kind === 'jelly' && <Jelly browsRef={brows} />}
        {kind === 'thornbean' && <Thornbean browsRef={brows} legL={legL} legR={legR} />}
        {kind === 'shroomkin' && <Shroomkin browsRef={brows} capRef={cap} legL={legL} legR={legR} />}
        {kind === 'pebblem' && <Pebblem browsRef={brows} />}
      </group>
    </group>
  );
}

type GroupRef = MutableRefObject<THREE.Group | null>;
type ObjRef = MutableRefObject<THREE.Object3D | null>;

/** 큰 눈 두 개 + 반짝 + 볼터치 + (화났을 때) 눈썹. y = 눈 높이, z = 얼굴 앞면 */
function Face({ y, z, gap = 0.13, size = 0.06, browsRef }: { y: number; z: number; gap?: number; size?: number; browsRef: GroupRef }) {
  return (
    <group position={[0, y, z]}>
      {[-1, 1].map((s) => (
        <group key={s} position-x={s * gap}>
          <mesh>
            <sphereGeometry args={[size, 8, 6]} />
            <meshStandardMaterial color={palette.monster.eye} roughness={0.4} />
          </mesh>
          <mesh position={[size * 0.35, size * 0.35, size * 0.7]}>
            <sphereGeometry args={[size * 0.32, 6, 4]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
          <mesh position={[s * gap * 0.55, -size * 1.6, -0.01]}>
            <sphereGeometry args={[size * 0.85, 8, 6]} />
            <meshBasicMaterial color={palette.monster.cheek} transparent opacity={0.75} />
          </mesh>
        </group>
      ))}
      {/* 화난 눈썹 (안쪽이 내려간 짧은 막대) — 무섭지 않게 작게 */}
      <group ref={browsRef} visible={false}>
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * gap, size * 1.9, 0.01]} rotation-z={s * 0.45}>
            <boxGeometry args={[size * 2.2, size * 0.5, size * 0.5]} />
            <meshStandardMaterial color={palette.monster.eye} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

/** 말랑이: 연두색 반투명 젤리 방울 */
function Jelly({ browsRef }: { browsRef: GroupRef }) {
  return (
    <group>
      <mesh position-y={0.32} scale={[1, 0.82, 1]}>
        <sphereGeometry args={[0.4, 12, 9]} />
        <meshStandardMaterial color={palette.monster.jelly} transparent opacity={0.78} roughness={0.25} flatShading />
      </mesh>
      {/* 속에 비치는 작은 핵 */}
      <mesh position-y={0.26}>
        <icosahedronGeometry args={[0.13, 0]} />
        <LowPolyMaterial color={palette.monster.jellyDark} />
      </mesh>
      {/* 머리 위 말랑한 꼭지 */}
      <mesh position-y={0.66}>
        <sphereGeometry args={[0.07, 8, 6]} />
        <meshStandardMaterial color={palette.monster.jelly} transparent opacity={0.85} />
      </mesh>
      <Face y={0.38} z={0.33} browsRef={browsRef} />
    </group>
  );
}

/** 가시콩: 초록 콩깍지 몸 + 작은 가시 + 종종걸음 다리 */
function Thornbean({ browsRef, legL, legR }: { browsRef: GroupRef; legL: ObjRef; legR: ObjRef }) {
  return (
    <group>
      {[-1, 1].map((s) => (
        <group key={s} ref={s < 0 ? legL : legR} position={[s * 0.12, 0.2, 0]}>
          <mesh position-y={-0.1}>
            <boxGeometry args={[0.08, 0.2, 0.08]} />
            <LowPolyMaterial color={palette.monster.thornbean} />
          </mesh>
        </group>
      ))}
      <mesh position-y={0.55} scale={[0.75, 1.15, 0.7]}>
        <sphereGeometry args={[0.36, 10, 8]} />
        <LowPolyMaterial color={palette.monster.thornbean} />
      </mesh>
      {/* 깍지 이음선 */}
      <mesh position={[0, 0.55, 0]} scale={[0.06, 1.18, 0.74]}>
        <sphereGeometry args={[0.36, 8, 6]} />
        <LowPolyMaterial color={palette.monster.thornbeanPod} />
      </mesh>
      {/* 작은 가시 (동글동글하게) */}
      {[
        [0.26, 0.75, 0.05, -0.9],
        [-0.26, 0.7, 0.0, 0.9],
        [0.24, 0.42, -0.05, -1.2],
        [-0.25, 0.45, 0.05, 1.2],
        [0, 0.98, 0, 0],
      ].map(([x, y, z, rz], i) => (
        <mesh key={i} position={[x, y, z]} rotation-z={rz}>
          <coneGeometry args={[0.05, 0.13, 5]} />
          <LowPolyMaterial color={palette.monster.thorn} />
        </mesh>
      ))}
      <Face y={0.66} z={0.24} gap={0.1} size={0.05} browsRef={browsRef} />
    </group>
  );
}

/** 버섯도깨비: 빨간 갓(하얀 점) + 크림색 몸 + 짧은 다리. 화나면 갓이 부푼다 */
function Shroomkin({ browsRef, capRef, legL, legR }: { browsRef: GroupRef; capRef: GroupRef; legL: ObjRef; legR: ObjRef }) {
  return (
    <group>
      {[-1, 1].map((s) => (
        <group key={s} ref={s < 0 ? legL : legR} position={[s * 0.14, 0.16, 0]}>
          <mesh position-y={-0.08}>
            <cylinderGeometry args={[0.06, 0.07, 0.16, 6]} />
            <LowPolyMaterial color={palette.monster.shroomStem} />
          </mesh>
        </group>
      ))}
      <mesh position-y={0.4}>
        <cylinderGeometry args={[0.22, 0.27, 0.46, 9]} />
        <LowPolyMaterial color={palette.monster.shroomStem} />
      </mesh>
      <Face y={0.44} z={0.24} gap={0.1} size={0.05} browsRef={browsRef} />
      <group ref={capRef} position-y={0.62}>
        <mesh scale={[1, 0.62, 1]}>
          <sphereGeometry args={[0.45, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <LowPolyMaterial color={palette.monster.shroomCap} />
        </mesh>
        <mesh position-y={0.01} rotation-x={Math.PI / 2}>
          <circleGeometry args={[0.45, 12]} />
          <LowPolyMaterial color={palette.monster.shroomStem} />
        </mesh>
        {[
          [0.18, 0.22, 0.16],
          [-0.2, 0.2, 0.12],
          [0.02, 0.27, -0.12],
          [0.25, 0.12, -0.22],
          [-0.26, 0.1, -0.2],
          [0, 0.15, 0.32],
        ].map(([x, y, z], i) => (
          <mesh key={i} position={[x, y, z]}>
            <sphereGeometry args={[0.06, 6, 4]} />
            <LowPolyMaterial color={palette.monster.shroomDot} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

/** 돌돌이: 동글동글 돌 몸통 + 이끼 머리 */
function Pebblem({ browsRef }: { browsRef: GroupRef }) {
  return (
    <group>
      <mesh position-y={0.48} scale={[1, 0.9, 0.95]}>
        <dodecahedronGeometry args={[0.52, 0]} />
        <LowPolyMaterial color={palette.monster.pebble} />
      </mesh>
      {/* 작은 돌 손 */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 0.52, 0.32, 0.08]}>
          <dodecahedronGeometry args={[0.14, 0]} />
          <LowPolyMaterial color={palette.monster.pebbleDark} />
        </mesh>
      ))}
      {/* 이끼 머리 */}
      <mesh position-y={0.9} scale={[1, 0.45, 1]}>
        <icosahedronGeometry args={[0.36, 0]} />
        <LowPolyMaterial color={palette.monster.moss} />
      </mesh>
      <mesh position={[0.12, 1.02, 0.05]}>
        <sphereGeometry args={[0.06, 6, 4]} />
        <LowPolyMaterial color={palette.flower[1]} />
      </mesh>
      <Face y={0.56} z={0.44} gap={0.15} size={0.065} browsRef={browsRef} />
    </group>
  );
}
