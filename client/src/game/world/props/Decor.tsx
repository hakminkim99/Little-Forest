import { DECOR, type Decor as DecorData } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { glowMaterial, radialGlowTexture, registerNightFade } from '../../environment/nightGlow';
import * as THREE from 'three';

/** 밤 가로등 불빛 색 */
const LAMP_NIGHT = '#ffd27a';

let halo: THREE.SpriteMaterial | null = null;
/** 가로등 전구 둘레의 빛무리 (모든 가로등이 같이 씀, 밤에만 보임) */
function lampHaloMaterial(): THREE.SpriteMaterial {
  halo ??= registerNightFade(
    new THREE.SpriteMaterial({ map: radialGlowTexture(), color: LAMP_NIGHT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
    0.75,
  );
  return halo;
}

let pool: THREE.MeshBasicMaterial | null = null;
/** 가로등 아래 땅에 비친 동그란 불빛 */
function lampPoolMaterial(): THREE.MeshBasicMaterial {
  pool ??= registerNightFade(
    new THREE.MeshBasicMaterial({ map: radialGlowTexture(), color: LAMP_NIGHT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2 }),
    0.4,
  );
  return pool;
}

/** 벤치·가로등·표지판·우체통·통나무 의자. 위치는 shared/world/layout.ts 의 DECOR 가 정한다. */
export function Decor() {
  return (
    <group>
      {DECOR.map((d) => (
        <group key={d.id} position={[d.x, 0, d.z]} rotation-y={d.rotY}>
          <DecorModel kind={d.kind} />
        </group>
      ))}
    </group>
  );
}

function DecorModel({ kind }: { kind: DecorData['kind'] }) {
  switch (kind) {
    case 'bench':
      return <Bench />;
    case 'lamp':
      return <Lamp />;
    case 'signpost':
      return <Signpost />;
    case 'mailbox':
      return <Mailbox />;
    case 'logSeat':
      return <LogSeat />;
    case 'lighthouse':
      return <Lighthouse />;
    case 'noticeBoard':
      return <NoticeBoard />;
  }
}

/** 업데이트 12: 바닷가 등대 — 줄무늬 탑 + 유리 등실. 밤이 되면 등불이 환해진다 (가로등과 같은 밤 불빛) */
function Lighthouse() {
  const stripes = [0, 1, 2, 3];
  return (
    <group>
      {/* 돌 받침 */}
      <mesh position-y={0.25} castShadow receiveShadow>
        <cylinderGeometry args={[1.25, 1.35, 0.5, 10]} />
        <LowPolyMaterial color={palette.stoneDark} />
      </mesh>
      {/* 흰색·빨간색 줄무늬 탑 (아래가 넓고 위가 좁다) */}
      {stripes.map((i) => {
        const h = 1.1;
        const bottom = 0.95 - i * 0.1;
        return (
          <mesh key={i} position-y={0.5 + h * i + h / 2} castShadow receiveShadow>
            <cylinderGeometry args={[bottom - 0.1, bottom, h, 10]} />
            <LowPolyMaterial color={i % 2 === 0 ? '#fff8ee' : '#ef8a7d'} />
          </mesh>
        );
      })}
      {/* 난간 발판 */}
      <mesh position-y={4.98} castShadow>
        <cylinderGeometry args={[0.95, 0.95, 0.16, 10]} />
        <LowPolyMaterial color={palette.metal} />
      </mesh>
      {/* 등불 */}
      <mesh position-y={5.45} material={glowMaterial(palette.lampGlow, 0.5, LAMP_NIGHT, 3.2)}>
        <cylinderGeometry args={[0.42, 0.42, 0.8, 8]} />
      </mesh>
      <sprite position-y={5.45} scale={[4.2, 4.2, 1]} material={lampHaloMaterial()} renderOrder={5} />
      {/* 지붕 */}
      <mesh position-y={6.15} castShadow>
        <coneGeometry args={[0.7, 0.65, 8]} />
        <LowPolyMaterial color="#ef8a7d" />
      </mesh>
      <mesh position-y={6.55}>
        <sphereGeometry args={[0.1, 6, 4]} />
        <LowPolyMaterial color={palette.metal} />
      </mesh>
      {/* 문: 등대 정면(+z)은 바다를 보고, 문은 섬 쪽(뒤, -z)에 낸다 */}
      <mesh position={[0, 0.95, -0.88]} castShadow>
        <boxGeometry args={[0.5, 0.9, 0.12]} />
        <LowPolyMaterial color={palette.woodDark} />
      </mesh>
    </group>
  );
}

/**
 * 업데이트 18: 마을 게시판 — 두 기둥 + 코르크판 + 작은 지붕. 정면(+z)이 광장 가운데를 본다.
 * 판 위의 알록달록한 쪽지는 실제 쪽지 수에 맞춰 따로 그린다 (NoticeBoardNotes — 여기는 한 번만 합쳐 그리는 부분).
 */
function NoticeBoard() {
  return (
    <group>
      {[-0.72, 0.72].map((x) => (
        <mesh key={x} position={[x, 0.95, 0]} castShadow>
          <boxGeometry args={[0.12, 1.9, 0.12]} />
          <LowPolyMaterial color={palette.woodDark} />
        </mesh>
      ))}
      {/* 나무 테두리 + 코르크판 */}
      <mesh position={[0, 1.3, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.5, 0.95, 0.1]} />
        <LowPolyMaterial color={palette.wood} />
      </mesh>
      <mesh position={[0, 1.3, 0.055]}>
        <boxGeometry args={[1.36, 0.82, 0.02]} />
        <LowPolyMaterial color="#d9b07a" />
      </mesh>
      {/* 지붕 */}
      <mesh position={[0, 1.94, 0]} rotation-z={Math.PI / 2} castShadow>
        <cylinderGeometry args={[0.2, 0.2, 1.75, 3]} />
        <LowPolyMaterial color="#c9705e" />
      </mesh>
      {/* 앞의 작은 이름판 */}
      <mesh position={[0, 0.7, 0.07]} castShadow>
        <boxGeometry args={[0.7, 0.16, 0.05]} />
        <LowPolyMaterial color={palette.woodLight} />
      </mesh>
    </group>
  );
}

/** 정면(+z, 광장 중심 쪽)을 보고 앉는 벤치 */
function Bench() {
  return (
    <group>
      {[-0.1, 0.12].map((z, i) => (
        <mesh key={i} position={[0, 0.45, z]} castShadow receiveShadow>
          <boxGeometry args={[1.6, 0.08, 0.2]} />
          <LowPolyMaterial color={palette.wood} />
        </mesh>
      ))}
      <mesh position={[0, 0.8, -0.25]} rotation-x={-0.15} castShadow>
        <boxGeometry args={[1.6, 0.3, 0.07]} />
        <LowPolyMaterial color={palette.wood} />
      </mesh>
      {[-0.65, 0.65].map((x) => (
        <group key={x} position-x={x}>
          <mesh position={[0, 0.22, 0]} castShadow>
            <boxGeometry args={[0.1, 0.44, 0.42]} />
            <LowPolyMaterial color={palette.woodDark} />
          </mesh>
          <mesh position={[0, 0.62, -0.22]} castShadow>
            <boxGeometry args={[0.08, 0.5, 0.08]} />
            <LowPolyMaterial color={palette.woodDark} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Lamp() {
  return (
    <group>
      <mesh position-y={0.08} castShadow>
        <cylinderGeometry args={[0.22, 0.26, 0.16, 8]} />
        <LowPolyMaterial color={palette.metal} />
      </mesh>
      <mesh position-y={1.2} castShadow>
        <cylinderGeometry args={[0.06, 0.08, 2.2, 6]} />
        <LowPolyMaterial color={palette.metal} />
      </mesh>
      {/* 업데이트 7-A: 밤이 되면 전구가 환해지고, 빛무리와 땅에 비친 불빛이 생긴다 */}
      <mesh position-y={2.42} material={glowMaterial(palette.lampGlow, 0.6, LAMP_NIGHT, 2.6)}>
        <icosahedronGeometry args={[0.24, 1]} />
      </mesh>
      <sprite position-y={2.42} scale={[2.2, 2.2, 1]} material={lampHaloMaterial()} renderOrder={5} />
      <mesh position-y={0.06} rotation-x={-Math.PI / 2} material={lampPoolMaterial()} renderOrder={1}>
        <circleGeometry args={[3.2, 24]} />
      </mesh>
      <mesh position-y={2.7} castShadow>
        <coneGeometry args={[0.3, 0.25, 6]} />
        <LowPolyMaterial color={palette.metal} />
      </mesh>
    </group>
  );
}

function Signpost() {
  return (
    <group>
      <mesh position-y={0.7} castShadow>
        <cylinderGeometry args={[0.07, 0.09, 1.4, 6]} />
        <LowPolyMaterial color={palette.woodDark} />
      </mesh>
      <mesh position={[0.25, 1.2, 0.05]} castShadow>
        <boxGeometry args={[0.8, 0.3, 0.07]} />
        <LowPolyMaterial color={palette.woodLight} />
      </mesh>
      <mesh position={[0.7, 1.2, 0.05]} rotation-z={-Math.PI / 2} castShadow>
        <coneGeometry args={[0.15, 0.18, 3]} />
        <LowPolyMaterial color={palette.woodLight} />
      </mesh>
      <mesh position={[-0.15, 0.85, 0.05]} castShadow>
        <boxGeometry args={[0.6, 0.24, 0.07]} />
        <LowPolyMaterial color={palette.wood} />
      </mesh>
    </group>
  );
}

function Mailbox() {
  return (
    <group>
      <mesh position-y={0.45} castShadow>
        <boxGeometry args={[0.1, 0.9, 0.1]} />
        <LowPolyMaterial color={palette.woodDark} />
      </mesh>
      <mesh position-y={1.0} castShadow>
        <boxGeometry args={[0.36, 0.3, 0.5]} />
        <LowPolyMaterial color="#ff9fa0" />
      </mesh>
      <mesh position-y={1.15} rotation-x={Math.PI / 2} castShadow>
        <cylinderGeometry args={[0.18, 0.18, 0.5, 10, 1, false, Math.PI / 2, Math.PI]} />
        <LowPolyMaterial color="#ff9fa0" />
      </mesh>
      <mesh position={[0.2, 1.2, -0.1]} castShadow>
        <boxGeometry args={[0.03, 0.25, 0.12]} />
        <LowPolyMaterial color={palette.flower[1]} />
      </mesh>
    </group>
  );
}

function LogSeat() {
  return (
    <group>
      <mesh position-y={0.28} rotation-z={Math.PI / 2} castShadow receiveShadow>
        <cylinderGeometry args={[0.28, 0.3, 1.7, 8]} />
        <LowPolyMaterial color={palette.wood} />
      </mesh>
      {[-0.86, 0.86].map((x) => (
        <mesh key={x} position={[x, 0.28, 0]} rotation-z={Math.PI / 2}>
          <cylinderGeometry args={[0.24, 0.24, 0.02, 8]} />
          <LowPolyMaterial color={palette.woodLight} />
        </mesh>
      ))}
    </group>
  );
}
