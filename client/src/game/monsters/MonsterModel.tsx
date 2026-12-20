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
 *  - 강한 몬스터: 도토리 기사(창과 나뭇잎 방패, 씩씩한 걸음), 이끼 거인(크고 느릿느릿 쿵쿵)
 *  - 업데이트 17 보스: 숲지기 고목왕 (커다란 고목 그루터기, 나뭇잎 왕관, 이끼 수염, 흔들흔들)
 *  - 업데이트 23-C 수정 동굴: 수정달팽이(느릿 미끄럼), 반딧박쥐(둥실 파닥), 푸른버섯골렘(쿵쿵), 수정거북(느릿느릿),
 *    보스 수정 골렘왕 (수정 덩어리 몸 + 수정 왕관, 흔들흔들)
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
  const wingL = useRef<THREE.Object3D>(null);
  const wingR = useRef<THREE.Object3D>(null);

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
      } else if (kind === 'glowbat') {
        // 반딧박쥐: 늘 공중에 둥실, 걸을 때 조금 더 출렁
        b.position.y = 0.55 + Math.sin(t * 3) * 0.1 + Math.sin(t * 9) * 0.03 * walk;
        b.rotation.z = Math.sin(t * 2.2) * 0.08;
      } else if (kind === 'crystalsnail' || kind === 'crystalturtle') {
        // 느릿느릿: 앞뒤로 살짝 늘어났다 줄었다 (미끄러지듯)
        const s = 1 + Math.sin(t * (kind === 'crystalsnail' ? 5 : 3)) * 0.05 * (0.3 + walk);
        b.scale.set(1, 1 / s, s);
        b.position.y = 0;
      } else if (kind === 'elderoak' || kind === 'crystalking') {
        // 고목왕: 아주 느리게 좌우로 흔들흔들, 걸을 때 쿵쿵 들썩
        b.rotation.z = Math.sin(t * 2) * 0.06 * walk + Math.sin(t * 0.9) * 0.02;
        b.position.y = Math.abs(Math.sin(t * 2)) * 0.09 * walk;
      } else if (kind === 'mossgiant' || kind === 'bluegolem') {
        // 쿵쿵: 느리게 좌우로 기우뚱, 걸을 때 살짝 들썩
        b.rotation.z = Math.sin(t * 2.6) * 0.08 * walk + Math.sin(t * 1.2) * 0.015;
        b.position.y = Math.abs(Math.sin(t * 2.6)) * 0.07 * walk;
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
    if (wingL.current && wingR.current) {
      // 반딧박쥐 날개 파닥파닥
      const flap = Math.sin(t * 16) * 0.7;
      wingL.current.rotation.z = flap;
      wingR.current.rotation.z = -flap;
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
        <circleGeometry args={[SHADOW_R[kind], 12]} />
        <meshBasicMaterial color="#000000" transparent opacity={0.18} depthWrite={false} />
      </mesh>
      <group ref={body}>
        {kind === 'jelly' && <Jelly browsRef={brows} />}
        {kind === 'thornbean' && <Thornbean browsRef={brows} legL={legL} legR={legR} />}
        {kind === 'shroomkin' && <Shroomkin browsRef={brows} capRef={cap} legL={legL} legR={legR} />}
        {kind === 'pebblem' && <Pebblem browsRef={brows} />}
        {kind === 'acornknight' && <AcornKnight browsRef={brows} legL={legL} legR={legR} />}
        {kind === 'mossgiant' && <MossGiant browsRef={brows} />}
        {kind === 'elderoak' && <ElderOak browsRef={brows} />}
        {kind === 'crystalsnail' && <CrystalSnail browsRef={brows} />}
        {kind === 'glowbat' && <GlowBat browsRef={brows} wingL={wingL} wingR={wingR} />}
        {kind === 'bluegolem' && <BlueGolem browsRef={brows} capRef={cap} />}
        {kind === 'crystalturtle' && <CrystalTurtle browsRef={brows} />}
        {kind === 'crystalking' && <CrystalKing browsRef={brows} />}
      </group>
    </group>
  );
}

/** 바닥 그림자 반지름 (몸 크기) */
const SHADOW_R: Record<MonsterKind, number> = {
  jelly: 0.42,
  thornbean: 0.42,
  shroomkin: 0.42,
  pebblem: 0.55,
  acornknight: 0.6,
  mossgiant: 0.85,
  elderoak: 1.35,
  crystalsnail: 0.5,
  glowbat: 0.35,
  bluegolem: 0.8,
  crystalturtle: 0.9,
  crystalking: 1.35,
};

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

/** 도토리 기사 (강한 몬스터): 큰 도토리 몸 + 깍정이 투구 + 나뭇잎 방패 + 나뭇가지 창 */
function AcornKnight({ browsRef, legL, legR }: { browsRef: GroupRef; legL: ObjRef; legR: ObjRef }) {
  return (
    <group>
      {[-1, 1].map((s) => (
        <group key={s} ref={s < 0 ? legL : legR} position={[s * 0.17, 0.24, 0]}>
          <mesh position-y={-0.11}>
            <cylinderGeometry args={[0.07, 0.08, 0.24, 6]} />
            <LowPolyMaterial color={palette.monster.acornCap} />
          </mesh>
        </group>
      ))}
      {/* 도토리 몸 (아래가 둥글고 살짝 뾰족) */}
      <mesh position-y={0.72} scale={[1, 1.12, 1]}>
        <sphereGeometry args={[0.46, 12, 9]} />
        <LowPolyMaterial color={palette.monster.acorn} />
      </mesh>
      <mesh position-y={0.2} rotation-x={Math.PI}>
        <coneGeometry args={[0.12, 0.16, 6]} />
        <LowPolyMaterial color={palette.monster.acorn} />
      </mesh>
      {/* 깍정이 투구 + 꼭지 */}
      <mesh position-y={1.12} scale={[1, 0.55, 1]}>
        <sphereGeometry args={[0.5, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <LowPolyMaterial color={palette.monster.acornCap} />
      </mesh>
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
        const a = (i / 8) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.sin(a) * 0.36, 1.2, Math.cos(a) * 0.36]}>
            <sphereGeometry args={[0.06, 5, 4]} />
            <LowPolyMaterial color={palette.monster.acornCapDot} />
          </mesh>
        );
      })}
      <mesh position-y={1.42}>
        <cylinderGeometry args={[0.035, 0.05, 0.18, 5]} />
        <LowPolyMaterial color={palette.monster.acornCap} />
      </mesh>
      <Face y={0.82} z={0.43} gap={0.15} size={0.065} browsRef={browsRef} />
      {/* 나뭇잎 방패 (왼손) */}
      <mesh position={[-0.5, 0.66, 0.14]} rotation={[0, -0.5, 0.15]} scale={[0.14, 1, 0.75]}>
        <sphereGeometry args={[0.34, 8, 6]} />
        <LowPolyMaterial color={palette.monster.leafShield} />
      </mesh>
      {/* 나뭇가지 창 (오른손) + 끝에 동그란 솔방울 (무섭지 않게) */}
      <group position={[0.52, 0.66, 0.08]} rotation-x={0.25}>
        <mesh>
          <cylinderGeometry args={[0.035, 0.035, 1.3, 5]} />
          <LowPolyMaterial color={palette.monster.spear} />
        </mesh>
        <mesh position-y={0.7}>
          <dodecahedronGeometry args={[0.09, 0]} />
          <LowPolyMaterial color={palette.monster.acornCap} />
        </mesh>
      </group>
    </group>
  );
}

/** 이끼 거인 (강한 몬스터): 커다란 바위 몸 + 이끼 어깨 + 등에 버섯과 꽃 */
function MossGiant({ browsRef }: { browsRef: GroupRef }) {
  return (
    <group>
      {/* 짧고 굵은 다리 */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 0.32, 0.2, 0]}>
          <dodecahedronGeometry args={[0.24, 0]} />
          <LowPolyMaterial color={palette.monster.giantStoneDark} />
        </mesh>
      ))}
      {/* 몸 */}
      <mesh position-y={0.95} scale={[1.05, 0.95, 0.9]}>
        <dodecahedronGeometry args={[0.72, 0]} />
        <LowPolyMaterial color={palette.monster.giantStone} />
      </mesh>
      {/* 커다란 바위 팔 */}
      {[-1, 1].map((s) => (
        <group key={s} position={[s * 0.82, 0.85, 0.05]}>
          <mesh scale={[0.8, 1.2, 0.8]}>
            <dodecahedronGeometry args={[0.26, 0]} />
            <LowPolyMaterial color={palette.monster.giantStoneDark} />
          </mesh>
          <mesh position-y={-0.36}>
            <dodecahedronGeometry args={[0.24, 0]} />
            <LowPolyMaterial color={palette.monster.giantStone} />
          </mesh>
        </group>
      ))}
      {/* 이끼 머리·어깨 */}
      <mesh position-y={1.6} scale={[1.15, 0.45, 1]}>
        <icosahedronGeometry args={[0.5, 0]} />
        <LowPolyMaterial color={palette.monster.giantMoss} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 0.62, 1.22, 0]} scale={[1, 0.5, 1]}>
          <icosahedronGeometry args={[0.24, 0]} />
          <LowPolyMaterial color={palette.monster.giantMoss} />
        </mesh>
      ))}
      {/* 머리 위 작은 꽃 둘 + 등의 버섯 */}
      <mesh position={[0.18, 1.82, 0.1]}>
        <sphereGeometry args={[0.07, 6, 4]} />
        <LowPolyMaterial color={palette.flower[1]} />
      </mesh>
      <mesh position={[-0.22, 1.8, -0.05]}>
        <sphereGeometry args={[0.06, 6, 4]} />
        <LowPolyMaterial color={palette.flower[0]} />
      </mesh>
      <group position={[0.2, 1.25, -0.58]} rotation-x={-0.5}>
        <mesh position-y={0.06}>
          <cylinderGeometry args={[0.05, 0.06, 0.14, 6]} />
          <LowPolyMaterial color={palette.monster.shroomStem} />
        </mesh>
        <mesh position-y={0.14} scale={[1, 0.6, 1]}>
          <sphereGeometry args={[0.14, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <LowPolyMaterial color={palette.monster.shroomCap} />
        </mesh>
      </group>
      <Face y={1.1} z={0.62} gap={0.2} size={0.085} browsRef={browsRef} />
    </group>
  );
}

/** 업데이트 17 보스 숲지기 고목왕: 커다란 고목 그루터기 몸 + 뿌리 발 + 가지 팔 + 나뭇잎 왕관 + 이끼 수염 */
function ElderOak({ browsRef }: { browsRef: GroupRef }) {
  return (
    <group>
      {/* 뿌리 발 (여섯 갈래) */}
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const a = (i / 6) * Math.PI * 2 + 0.3;
        return (
          <mesh key={i} position={[Math.sin(a) * 0.95, 0.14, Math.cos(a) * 0.95]} rotation={[Math.cos(a) * 1.1, 0, -Math.sin(a) * 1.1]}>
            <coneGeometry args={[0.2, 0.6, 5]} />
            <LowPolyMaterial color={palette.monster.oakBarkDark} />
          </mesh>
        );
      })}
      {/* 줄기 몸 */}
      <mesh position-y={1.15}>
        <cylinderGeometry args={[0.78, 1.0, 2.0, 9]} />
        <LowPolyMaterial color={palette.monster.oakBark} />
      </mesh>
      {/* 세로 나무껍질 무늬 */}
      {[0.5, 1.6, 2.7, 3.9, 5.1].map((a, i) => (
        <mesh key={i} position={[Math.sin(a) * 0.9, 1.05 + (i % 2) * 0.15, Math.cos(a) * 0.9]} rotation-y={a}>
          <boxGeometry args={[0.1, 1.2, 0.08]} />
          <LowPolyMaterial color={palette.monster.oakBarkDark} />
        </mesh>
      ))}
      {/* 잘린 그루터기 윗면 (나이테 색) */}
      <mesh position-y={2.16}>
        <cylinderGeometry args={[0.74, 0.78, 0.08, 9]} />
        <LowPolyMaterial color={palette.monster.oakCut} />
      </mesh>
      {/* 나뭇잎 왕관: 둘레에 뾰족한 잎 다섯 + 가운데 수북한 잎 */}
      {[0, 1, 2, 3, 4].map((i) => {
        const a = (i / 5) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.sin(a) * 0.55, 2.45, Math.cos(a) * 0.55]} rotation={[Math.cos(a) * 0.3, 0, -Math.sin(a) * 0.3]}>
            <coneGeometry args={[0.2, 0.62, 5]} />
            <LowPolyMaterial color={i % 2 ? palette.monster.oakCrownLight : palette.monster.oakCrown} />
          </mesh>
        );
      })}
      <mesh position-y={2.4} scale={[1, 0.55, 1]}>
        <icosahedronGeometry args={[0.5, 0]} />
        <LowPolyMaterial color={palette.monster.oakCrown} />
      </mesh>
      {/* 굵은 가지 팔 + 끝에 잎 뭉치 */}
      {[-1, 1].map((s) => (
        <group key={s} position={[s * 0.85, 1.35, 0.1]} rotation-z={s * -0.9}>
          <mesh position-y={0.4}>
            <cylinderGeometry args={[0.12, 0.2, 0.85, 6]} />
            <LowPolyMaterial color={palette.monster.oakBark} />
          </mesh>
          <mesh position-y={0.9}>
            <icosahedronGeometry args={[0.32, 0]} />
            <LowPolyMaterial color={palette.monster.oakCrownLight} />
          </mesh>
        </group>
      ))}
      {/* 이끼 수염 */}
      <mesh position={[0, 0.98, 0.82]} scale={[1.2, 0.7, 0.45]}>
        <icosahedronGeometry args={[0.32, 0]} />
        <LowPolyMaterial color={palette.monster.oakBeard} />
      </mesh>
      {/* 옆구리 작은 버섯 둘 */}
      {[
        [-0.75, 0.75, 0.45],
        [0.8, 0.55, -0.4],
      ].map(([x, y, z], i) => (
        <group key={i} position={[x, y, z]} rotation-z={x < 0 ? 0.6 : -0.6}>
          <mesh position-y={0.05}>
            <cylinderGeometry args={[0.05, 0.06, 0.12, 6]} />
            <LowPolyMaterial color={palette.monster.shroomStem} />
          </mesh>
          <mesh position-y={0.12} scale={[1, 0.6, 1]}>
            <sphereGeometry args={[0.15, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2]} />
            <LowPolyMaterial color={palette.monster.shroomCap} />
          </mesh>
        </group>
      ))}
      <Face y={1.5} z={0.86} gap={0.3} size={0.12} browsRef={browsRef} />
    </group>
  );
}

// ───────────── 업데이트 23-C: 수정 동굴 몬스터 ─────────────

/** 수정 조각 (스스로 빛나는 색) */
function Shard({ position, scale = 1, rotZ = 0, color }: { position: [number, number, number]; scale?: number | [number, number, number]; rotZ?: number; color: string }) {
  return (
    <mesh position={position} rotation-z={rotZ} scale={scale}>
      <octahedronGeometry args={[0.2, 0]} />
      <meshBasicMaterial color={color} />
    </mesh>
  );
}

/** 수정달팽이: 통통한 몸 + 등에 하늘색 수정 껍데기 + 반짝이는 더듬이 */
function CrystalSnail({ browsRef }: { browsRef: GroupRef }) {
  const c = palette.cave;
  return (
    <group>
      <mesh position={[0, 0.2, 0.1]} scale={[0.75, 0.45, 1.2]}>
        <sphereGeometry args={[0.4, 10, 8]} />
        <LowPolyMaterial color={palette.monster.snailBody} />
      </mesh>
      {/* 껍데기 */}
      <mesh position={[0, 0.55, -0.12]} scale={[0.85, 0.95, 0.85]}>
        <dodecahedronGeometry args={[0.38, 0]} />
        <LowPolyMaterial color={palette.monster.snailShell} />
      </mesh>
      <Shard position={[0, 0.95, -0.12]} scale={[0.9, 1.6, 0.9]} color={c.crystal[0]} />
      <Shard position={[0.22, 0.82, -0.05]} scale={[0.6, 1.1, 0.6]} rotZ={-0.5} color={c.crystalCore[0]} />
      <Shard position={[-0.2, 0.8, -0.2]} scale={[0.6, 1, 0.6]} rotZ={0.5} color={c.crystal[1]} />
      {/* 더듬이 */}
      {[-1, 1].map((s) => (
        <group key={s} position={[s * 0.1, 0.42, 0.45]} rotation-z={s * -0.25}>
          <mesh position-y={0.12}>
            <cylinderGeometry args={[0.02, 0.025, 0.24, 5]} />
            <LowPolyMaterial color={palette.monster.snailBody} />
          </mesh>
          <mesh position-y={0.26}>
            <sphereGeometry args={[0.045, 6, 4]} />
            <meshBasicMaterial color={c.crystalCore[0]} />
          </mesh>
        </group>
      ))}
      <Face y={0.3} z={0.52} gap={0.11} size={0.05} browsRef={browsRef} />
    </group>
  );
}

/** 반딧박쥐: 동글동글 작은 몸 + 노랗게 빛나는 배 + 파닥이는 날개 + 작은 귀 */
function GlowBat({ browsRef, wingL, wingR }: { browsRef: GroupRef; wingL: ObjRef; wingR: ObjRef }) {
  return (
    <group>
      <mesh position-y={0.3}>
        <sphereGeometry args={[0.28, 10, 8]} />
        <LowPolyMaterial color={palette.monster.batBody} />
      </mesh>
      <mesh position={[0, 0.24, 0.16]} scale={[0.8, 0.8, 0.5]}>
        <sphereGeometry args={[0.2, 8, 6]} />
        <meshBasicMaterial color={palette.monster.batGlow} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 0.14, 0.56, 0]} rotation-z={s * -0.3}>
          <coneGeometry args={[0.07, 0.16, 4]} />
          <LowPolyMaterial color={palette.monster.batBody} />
        </mesh>
      ))}
      {[-1, 1].map((s) => (
        <group key={s} ref={s < 0 ? wingL : wingR} position={[s * 0.24, 0.34, -0.02]}>
          <mesh position-x={s * 0.22} scale={[1, 0.15, 0.7]}>
            <octahedronGeometry args={[0.24, 0]} />
            <LowPolyMaterial color={palette.monster.batWing} />
          </mesh>
        </group>
      ))}
      <Face y={0.36} z={0.25} gap={0.09} size={0.045} browsRef={browsRef} />
    </group>
  );
}

/** 푸른버섯골렘: 동그란 돌 몸 + 푸르게 빛나는 버섯 갓 + 굵은 돌 팔 */
function BlueGolem({ browsRef, capRef }: { browsRef: GroupRef; capRef: GroupRef }) {
  const c = palette.cave;
  return (
    <group>
      <mesh position-y={0.62} scale={[1, 0.95, 0.9]}>
        <dodecahedronGeometry args={[0.62, 0]} />
        <LowPolyMaterial color={palette.monster.golemStone} />
      </mesh>
      {[-1, 1].map((s) => (
        <group key={s} position={[s * 0.68, 0.55, 0.05]}>
          <mesh>
            <dodecahedronGeometry args={[0.22, 0]} />
            <LowPolyMaterial color={palette.monster.golemStoneDark} />
          </mesh>
          <mesh position-y={-0.28}>
            <dodecahedronGeometry args={[0.2, 0]} />
            <LowPolyMaterial color={palette.monster.golemStoneDark} />
          </mesh>
        </group>
      ))}
      {/* 버섯 갓 (화나면 부푼다) */}
      <group ref={capRef} position-y={1.18}>
        <mesh scale={[1, 0.55, 1]}>
          <sphereGeometry args={[0.55, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshBasicMaterial color={c.mushroomCap} />
        </mesh>
        {[0, 1, 2, 3].map((i) => {
          const a = (i / 4) * Math.PI * 2 + 0.4;
          return (
            <mesh key={i} position={[Math.cos(a) * 0.3, 0.2, Math.sin(a) * 0.3]}>
              <sphereGeometry args={[0.06, 6, 4]} />
              <meshBasicMaterial color={c.crystalCore[0]} />
            </mesh>
          );
        })}
      </group>
      <Face y={0.72} z={0.55} gap={0.17} size={0.07} browsRef={browsRef} />
    </group>
  );
}

/** 수정거북: 납작한 몸 + 보라·하늘 수정이 솟은 등딱지 + 순한 눈 */
function CrystalTurtle({ browsRef }: { browsRef: GroupRef }) {
  const c = palette.cave;
  return (
    <group>
      {/* 다리 네 개 */}
      {[
        [-0.45, 0.4],
        [0.45, 0.4],
        [-0.45, -0.4],
        [0.45, -0.4],
      ].map(([x, z], i) => (
        <mesh key={i} position={[x!, 0.12, z!]}>
          <cylinderGeometry args={[0.13, 0.15, 0.24, 6]} />
          <LowPolyMaterial color={palette.monster.turtleSkin} />
        </mesh>
      ))}
      {/* 등딱지 */}
      <mesh position-y={0.42} scale={[1, 0.55, 1.1]}>
        <sphereGeometry args={[0.72, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <LowPolyMaterial color={palette.monster.turtleShell} />
      </mesh>
      <mesh position-y={0.32} scale={[1.05, 0.12, 1.15]}>
        <cylinderGeometry args={[0.72, 0.72, 0.4, 12]} />
        <LowPolyMaterial color={palette.monster.turtleShellDark} />
      </mesh>
      <Shard position={[0, 0.98, 0]} scale={[1.2, 2.2, 1.2]} color={c.crystal[1]} />
      <Shard position={[0.3, 0.86, 0.2]} scale={[0.9, 1.5, 0.9]} rotZ={-0.4} color={c.crystal[0]} />
      <Shard position={[-0.32, 0.84, -0.15]} scale={[0.9, 1.4, 0.9]} rotZ={0.45} color={c.crystalCore[1]} />
      <Shard position={[0.05, 0.8, -0.38]} scale={[0.7, 1.2, 0.7]} rotZ={0.2} color={c.crystal[2]} />
      {/* 머리 */}
      <mesh position={[0, 0.38, 0.82]}>
        <sphereGeometry args={[0.26, 10, 8]} />
        <LowPolyMaterial color={palette.monster.turtleSkin} />
      </mesh>
      <Face y={0.43} z={1.04} gap={0.1} size={0.05} browsRef={browsRef} />
    </group>
  );
}

/** 수정 골렘왕 (보스): 커다란 수정 덩어리 몸 + 수정 왕관 + 둥근 돌 팔 + 반짝이는 하늘색 눈 */
function CrystalKing({ browsRef }: { browsRef: GroupRef }) {
  const c = palette.cave;
  return (
    <group>
      {/* 다리 */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 0.45, 0.3, 0]}>
          <dodecahedronGeometry args={[0.35, 0]} />
          <LowPolyMaterial color={palette.monster.golemStoneDark} />
        </mesh>
      ))}
      {/* 몸: 돌 + 수정 */}
      <mesh position-y={1.3} scale={[1.05, 1, 0.9]}>
        <dodecahedronGeometry args={[0.95, 0]} />
        <LowPolyMaterial color={palette.monster.kingStone} />
      </mesh>
      <mesh position={[0, 1.35, 0.55]} scale={[0.7, 0.8, 0.4]}>
        <octahedronGeometry args={[0.7, 0]} />
        <meshBasicMaterial color={c.crystal[0]} />
      </mesh>
      <Shard position={[0.7, 1.9, -0.1]} scale={[1.4, 2.4, 1.4]} rotZ={-0.5} color={c.crystal[1]} />
      <Shard position={[-0.72, 1.85, -0.15]} scale={[1.3, 2.2, 1.3]} rotZ={0.5} color={c.crystal[0]} />
      <Shard position={[0.2, 1.95, -0.6]} scale={[1.2, 2, 1.2]} rotZ={0.1} color={c.crystal[2]} />
      {/* 팔 */}
      {[-1, 1].map((s) => (
        <group key={s} position={[s * 1.15, 1.3, 0.15]}>
          <mesh>
            <dodecahedronGeometry args={[0.36, 0]} />
            <LowPolyMaterial color={palette.monster.golemStoneDark} />
          </mesh>
          <mesh position-y={-0.45}>
            <dodecahedronGeometry args={[0.38, 0]} />
            <LowPolyMaterial color={palette.monster.kingStone} />
          </mesh>
          <Shard position={[0, -0.45, 0.3]} scale={0.8} color={c.crystalCore[0]} />
        </group>
      ))}
      {/* 수정 왕관 */}
      <group position-y={2.3}>
        <mesh>
          <cylinderGeometry args={[0.5, 0.55, 0.18, 10]} />
          <meshBasicMaterial color={palette.monster.crownGold} />
        </mesh>
        {[0, 1, 2, 3, 4].map((i) => {
          const a = (i / 5) * Math.PI * 2;
          return <Shard key={i} position={[Math.sin(a) * 0.42, 0.22, Math.cos(a) * 0.42]} scale={[0.7, 1.4, 0.7]} color={c.crystal[i % 3]} />;
        })}
      </group>
      <Face y={1.55} z={0.88} gap={0.26} size={0.11} browsRef={browsRef} />
    </group>
  );
}
