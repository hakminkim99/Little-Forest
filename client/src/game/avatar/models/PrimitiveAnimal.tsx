import { useMemo, useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import { getAvatarColor, type AvatarColor, type Species } from '@little-forest/shared';
import type { AnimalKind, AvatarModelProps } from '../types';
import { createEmptyRig, useAvatarAnimation, type AvatarRig } from '../useAvatarAnimation';
import { Armor, SwordInHand, SwordOnBack } from '../Equipment';
import { BodyOutfit, HeadOutfit } from '../outfits/OutfitParts';

/**
 * 기본 도형으로 만든 동물 캐릭터 (임시 모델).
 * 큰 머리 + 작은 몸의 2등신, 매끈한 비닐 인형 같은 질감, 반짝이는 검은 눈과 볼터치.
 * 공통 몸통은 여기서, 종마다 다른 부분(귀·주둥이·꼬리)은 아래 SPECIES_PARTS 에서 만든다.
 *
 * 로컬 좌표: 발바닥 = 원점, 정면 = +z
 */

const HEAD_Y = 1.1;
const HEAD_R = 0.46;
const EYE_COLOR = '#2b2326';
const BLUSH = '#ff9fae';
const MOUTH = '#5a3b33';

function Soft({ color, roughness = 0.6, ...rest }: { color: string; roughness?: number; transparent?: boolean; opacity?: number }) {
  return <meshStandardMaterial color={color} roughness={roughness} metalness={0} {...rest} />;
}

interface PartsProps {
  color: AvatarColor;
  rig: AvatarRig;
}

export function PrimitiveAnimal({ appearance, motionRef }: AvatarModelProps) {
  // 주민 전용 종(여우·다람쥐·너구리·호랑이·코끼리·캥거루·원숭이)은 플레이어 색 목록이 없다 → 정해진 색을 쓴다
  const color = appearance.color ?? (isVillagerOnlyKind(appearance.species) ? FOX_COLOR : getAvatarColor(appearance.species, appearance.colorId));
  const rig = useRef<AvatarRig>(createEmptyRig()).current;
  useAvatarAnimation(rig, motionRef, appearance.species);
  const Parts = SPECIES_PARTS[appearance.species];
  // 업데이트 8-3C: 장비 (플레이어만). 칼은 모험의 숲에서 손에, 마을에서는 등에
  const gear = appearance.gear;

  return (
    <group ref={(g) => void (rig.root = g)}>
      {/* 다리 (엉덩이를 축으로 흔들림) */}
      {[-1, 1].map((side) => (
        <group key={side} ref={(g) => void (side < 0 ? (rig.legL = g) : (rig.legR = g))} position={[side * 0.15, 0.27, 0]}>
          <mesh position={[0, -0.13, 0.02]} castShadow>
            <capsuleGeometry args={[0.12, 0.1, 6, 12]} />
            <Soft color={color.main} />
          </mesh>
          <mesh position={[0, -0.24, 0.08]} scale={[1, 0.55, 1.2]} castShadow>
            <sphereGeometry args={[0.11, 14, 10]} />
            <Soft color={DARK_FEET.has(appearance.species) ? color.accent : color.main} />
          </mesh>
        </group>
      ))}

      {/* 몸통 */}
      <group ref={(g) => void (rig.body = g)} position-y={0.5}>
        <mesh scale={[1, 1.1, 0.92]} castShadow receiveShadow>
          <sphereGeometry args={[0.34, 28, 20]} />
          <Soft color={color.main} />
        </mesh>
        <mesh position={[0, -0.02, 0.2]} scale={[1, 1.2, 0.5]}>
          <sphereGeometry args={[0.24, 24, 16]} />
          <Soft color={color.belly} />
        </mesh>
        {/* 팔 (어깨를 축으로 흔들림) */}
        {[-1, 1].map((side) => (
          <group key={side} ref={(g) => void (side < 0 ? (rig.armL = g) : (rig.armR = g))} position={[side * 0.29, 0.15, 0]}>
            <mesh position={[0, -0.14, 0.02]} castShadow>
              <capsuleGeometry args={[0.085, 0.14, 6, 12]} />
              <Soft color={appearance.species === 'fox' ? color.accent : color.main} />
            </mesh>
            {/* 오른손에 드는 도구 (활동할 때만 보임: 낚싯대·물뿌리개) */}
            {side > 0 && <HeldTools rig={rig} />}
            {side > 0 && gear?.inHand && <SwordInHand tier={gear.weapon} plus={gear.plus ?? 0} />}
          </group>
        ))}
        <group ref={(g) => void (rig.tail = g)} position={[0, -0.1, -0.3]}>
          <Parts.Tail color={color} rig={rig} />
        </group>
        {/* 몸에 붙는 종별 부품 (호랑이 줄무늬·캥거루 주머니 등). 꼬리와 달리 흔들리지 않는다 */}
        {Parts.Body && <Parts.Body color={color} rig={rig} />}
        {/* 업데이트 22-A: 옷·목 소품 (갑옷보다 안쪽) */}
        <BodyOutfit outfit={appearance.outfit} species={appearance.species} />
        {gear && <Armor tier={gear.armor} />}
        {gear && !gear.inHand && <SwordOnBack tier={gear.weapon} plus={gear.plus ?? 0} />}
      </group>

      {/* 머리 */}
      <group ref={(g) => void (rig.head = g)} position-y={HEAD_Y}>
        <mesh scale={[1.08, 0.94, 1]} castShadow receiveShadow>
          <sphereGeometry args={[HEAD_R, 36, 28]} />
          <Soft color={color.main} />
        </mesh>
        <Face rig={rig} />
        <Parts.Head color={color} rig={rig} />
        {/* 업데이트 22-A: 모자·얼굴 소품 */}
        <HeadOutfit outfit={appearance.outfit} species={appearance.species} />
      </group>
    </group>
  );
}

/** 모든 동물 공통: 눈, 볼터치, 웃는 입 */
function Face({ rig }: { rig: AvatarRig }) {
  return (
    <group>
      <group ref={(g) => void (rig.eyes = g)} position-y={0.03}>
        {[-1, 1].map((side) => (
          <group key={side} position={[side * 0.16, 0, 0.415]}>
            <mesh scale={[1, 1.12, 0.7]}>
              <sphereGeometry args={[0.064, 20, 14]} />
              <Soft color={EYE_COLOR} roughness={0.12} />
            </mesh>
            <mesh position={[0.022, 0.026, 0.04]}>
              <sphereGeometry args={[0.018, 10, 8]} />
              <meshBasicMaterial color="#ffffff" />
            </mesh>
          </group>
        ))}
      </group>
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.27, -0.08, 0.36]} rotation-y={side * 0.55} scale={[1, 0.6, 0.3]}>
          <sphereGeometry args={[0.085, 16, 12]} />
          <Soft color={BLUSH} transparent opacity={0.75} />
        </mesh>
      ))}
      {/* 입: 작은 호 두 개를 이어 "ω" 모양 */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.032, -0.155, 0.455]} rotation-z={Math.PI}>
          <torusGeometry args={[0.032, 0.008, 6, 14, Math.PI]} />
          <Soft color={MOUTH} />
        </mesh>
      ))}
    </group>
  );
}

/** 오른손 도구. 팔(어깨 축)의 아래쪽(-y)이 손 방향이다 */
function HeldTools({ rig }: { rig: AvatarRig }) {
  return (
    <group position={[0, -0.27, 0.03]}>
      {/* 낚싯대: 팔 방향으로 길게 */}
      <group ref={(g) => void (rig.rod = g)} visible={false}>
        <mesh position={[0, -0.7, 0]}>
          <cylinderGeometry args={[0.012, 0.022, 1.4, 6]} />
          <Soft color="#9c6b45" roughness={0.5} />
        </mesh>
        <mesh position={[0, -0.12, 0]}>
          <cylinderGeometry args={[0.04, 0.04, 0.12, 10]} />
          <Soft color="#6f8f7a" />
        </mesh>
      </group>
      {/* 도끼 (나무 베기): 손잡이는 팔 방향, 날은 손잡이 끝에서 앞쪽으로 */}
      <group ref={(g) => void (rig.axe = g)} visible={false}>
        <mesh position={[0, -0.3, 0]}>
          <cylinderGeometry args={[0.018, 0.022, 0.7, 6]} />
          <Soft color="#9c6b45" roughness={0.6} />
        </mesh>
        <mesh position={[0, -0.6, 0.09]}>
          <boxGeometry args={[0.04, 0.16, 0.2]} />
          <Soft color="#c9cfd6" roughness={0.35} />
        </mesh>
      </group>
      {/* 곡괭이 (업데이트 3-B 광석 캐기): 손잡이는 팔 방향, 끝에 양쪽으로 뾰족한 쇠머리 */}
      <group ref={(g) => void (rig.pick = g)} visible={false}>
        <mesh position={[0, -0.32, 0]}>
          <cylinderGeometry args={[0.018, 0.022, 0.72, 6]} />
          <Soft color="#9c6b45" roughness={0.6} />
        </mesh>
        <mesh position={[0, -0.64, 0]} rotation-x={Math.PI / 2}>
          <cylinderGeometry args={[0.025, 0.025, 0.42, 6]} />
          <Soft color="#aeb5bf" roughness={0.35} />
        </mesh>
        {[-1, 1].map((side) => (
          <mesh key={side} position={[0, -0.64, side * 0.24]} rotation-x={side * (Math.PI / 2)}>
            <coneGeometry args={[0.028, 0.1, 6]} />
            <Soft color="#c9cfd6" roughness={0.35} />
          </mesh>
        ))}
      </group>
      {/* 물뿌리개 */}
      <group ref={(g) => void (rig.can = g)} visible={false} rotation-x={Math.PI / 2}>
        <mesh position={[0, 0, -0.08]} castShadow>
          <cylinderGeometry args={[0.1, 0.11, 0.18, 12]} />
          <Soft color="#7fc4e8" roughness={0.35} />
        </mesh>
        <mesh position={[0, 0.06, -0.2]} rotation-x={-0.9}>
          <cylinderGeometry args={[0.018, 0.026, 0.24, 8]} />
          <Soft color="#7fc4e8" roughness={0.35} />
        </mesh>
        <mesh position={[0, 0, 0.03]} rotation-y={Math.PI / 2}>
          <torusGeometry args={[0.07, 0.015, 6, 12, Math.PI]} />
          <Soft color="#5ea9d0" />
        </mesh>
      </group>
    </group>
  );
}

// ── 종별 부품 ─────────────────────────────────────────

interface SpeciesParts {
  Head: (props: PartsProps) => ReactNode;
  Tail: (props: PartsProps) => ReactNode;
  /** 몸통 묶음 안에 더 붙일 부품 (없으면 생략) */
  Body?: (props: PartsProps) => ReactNode;
  /** 이름표 높이 (귀 끝 위) */
  tagHeight: number;
}

function Muzzle({ color, size, noseColor, noseScale = 1 }: { color: string; size: number; noseColor: string; noseScale?: number }) {
  return (
    <group position={[0, -0.1, 0.39]}>
      <mesh scale={[1.3, 0.95, 0.65]}>
        <sphereGeometry args={[size, 20, 14]} />
        <Soft color={color} />
      </mesh>
      <mesh position={[0, 0.045, size * 0.62]} scale={[1.35 * noseScale, 0.95 * noseScale, 0.8]}>
        <sphereGeometry args={[0.035, 14, 10]} />
        <Soft color={noseColor} roughness={0.3} />
      </mesh>
    </group>
  );
}

const RabbitParts: SpeciesParts = {
  tagHeight: 2.35,
  Head: ({ color, rig }) => (
    <group>
      <Muzzle color={color.belly} size={0.1} noseColor={color.accent} noseScale={0.8} />
      {[-1, 1].map((side) => (
        <group key={side} ref={(g) => void (side < 0 ? (rig.earL = g) : (rig.earR = g))} position={[side * 0.15, 0.36, -0.03]} rotation-z={-side * 0.1}>
          <mesh position-y={0.3} scale={[1, 1, 0.62]} castShadow>
            <capsuleGeometry args={[0.1, 0.42, 8, 14]} />
            <Soft color={color.main} />
          </mesh>
          <mesh position={[0, 0.3, 0.05]} scale={[1, 1, 0.3]}>
            <capsuleGeometry args={[0.058, 0.34, 6, 12]} />
            <Soft color={color.accent} />
          </mesh>
        </group>
      ))}
    </group>
  ),
  Tail: ({ color }) => (
    <mesh position={[0, 0, -0.03]} castShadow>
      <sphereGeometry args={[0.11, 16, 12]} />
      <Soft color={color.belly} roughness={0.85} />
    </mesh>
  ),
};

const BearParts: SpeciesParts = {
  tagHeight: 2.0,
  Head: ({ color, rig }) => (
    <group>
      <Muzzle color={color.belly} size={0.14} noseColor={color.accent} noseScale={1.25} />
      {[-1, 1].map((side) => (
        <group key={side} ref={(g) => void (side < 0 ? (rig.earL = g) : (rig.earR = g))} position={[side * 0.33, 0.31, -0.02]}>
          <mesh scale={[1, 1, 0.7]} castShadow>
            <sphereGeometry args={[0.14, 20, 14]} />
            <Soft color={color.main} />
          </mesh>
          <mesh position-z={0.06} scale={[1, 1, 0.4]}>
            <sphereGeometry args={[0.08, 16, 12]} />
            <Soft color={color.belly} />
          </mesh>
        </group>
      ))}
    </group>
  ),
  Tail: ({ color }) => (
    <mesh castShadow>
      <sphereGeometry args={[0.07, 12, 10]} />
      <Soft color={color.main} />
    </mesh>
  ),
};

function CatTail({ color }: PartsProps) {
  const geometry = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.05, -0.16),
      new THREE.Vector3(0.02, 0.25, -0.28),
      new THREE.Vector3(0.08, 0.48, -0.24),
    ]);
    return new THREE.TubeGeometry(curve, 24, 0.05, 10, false);
  }, []);
  return (
    <group>
      <mesh geometry={geometry} castShadow>
        <Soft color={color.patch ?? color.main} />
      </mesh>
      <mesh position={[0.08, 0.48, -0.24]}>
        <sphereGeometry args={[0.055, 12, 10]} />
        <Soft color={color.patch ? color.main : color.belly} />
      </mesh>
    </group>
  );
}

const CatParts: SpeciesParts = {
  tagHeight: 2.1,
  Head: ({ color, rig }) => (
    <group>
      <Muzzle color={color.belly} size={0.095} noseColor={color.accent} noseScale={0.75} />
      {color.patch && (
        // 삼색 고양이 머리 무늬: 머리 표면에 살짝 튀어나온 구
        <mesh position={[0.21, 0.19, 0.19]} scale={[1, 1, 0.8]}>
          <sphereGeometry args={[0.23, 24, 16]} />
          <Soft color={color.patch} />
        </mesh>
      )}
      {[-1, 1].map((side) => (
        <group key={side} ref={(g) => void (side < 0 ? (rig.earL = g) : (rig.earR = g))} position={[side * 0.27, 0.33, -0.02]} rotation-z={-side * 0.38}>
          <mesh position-y={0.1} scale={[1, 1, 0.65]} castShadow>
            <coneGeometry args={[0.15, 0.28, 16]} />
            <Soft color={side > 0 && color.patch ? color.patch : color.main} />
          </mesh>
          <mesh position={[0, 0.08, 0.05]} scale={[1, 1, 0.3]}>
            <coneGeometry args={[0.09, 0.18, 12]} />
            <Soft color={color.accent} />
          </mesh>
        </group>
      ))}
      {/* 수염 */}
      {[-1, 1].map((side) =>
        [0.12, -0.08].map((tilt, i) => (
          <mesh key={`${side}-${i}`} position={[side * 0.25, -0.11 - i * 0.03, 0.4]} rotation={[0, side * -0.35, side * (Math.PI / 2 + tilt)]}>
            <cylinderGeometry args={[0.005, 0.005, 0.24, 4]} />
            <Soft color={MOUTH} />
          </mesh>
        )),
      )}
    </group>
  ),
  Tail: (props) => <CatTail {...props} />,
};

/** 여우 (주민 전용): 크고 뾰족한 귀(끝이 짙음), 하얀 볼과 주둥이, 끝이 하얀 복슬복슬 큰 꼬리 */
const FOX_COLOR: AvatarColor = { id: 'fox', name: '여우', main: '#f0955a', belly: '#fff4e6', accent: '#4a3530' };

function FoxTail({ color }: PartsProps) {
  return (
    <group rotation-x={-0.65}>
      <mesh position={[0, 0.05, -0.22]} scale={[0.75, 0.75, 1.5]} castShadow>
        <sphereGeometry args={[0.17, 18, 14]} />
        <Soft color={color.main} roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.06, -0.47]} scale={[0.7, 0.7, 0.9]}>
        <sphereGeometry args={[0.12, 14, 10]} />
        <Soft color={color.belly} roughness={0.85} />
      </mesh>
    </group>
  );
}

const FoxParts: SpeciesParts = {
  tagHeight: 2.25,
  Head: ({ color, rig }) => (
    <group>
      {/* 하얀 볼 */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.2, -0.13, 0.28]} scale={[1, 0.75, 0.7]}>
          <sphereGeometry args={[0.17, 18, 12]} />
          <Soft color={color.belly} />
        </mesh>
      ))}
      <Muzzle color={color.belly} size={0.1} noseColor={color.accent} noseScale={0.9} />
      {[-1, 1].map((side) => (
        <group key={side} ref={(g) => void (side < 0 ? (rig.earL = g) : (rig.earR = g))} position={[side * 0.25, 0.34, -0.03]} rotation-z={-side * 0.28}>
          <mesh position-y={0.15} scale={[1, 1, 0.6]} castShadow>
            <coneGeometry args={[0.16, 0.38, 16]} />
            <Soft color={color.main} />
          </mesh>
          <mesh position-y={0.3} scale={[1, 1, 0.62]}>
            <coneGeometry args={[0.065, 0.1, 12]} />
            <Soft color={color.accent} />
          </mesh>
          <mesh position={[0, 0.12, 0.05]} scale={[1, 1, 0.3]}>
            <coneGeometry args={[0.09, 0.24, 12]} />
            <Soft color={color.belly} />
          </mesh>
        </group>
      ))}
    </group>
  ),
  Tail: (props) => <FoxTail {...props} />,
};

/**
 * 다람쥐 (주민 전용, Stage 5-2): 작고 둥근 귀(끝에 털 뭉치), 하얀 주둥이, 눈가 줄무늬,
 * 등 뒤로 크게 말려 올라간 복슬복슬한 꼬리
 */
function SquirrelTail({ color }: PartsProps) {
  // 꼬리 뿌리 → 등 뒤로 높이 솟았다가 끝이 바깥으로 살짝 말림.
  // 굵기가 다른 구를 곡선을 따라 촘촘히 겹쳐 놓아 매끈하고 복슬복슬한 덩어리로 보이게 한다
  const puffs = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.02, -0.12),
      new THREE.Vector3(0, 0.2, -0.27),
      new THREE.Vector3(0, 0.46, -0.31),
      new THREE.Vector3(0, 0.7, -0.24),
      new THREE.Vector3(0, 0.84, -0.06),
    ]);
    const n = 14;
    return Array.from({ length: n }, (_, i) => {
      const t = i / (n - 1);
      const p = curve.getPoint(t);
      // 뿌리는 가늘고, 가운데가 가장 굵고, 끝은 둥글게
      const r = 0.12 + Math.sin(Math.PI * Math.min(1, t * 1.25)) * 0.1;
      return [p.x, p.y, p.z, r] as const;
    });
  }, []);
  return (
    <group>
      {puffs.map(([x, y, z, r], i) => (
        <mesh key={i} position={[x, y, z]} castShadow={i % 3 === 0}>
          <sphereGeometry args={[r, 16, 12]} />
          <Soft color={color.main} roughness={0.9} />
        </mesh>
      ))}
      {/* 꼬리 안쪽의 밝은 털 */}
      <mesh position={[0, 0.5, -0.12]} scale={[0.7, 1.5, 0.5]}>
        <sphereGeometry args={[0.13, 14, 10]} />
        <Soft color={color.belly} roughness={0.9} />
      </mesh>
    </group>
  );
}

const SquirrelParts: SpeciesParts = {
  tagHeight: 2.05,
  Head: ({ color, rig }) => (
    <group>
      <Muzzle color={color.belly} size={0.1} noseColor={color.accent} noseScale={0.8} />
      {/* 눈가 밝은 줄무늬 */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.17, 0.12, 0.38]} rotation-z={side * 0.3} scale={[1, 0.35, 0.3]}>
          <sphereGeometry args={[0.07, 12, 8]} />
          <Soft color={color.belly} />
        </mesh>
      ))}
      {[-1, 1].map((side) => (
        <group key={side} ref={(g) => void (side < 0 ? (rig.earL = g) : (rig.earR = g))} position={[side * 0.24, 0.36, -0.04]} rotation-z={-side * 0.2}>
          <mesh position-y={0.08} scale={[0.8, 1.15, 0.55]} castShadow>
            <sphereGeometry args={[0.1, 16, 12]} />
            <Soft color={color.main} />
          </mesh>
          <mesh position={[0, 0.07, 0.04]} scale={[0.6, 0.9, 0.25]}>
            <sphereGeometry args={[0.07, 12, 8]} />
            <Soft color={color.belly} />
          </mesh>
          {/* 귀 끝 털 뭉치 */}
          <mesh position-y={0.2} scale={[0.7, 1.2, 0.6]}>
            <coneGeometry args={[0.04, 0.09, 8]} />
            <Soft color={color.accent} roughness={0.9} />
          </mesh>
        </group>
      ))}
    </group>
  ),
  Tail: (props) => <SquirrelTail {...props} />,
};

/**
 * 너구리 (주민 전용, Stage 5-3 포근이): 회색·갈색 털, 눈가의 짙은 가면 무늬, 끝이 짙은 둥근 귀,
 * 밝은 주둥이, 짙은 줄무늬가 있는 풍성한 꼬리
 */
function RaccoonTail({ color }: PartsProps) {
  // 등 뒤로 비스듬히 뻗은 굵은 꼬리. 구를 촘촘히 이어 붙이고 두 칸마다 짙은 줄무늬
  const puffs = useMemo(() => {
    const n = 12;
    return Array.from({ length: n }, (_, i) => {
      const t = i / (n - 1);
      const y = 0.02 + t * 0.42;
      const z = -0.1 - t * 0.5 + t * t * 0.12;
      const r = 0.12 + Math.sin(Math.PI * Math.min(1, t * 1.1)) * 0.05;
      const ring = Math.floor(t * 5.99) % 2 === 1;
      return { y, z, r, ring };
    });
  }, []);
  return (
    <group>
      {puffs.map((p, i) => (
        <mesh key={i} position={[0, p.y, p.z]} castShadow={i % 3 === 0}>
          <sphereGeometry args={[p.r, 16, 12]} />
          <Soft color={p.ring ? color.accent : color.main} roughness={0.9} />
        </mesh>
      ))}
    </group>
  );
}

const RaccoonParts: SpeciesParts = {
  tagHeight: 2.0,
  Head: ({ color, rig }) => (
    <group>
      {/* 눈가 가면 무늬 (눈 뒤쪽에 짙게) */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.17, 0.03, 0.385]} rotation-z={side * -0.25} scale={[1.45, 0.95, 0.45]}>
          <sphereGeometry args={[0.1, 16, 12]} />
          <Soft color={color.accent} />
        </mesh>
      ))}
      {/* 이마의 밝은 털과 흰 눈썹 */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.16, 0.16, 0.38]} rotation-z={side * 0.2} scale={[1.2, 0.4, 0.35]}>
          <sphereGeometry args={[0.07, 12, 8]} />
          <Soft color={color.belly} />
        </mesh>
      ))}
      <Muzzle color={color.belly} size={0.11} noseColor={color.accent} noseScale={1.0} />
      {[-1, 1].map((side) => (
        <group key={side} ref={(g) => void (side < 0 ? (rig.earL = g) : (rig.earR = g))} position={[side * 0.3, 0.32, -0.02]} rotation-z={-side * 0.3}>
          <mesh position-y={0.05} scale={[1, 1, 0.6]} castShadow>
            <sphereGeometry args={[0.12, 16, 12]} />
            <Soft color={color.main} />
          </mesh>
          <mesh position={[0, 0.04, 0.05]} scale={[0.75, 0.75, 0.3]}>
            <sphereGeometry args={[0.08, 12, 8]} />
            <Soft color={color.belly} />
          </mesh>
          <mesh position-y={0.13} scale={[0.8, 0.5, 0.55]}>
            <sphereGeometry args={[0.07, 12, 8]} />
            <Soft color={color.accent} />
          </mesh>
        </group>
      ))}
    </group>
  ),
  Tail: (props) => <RaccoonTail {...props} />,
};

// ── 업데이트 6-3A 새 주민 종 ─────────────────────────────

/** 주민 전용 종 (플레이어 색 목록이 없다) */
const VILLAGER_ONLY_KINDS = new Set<AnimalKind>(['fox', 'squirrel', 'raccoon', 'tiger', 'elephant', 'kangaroo', 'monkey', 'beaver']);
function isVillagerOnlyKind(kind: AnimalKind): kind is Exclude<AnimalKind, Species> {
  return VILLAGER_ONLY_KINDS.has(kind);
}
/** 발을 포인트 색(짙은 색)으로 칠하는 종 */
const DARK_FEET = new Set<AnimalKind>(['bear', 'fox', 'squirrel', 'raccoon', 'kangaroo', 'monkey', 'beaver']);

const Z_AXIS = new THREE.Vector3(0, 0, 1);

/**
 * 공(머리·몸) 표면에 납작하게 붙는 무늬 하나. dir 방향으로 radius 만큼 나간 곳에, 표면을 바라보게 눕힌다.
 * size = [가로, 세로], 두께는 얇게.
 */
function SurfaceMark({ dir, radius, size, roll = 0, color }: { dir: [number, number, number]; radius: number; size: [number, number]; roll?: number; color: string }) {
  const { position, quaternion } = useMemo(() => {
    const n = new THREE.Vector3(...dir).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(Z_AXIS, n);
    q.multiply(new THREE.Quaternion().setFromAxisAngle(Z_AXIS, roll));
    return { position: n.multiplyScalar(radius), quaternion: q };
  }, [dir, radius, roll]);
  return (
    <mesh position={position} quaternion={quaternion} scale={[size[0], size[1], 0.012]}>
      <sphereGeometry args={[1, 12, 8]} />
      <Soft color={color} />
    </mesh>
  );
}

/** 호랑이 머리 줄무늬 (이마 3줄 + 양 볼 2줄씩) */
const TIGER_HEAD_STRIPES: { dir: [number, number, number]; size: [number, number]; roll: number }[] = [
  { dir: [0, 0.82, 0.55], size: [0.028, 0.1], roll: 0 },
  { dir: [-0.16, 0.8, 0.55], size: [0.024, 0.08], roll: -0.25 },
  { dir: [0.16, 0.8, 0.55], size: [0.024, 0.08], roll: 0.25 },
  ...[-1, 1].flatMap((side) => [
    { dir: [side * 0.92, 0.08, 0.36] as [number, number, number], size: [0.1, 0.022] as [number, number], roll: side * 0.25 },
    { dir: [side * 0.93, -0.12, 0.33] as [number, number, number], size: [0.09, 0.02] as [number, number], roll: side * -0.15 },
  ]),
];

/** 호랑이 꼬리: 위로 휘는 긴 꼬리 + 짙은 고리 무늬 */
function TigerTail({ color }: PartsProps) {
  const { geometry, rings } = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.02, -0.18),
      new THREE.Vector3(0.02, 0.2, -0.32),
      new THREE.Vector3(0.06, 0.42, -0.3),
    ]);
    const rings = [0.3, 0.55, 0.8].map((t) => {
      const p = curve.getPointAt(t);
      const q = new THREE.Quaternion().setFromUnitVectors(Z_AXIS, curve.getTangentAt(t));
      return { p, q };
    });
    return { geometry: new THREE.TubeGeometry(curve, 24, 0.05, 10, false), rings };
  }, []);
  return (
    <group>
      <mesh geometry={geometry} castShadow>
        <Soft color={color.main} />
      </mesh>
      {rings.map((r, i) => (
        <mesh key={i} position={r.p} quaternion={r.q}>
          <torusGeometry args={[0.05, 0.014, 6, 14]} />
          <Soft color={color.accent} />
        </mesh>
      ))}
      <mesh position={[0.06, 0.42, -0.3]}>
        <sphereGeometry args={[0.055, 12, 10]} />
        <Soft color={color.accent} />
      </mesh>
    </group>
  );
}

const TigerParts: SpeciesParts = {
  tagHeight: 2.0,
  Head: ({ color, rig }) => (
    <group>
      {TIGER_HEAD_STRIPES.map((st, i) => (
        <SurfaceMark key={i} dir={st.dir} radius={HEAD_R * 0.985} size={st.size} roll={st.roll} color={color.accent} />
      ))}
      {/* 흰 볼과 주둥이 */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.09, -0.12, 0.38]} scale={[1.1, 0.85, 0.6]}>
          <sphereGeometry args={[0.085, 16, 12]} />
          <Soft color={color.belly} />
        </mesh>
      ))}
      <Muzzle color={color.belly} size={0.1} noseColor={color.accent} noseScale={1.1} />
      {/* 동그란 귀 (안쪽 흰색) */}
      {[-1, 1].map((side) => (
        <group key={side} ref={(g) => void (side < 0 ? (rig.earL = g) : (rig.earR = g))} position={[side * 0.3, 0.33, -0.02]}>
          <mesh scale={[1, 1, 0.6]} castShadow>
            <sphereGeometry args={[0.12, 18, 12]} />
            <Soft color={color.main} />
          </mesh>
          <mesh position-z={0.05} scale={[1, 1, 0.35]}>
            <sphereGeometry args={[0.07, 14, 10]} />
            <Soft color={color.belly} />
          </mesh>
        </group>
      ))}
    </group>
  ),
  Tail: (props) => <TigerTail {...props} />,
  // 몸통 줄무늬 (등·옆구리)
  Body: ({ color }) => (
    <group scale={[1, 1.1, 0.92]}>
      {[-1, 1].flatMap((side) =>
        [0.25, -0.05].map((y, i) => <SurfaceMark key={`${side}-${i}`} dir={[side * 0.9, y, -0.25]} radius={0.336} size={[0.1, 0.026]} roll={side * 0.3} color={color.accent} />),
      )}
      {[0.3, 0.05].map((y, i) => (
        <SurfaceMark key={`back-${i}`} dir={[0, y, -1]} radius={0.336} size={[0.12, 0.026]} color={color.accent} />
      ))}
    </group>
  ),
};

const ElephantParts: SpeciesParts = {
  tagHeight: 2.0,
  Head: ({ color, rig }) => (
    <group>
      {/* 크고 납작한 부채 귀 (양옆, 안쪽은 분홍) — 천천히 펄럭인다 (useAvatarAnimation) */}
      {[-1, 1].map((side) => (
        <group key={side} ref={(g) => void (side < 0 ? (rig.earL = g) : (rig.earR = g))} position={[side * 0.4, 0.04, -0.06]} rotation-y={side * 0.35}>
          <mesh position-x={side * 0.14} scale={[1, 1.15, 0.22]} castShadow>
            <sphereGeometry args={[0.26, 20, 14]} />
            <Soft color={color.main} />
          </mesh>
          <mesh position={[side * 0.14, 0, 0.045]} scale={[0.78, 0.95, 0.12]}>
            <sphereGeometry args={[0.24, 18, 12]} />
            <Soft color={color.accent} />
          </mesh>
        </group>
      ))}
      {/* 아래로 늘어진 코: 캡슐 3개를 이어 붙이고, 뿌리(rig.trunk)를 살짝 흔든다 */}
      <group ref={(g) => void (rig.trunk = g)} position={[0, -0.06, 0.42]}>
        <group rotation-x={1.99}>
          <mesh position-y={0.08} castShadow>
            <capsuleGeometry args={[0.075, 0.12, 6, 12]} />
            <Soft color={color.main} />
          </mesh>
          <group position-y={0.17} rotation-x={0.55}>
            <mesh position-y={0.07}>
              <capsuleGeometry args={[0.062, 0.1, 6, 12]} />
              <Soft color={color.main} />
            </mesh>
            <group position-y={0.14} rotation-x={0.45}>
              <mesh position-y={0.05}>
                <capsuleGeometry args={[0.052, 0.07, 6, 12]} />
                <Soft color={color.main} />
              </mesh>
              <mesh position-y={0.11} scale={[1, 0.4, 1]}>
                <sphereGeometry args={[0.05, 12, 8]} />
                <Soft color={color.belly} />
              </mesh>
            </group>
          </group>
        </group>
      </group>
      {/* 작은 상아 */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.13, -0.17, 0.38]} rotation={[1.9, 0, side * -0.25]}>
          <coneGeometry args={[0.025, 0.11, 8]} />
          <Soft color={color.belly} roughness={0.35} />
        </mesh>
      ))}
    </group>
  ),
  Tail: ({ color }) => (
    <group rotation-x={-2.6}>
      <mesh position-y={0.08}>
        <cylinderGeometry args={[0.015, 0.025, 0.16, 6]} />
        <Soft color={color.main} />
      </mesh>
      <mesh position-y={0.17} scale={[1, 1.4, 1]}>
        <sphereGeometry args={[0.03, 10, 8]} />
        <Soft color={color.accent} />
      </mesh>
    </group>
  ),
  // 조금 더 통통한 몸 (몸통 위에 살짝 큰 공을 겹친다)
  Body: ({ color }) => (
    <mesh position-y={-0.04} scale={[1.08, 1.02, 1]} castShadow>
      <sphereGeometry args={[0.35, 24, 16]} />
      <Soft color={color.main} />
    </mesh>
  ),
};

const KangarooParts: SpeciesParts = {
  tagHeight: 2.3,
  Head: ({ color, rig }) => (
    <group>
      <Muzzle color={color.belly} size={0.11} noseColor={color.accent} noseScale={1.0} />
      {/* 길쭉하고 끝이 뾰족한 귀 (토끼보다 짧고 넓게 벌어짐) */}
      {[-1, 1].map((side) => (
        <group key={side} ref={(g) => void (side < 0 ? (rig.earL = g) : (rig.earR = g))} position={[side * 0.2, 0.34, -0.04]} rotation-z={-side * 0.32}>
          <mesh position-y={0.17} scale={[1, 1, 0.5]} castShadow>
            <coneGeometry args={[0.1, 0.36, 14]} />
            <Soft color={color.main} />
          </mesh>
          <mesh position={[0, 0.15, 0.035]} scale={[1, 1, 0.3]}>
            <coneGeometry args={[0.06, 0.26, 12]} />
            <Soft color={color.belly} />
          </mesh>
        </group>
      ))}
    </group>
  ),
  // 굵고 긴 꼬리 (뒤쪽 아래로 뻗어 거의 땅에 닿는다)
  Tail: ({ color }) => (
    <group rotation-x={-2.03}>
      <mesh position-y={0.28} castShadow>
        <cylinderGeometry args={[0.04, 0.1, 0.56, 12]} />
        <Soft color={color.main} />
      </mesh>
      <mesh position-y={0.56}>
        <sphereGeometry args={[0.04, 10, 8]} />
        <Soft color={color.main} />
      </mesh>
    </group>
  ),
  // 배 주머니: 살짝 튀어나온 반구 + 테두리
  Body: ({ color }) => (
    <group position={[0, -0.13, 0.27]}>
      <mesh scale={[1, 0.8, 0.6]}>
        <sphereGeometry args={[0.15, 18, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2]} />
        <Soft color={color.belly} />
      </mesh>
      <mesh rotation-x={Math.PI / 2} scale={[1, 0.6, 1]}>
        <torusGeometry args={[0.145, 0.018, 8, 22]} />
        <Soft color={color.accent} />
      </mesh>
    </group>
  ),
};

/** 원숭이 꼬리: 길게 뻗었다가 끝이 동그랗게 말린다 */
function MonkeyTail({ color }: PartsProps) {
  const geometry = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -0.05, -0.2),
      new THREE.Vector3(0, 0.1, -0.4),
      new THREE.Vector3(0, 0.34, -0.4),
      new THREE.Vector3(0, 0.42, -0.25),
      new THREE.Vector3(0, 0.32, -0.18),
      new THREE.Vector3(0, 0.25, -0.26),
    ]);
    return new THREE.TubeGeometry(curve, 40, 0.032, 8, false);
  }, []);
  return (
    <mesh geometry={geometry} castShadow>
      <Soft color={color.main} />
    </mesh>
  );
}

const MonkeyParts: SpeciesParts = {
  tagHeight: 1.95,
  Head: ({ color, rig }) => (
    <group>
      {/* 밝은 하트형 얼굴판 (위 두 개 + 아래 하나의 납작한 공) — 눈은 그 위에 보인다 */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.1, 0.04, 0.33]} scale={[1, 1, 0.5]}>
          <sphereGeometry args={[0.16, 20, 14]} />
          <Soft color={color.belly} />
        </mesh>
      ))}
      <mesh position={[0, -0.1, 0.35]} scale={[1.15, 0.85, 0.55]}>
        <sphereGeometry args={[0.15, 20, 14]} />
        <Soft color={color.belly} />
      </mesh>
      {/* 콧구멍 두 개 */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.025, -0.09, 0.44]}>
          <sphereGeometry args={[0.012, 8, 6]} />
          <Soft color={color.accent} />
        </mesh>
      ))}
      {/* 옆으로 둥근 큰 귀 */}
      {[-1, 1].map((side) => (
        <group key={side} ref={(g) => void (side < 0 ? (rig.earL = g) : (rig.earR = g))} position={[side * 0.45, 0.03, -0.02]}>
          <mesh scale={[0.5, 1, 1]} castShadow>
            <sphereGeometry args={[0.13, 18, 12]} />
            <Soft color={color.main} />
          </mesh>
          <mesh position-x={side * 0.03} scale={[0.35, 0.8, 0.8]}>
            <sphereGeometry args={[0.1, 14, 10]} />
            <Soft color={color.belly} />
          </mesh>
        </group>
      ))}
    </group>
  ),
  Tail: (props) => <MonkeyTail {...props} />,
};

// ── 업데이트 8-3C: 대장장이 비버 뚝딱 ─────────────────────────

const BEAVER_TEETH = '#fffaf0';
const APRON = '#6b4a35';
const GOGGLE = '#9fd4e8';

/** 넓적한 비늘 무늬 꼬리: 납작한 상자 + 격자 줄 */
function BeaverTail({ color }: PartsProps) {
  return (
    <group position={[0, -0.14, -0.12]} rotation-x={0.32}>
      <mesh position-z={-0.2} castShadow>
        <boxGeometry args={[0.26, 0.05, 0.38]} />
        <Soft color={color.accent} roughness={0.75} />
      </mesh>
      {[-0.06, 0.03, 0.12].map((z, i) => (
        <mesh key={`h${i}`} position={[0, 0.027, -0.2 + z - 0.03]}>
          <boxGeometry args={[0.24, 0.006, 0.012]} />
          <Soft color={color.main} />
        </mesh>
      ))}
      {[-0.07, 0, 0.07].map((x, i) => (
        <mesh key={`v${i}`} position={[x, 0.027, -0.2]}>
          <boxGeometry args={[0.012, 0.006, 0.34]} />
          <Soft color={color.main} />
        </mesh>
      ))}
    </group>
  );
}

const BeaverParts: SpeciesParts = {
  tagHeight: 2.0,
  Head: ({ color, rig }) => (
    <group>
      <Muzzle color={color.belly} size={0.12} noseColor={color.accent} noseScale={1.2} />
      {/* 큰 앞니 두 개 */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.022, -0.215, 0.44]}>
          <boxGeometry args={[0.038, 0.06, 0.018]} />
          <Soft color={BEAVER_TEETH} roughness={0.3} />
        </mesh>
      ))}
      {/* 작고 동그란 귀 */}
      {[-1, 1].map((side) => (
        <group key={side} ref={(g) => void (side < 0 ? (rig.earL = g) : (rig.earR = g))} position={[side * 0.34, 0.27, -0.02]}>
          <mesh scale={[1, 1, 0.65]} castShadow>
            <sphereGeometry args={[0.09, 16, 12]} />
            <Soft color={color.main} />
          </mesh>
          <mesh position-z={0.04} scale={[1, 1, 0.35]}>
            <sphereGeometry args={[0.05, 12, 8]} />
            <Soft color={color.belly} />
          </mesh>
        </group>
      ))}
      {/* 이마 위 작은 고글 (끈 + 동그란 렌즈 두 개) */}
      <mesh position={[0, 0.26, 0]} rotation-x={-0.35} scale={[1.09, 1, 1.01]}>
        <torusGeometry args={[0.43, 0.018, 6, 32]} />
        <Soft color={APRON} />
      </mesh>
      {[-1, 1].map((side) => (
        <group key={side} position={[side * 0.11, 0.33, 0.33]} rotation-x={-0.5}>
          <mesh>
            <torusGeometry args={[0.055, 0.016, 8, 16]} />
            <Soft color="#b88a5a" roughness={0.4} />
          </mesh>
          <mesh scale={[1, 1, 0.3]}>
            <sphereGeometry args={[0.05, 12, 8]} />
            <meshStandardMaterial color={GOGGLE} roughness={0.1} transparent opacity={0.85} />
          </mesh>
        </group>
      ))}
    </group>
  ),
  Tail: (props) => <BeaverTail {...props} />,
  // 가죽 앞치마 (배를 덮는 판 + 목끈)
  Body: () => (
    <group>
      <mesh position={[0, -0.04, 0.27]} scale={[1, 1.2, 0.35]}>
        <sphereGeometry args={[0.24, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.75]} />
        <Soft color={APRON} roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.22, 0.12]} rotation-x={-0.5}>
        <torusGeometry args={[0.15, 0.015, 6, 20, Math.PI]} />
        <Soft color={APRON} roughness={0.85} />
      </mesh>
    </group>
  ),
};

export const SPECIES_PARTS: Record<AnimalKind, SpeciesParts> = {
  rabbit: RabbitParts,
  bear: BearParts,
  cat: CatParts,
  fox: FoxParts,
  squirrel: SquirrelParts,
  raccoon: RaccoonParts,
  tiger: TigerParts,
  elephant: ElephantParts,
  kangaroo: KangarooParts,
  monkey: MonkeyParts,
  beaver: BeaverParts,
};

export const NAME_TAG_HEIGHT: Record<AnimalKind, number> = {
  rabbit: RabbitParts.tagHeight,
  bear: BearParts.tagHeight,
  cat: CatParts.tagHeight,
  fox: FoxParts.tagHeight,
  squirrel: SquirrelParts.tagHeight,
  raccoon: RaccoonParts.tagHeight,
  tiger: TigerParts.tagHeight,
  elephant: ElephantParts.tagHeight,
  kangaroo: KangarooParts.tagHeight,
  monkey: MonkeyParts.tagHeight,
  beaver: BeaverParts.tagHeight,
};
