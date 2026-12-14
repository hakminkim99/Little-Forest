import type { ReactNode } from 'react';
import type * as THREE from 'three';
import type { PetKind } from '@little-forest/shared';

/**
 * 업데이트 6-1B: 반려동물 모델 (기본 도형 몇 개). 이 파일의 단위로 만들고 Pets.tsx 가 PET_SCALE 로 줄인다.
 * 로컬 좌표: 발바닥 = 원점, 정면 = +z. 그림자는 진짜 그림자 대신 발밑 동그라미 하나 (가볍게).
 * 움직이는 부분(몸·머리·꼬리·다리)은 ref 로 넘겨 Pets.tsx 의 useFrame 이 직접 돌린다 (React 상태 아님).
 */
export interface PetRig {
  body: THREE.Group | null;
  head: THREE.Group | null;
  tail: THREE.Group | null;
  legs: (THREE.Group | null)[];
}

export function createPetRig(): PetRig {
  return { body: null, head: null, tail: null, legs: [] };
}

/** 새처럼 두 발로 뒤뚱뒤뚱 걷는지 (앉으면 납작해진다) */
export const BIRD_PETS: readonly PetKind[] = ['chick', 'duckling'];

function M({ color, roughness = 0.65 }: { color: string; roughness?: number }) {
  return <meshStandardMaterial color={color} roughness={roughness} metalness={0} />;
}

const EYE = '#2b2326';

function Eyes({ y, z, gap, r = 0.07 }: { y: number; z: number; gap: number; r?: number }) {
  return (
    <>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * gap, y, z]}>
          <sphereGeometry args={[r, 10, 8]} />
          <M color={EYE} roughness={0.2} />
        </mesh>
      ))}
    </>
  );
}

/** 네 발 동물 다리 4개 (엉덩이를 축으로 흔든다) */
function Legs4({ rig, color, x, z, len, r }: { rig: PetRig; color: string; x: number; z: number; len: number; r: number }) {
  // 앞왼·앞오·뒤오·뒤왼 → 짝수/홀수 번호가 대각선 짝 (같이 움직인다)
  const spots: [number, number][] = [
    [-x, z],
    [x, z],
    [x, -z],
    [-x, -z],
  ];
  return (
    <>
      {spots.map(([lx, lz], i) => (
        <group key={i} position={[lx, len, lz]} ref={(g) => void (rig.legs[i] = g)}>
          <mesh position={[0, -len / 2, 0]}>
            <capsuleGeometry args={[r, len - r * 2, 3, 8]} />
            <M color={color} />
          </mesh>
        </group>
      ))}
    </>
  );
}

/** 새 발 2개 */
function Feet2({ rig, color, x, len }: { rig: PetRig; color: string; x: number; len: number }) {
  return (
    <>
      {[-1, 1].map((s, i) => (
        <group key={s} position={[s * x, len, 0.02]} ref={(g) => void (rig.legs[i] = g)}>
          <mesh position={[0, -len / 2, 0]}>
            <cylinderGeometry args={[0.04, 0.04, len, 6]} />
            <M color={color} />
          </mesh>
          <mesh position={[0, -len + 0.02, 0.08]} scale={[1.3, 0.35, 1.6]}>
            <sphereGeometry args={[0.09, 8, 6]} />
            <M color={color} />
          </mesh>
        </group>
      ))}
    </>
  );
}

function Puppy({ rig }: { rig: PetRig }) {
  const fur = '#c48a5a';
  const dark = '#7a5235';
  const light = '#f1dcc0';
  return (
    <>
      <Legs4 rig={rig} color={fur} x={0.2} z={0.25} len={0.35} r={0.09} />
      <group ref={(g) => void (rig.body = g)} position={[0, 0.55, 0]}>
        <mesh scale={[0.75, 0.7, 1.05]}>
          <sphereGeometry args={[0.4, 16, 12]} />
          <M color={fur} />
        </mesh>
        <group ref={(g) => void (rig.tail = g)} position={[0, 0.15, -0.38]} rotation={[-0.7, 0, 0]}>
          <mesh position={[0, 0.16, 0]}>
            <capsuleGeometry args={[0.06, 0.22, 3, 8]} />
            <M color={fur} />
          </mesh>
        </group>
        <group ref={(g) => void (rig.head = g)} position={[0, 0.32, 0.33]}>
          <mesh>
            <sphereGeometry args={[0.34, 16, 12]} />
            <M color={fur} />
          </mesh>
          <mesh position={[0, -0.08, 0.27]} scale={[1, 0.75, 0.9]}>
            <sphereGeometry args={[0.15, 12, 10]} />
            <M color={light} />
          </mesh>
          <mesh position={[0, -0.02, 0.4]}>
            <sphereGeometry args={[0.055, 8, 6]} />
            <M color={EYE} roughness={0.2} />
          </mesh>
          <Eyes y={0.07} z={0.28} gap={0.13} />
          {[-1, 1].map((s) => (
            <mesh key={s} position={[s * 0.3, 0.02, 0]} rotation={[0, 0, s * 0.35]} scale={[0.45, 1, 0.8]}>
              <sphereGeometry args={[0.2, 10, 8]} />
              <M color={dark} />
            </mesh>
          ))}
        </group>
      </group>
    </>
  );
}

function Kitten({ rig }: { rig: PetRig }) {
  // 플레이어 고양이와 확실히 다르게: 회색 줄무늬 + 훨씬 작다
  const fur = '#9ba1aa';
  const stripe = '#5f6570';
  const light = '#f3f1ee';
  return (
    <>
      <Legs4 rig={rig} color={fur} x={0.17} z={0.22} len={0.32} r={0.075} />
      <group ref={(g) => void (rig.body = g)} position={[0, 0.5, 0]}>
        <mesh scale={[0.62, 0.6, 1.05]}>
          <sphereGeometry args={[0.38, 16, 12]} />
          <M color={fur} />
        </mesh>
        {[-0.15, 0, 0.15].map((z) => (
          <mesh key={z} position={[0, 0.2, z]} scale={[1, 0.3, 0.35]}>
            <sphereGeometry args={[0.2, 10, 6]} />
            <M color={stripe} />
          </mesh>
        ))}
        <group ref={(g) => void (rig.tail = g)} position={[0, 0.08, -0.36]} rotation={[-1.1, 0, 0]}>
          <mesh position={[0, 0.25, 0]}>
            <capsuleGeometry args={[0.045, 0.42, 3, 8]} />
            <M color={stripe} />
          </mesh>
        </group>
        <group ref={(g) => void (rig.head = g)} position={[0, 0.3, 0.3]}>
          <mesh scale={[1.05, 0.95, 1]}>
            <sphereGeometry args={[0.31, 16, 12]} />
            <M color={fur} />
          </mesh>
          <mesh position={[0, -0.09, 0.22]} scale={[1.2, 0.7, 0.8]}>
            <sphereGeometry args={[0.11, 10, 8]} />
            <M color={light} />
          </mesh>
          <mesh position={[0, -0.04, 0.31]}>
            <sphereGeometry args={[0.035, 8, 6]} />
            <M color="#e98a9a" />
          </mesh>
          <Eyes y={0.05} z={0.25} gap={0.12} r={0.065} />
          {[-1, 1].map((s) => (
            <mesh key={s} position={[s * 0.17, 0.28, 0]} rotation={[0, 0, -s * 0.3]}>
              <coneGeometry args={[0.1, 0.2, 4]} />
              <M color={stripe} />
            </mesh>
          ))}
        </group>
      </group>
    </>
  );
}

function Hamster({ rig }: { rig: PetRig }) {
  const fur = '#e6a25e';
  const belly = '#fff4e4';
  return (
    <>
      <Legs4 rig={rig} color={'#f2c9a2'} x={0.18} z={0.17} len={0.12} r={0.06} />
      <group ref={(g) => void (rig.body = g)} position={[0, 0.38, 0]}>
        <mesh scale={[1, 0.85, 1.1]}>
          <sphereGeometry args={[0.38, 16, 12]} />
          <M color={fur} />
        </mesh>
        <mesh position={[0, -0.06, 0.16]} scale={[0.85, 0.75, 0.75]}>
          <sphereGeometry args={[0.33, 14, 10]} />
          <M color={belly} />
        </mesh>
        <group ref={(g) => void (rig.tail = g)} position={[0, -0.05, -0.4]}>
          <mesh>
            <sphereGeometry args={[0.06, 8, 6]} />
            <M color={fur} />
          </mesh>
        </group>
        <group ref={(g) => void (rig.head = g)} position={[0, 0.2, 0.25]}>
          {/* 볼이 빵빵 */}
          {[-1, 1].map((s) => (
            <mesh key={s} position={[s * 0.17, -0.05, 0.1]}>
              <sphereGeometry args={[0.13, 12, 10]} />
              <M color={belly} />
            </mesh>
          ))}
          <mesh position={[0, 0, 0.05]}>
            <sphereGeometry args={[0.22, 14, 10]} />
            <M color={fur} />
          </mesh>
          <mesh position={[0, -0.02, 0.26]}>
            <sphereGeometry args={[0.035, 8, 6]} />
            <M color="#e98a9a" />
          </mesh>
          <Eyes y={0.06} z={0.22} gap={0.1} r={0.055} />
          {[-1, 1].map((s) => (
            <mesh key={s} position={[s * 0.15, 0.2, -0.02]} scale={[1, 1, 0.5]}>
              <sphereGeometry args={[0.07, 10, 8]} />
              <M color={'#c98448'} />
            </mesh>
          ))}
        </group>
      </group>
    </>
  );
}

function Chick({ rig }: { rig: PetRig }) {
  const yellow = '#ffd84a';
  const orange = '#f59a2c';
  return (
    <>
      <Feet2 rig={rig} color={orange} x={0.1} len={0.18} />
      <group ref={(g) => void (rig.body = g)} position={[0, 0.48, 0]}>
        <mesh scale={[1, 1.05, 1]}>
          <sphereGeometry args={[0.33, 16, 12]} />
          <M color={yellow} />
        </mesh>
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * 0.31, -0.02, -0.02]} rotation={[0, 0, s * 0.5]} scale={[0.35, 0.8, 0.7]}>
            <sphereGeometry args={[0.17, 10, 8]} />
            <M color={'#ffcb2e'} />
          </mesh>
        ))}
        <group ref={(g) => void (rig.tail = g)} position={[0, 0.02, -0.32]} rotation={[-0.6, 0, 0]}>
          <mesh position={[0, 0.06, 0]}>
            <coneGeometry args={[0.08, 0.14, 6]} />
            <M color={yellow} />
          </mesh>
        </group>
        <group ref={(g) => void (rig.head = g)} position={[0, 0.25, 0.08]}>
          <mesh>
            <sphereGeometry args={[0.22, 14, 10]} />
            <M color={yellow} />
          </mesh>
          <mesh position={[0, -0.02, 0.23]} rotation={[Math.PI / 2, 0, 0]}>
            <coneGeometry args={[0.06, 0.13, 6]} />
            <M color={orange} />
          </mesh>
          <Eyes y={0.05} z={0.18} gap={0.1} r={0.045} />
          <mesh position={[0, 0.23, 0]} rotation={[0, 0, 0.3]}>
            <coneGeometry args={[0.04, 0.12, 5]} />
            <M color={yellow} />
          </mesh>
        </group>
      </group>
    </>
  );
}

function Duckling({ rig }: { rig: PetRig }) {
  const yellow = '#ffe56a';
  const orange = '#f08a24';
  return (
    <>
      <Feet2 rig={rig} color={orange} x={0.12} len={0.16} />
      <group ref={(g) => void (rig.body = g)} position={[0, 0.42, 0]}>
        <mesh scale={[0.9, 0.8, 1.25]}>
          <sphereGeometry args={[0.32, 16, 12]} />
          <M color={yellow} />
        </mesh>
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * 0.27, 0.02, -0.05]} rotation={[0.3, 0, s * 0.3]} scale={[0.3, 0.6, 1]}>
            <sphereGeometry args={[0.17, 10, 8]} />
            <M color={'#ffd84a'} />
          </mesh>
        ))}
        <group ref={(g) => void (rig.tail = g)} position={[0, 0.1, -0.38]} rotation={[-1, 0, 0]}>
          <mesh position={[0, 0.06, 0]} scale={[1.2, 1, 0.6]}>
            <coneGeometry args={[0.08, 0.16, 6]} />
            <M color={yellow} />
          </mesh>
        </group>
        <group ref={(g) => void (rig.head = g)} position={[0, 0.32, 0.22]}>
          <mesh>
            <sphereGeometry args={[0.21, 14, 10]} />
            <M color={yellow} />
          </mesh>
          {/* 납작한 부리 */}
          <mesh position={[0, -0.04, 0.22]} scale={[1.4, 0.35, 1]}>
            <sphereGeometry args={[0.09, 10, 8]} />
            <M color={orange} />
          </mesh>
          <Eyes y={0.06} z={0.16} gap={0.1} r={0.045} />
        </group>
      </group>
    </>
  );
}

const PARTS: Record<PetKind, (p: { rig: PetRig }) => ReactNode> = {
  puppy: Puppy,
  kitten: Kitten,
  chick: Chick,
  hamster: Hamster,
  duckling: Duckling,
};

export function PetModel({ kind, rig }: { kind: PetKind; rig: PetRig }) {
  const Parts = PARTS[kind];
  return (
    <>
      <Parts rig={rig} />
      {/* 발밑 그림자 (진짜 그림자 대신) */}
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-1}>
        <circleGeometry args={[0.42, 20]} />
        <meshBasicMaterial color="#000000" transparent opacity={0.18} depthWrite={false} />
      </mesh>
    </>
  );
}
