import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import { BALCONY, INTERIOR_OPENINGS, INTERIOR_ROOM, alongWall, isHomeSpace, type HouseInterior as Interior, type InteriorWall } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { Window, type HouseStyle } from '../places/House';
import { StaticMerge } from '../StaticMerge';
import { FurnitureSet } from './furniture/Furniture';
import { useWallFade } from './wallFade';
import { SilverCoins } from './SilverCoins';
import { Balcony, GlassDoor } from './Balcony';
import { BalconyView } from './BalconyView';
import { showsBalconyView } from './balconyViewModel';
import { applyShadowSize, useQualityStore } from '../../quality/qualityLevels';

/**
 * 집 내부 (업데이트: 집 입장·퇴장 → 집 내부 가구).
 * 크기·벽·문·창문·가구 위치는 shared/world/interior.ts 가 정하고(서버 충돌과 같은 값), 여기서는 그리기만 한다.
 * - 나무 바닥, 네 벽, 현관문, 창문, 따뜻한 조명, 벽 장식, 집마다 다른 가구 (furniture/)
 * - 천장·지붕은 그리지 않는다 (위에서 내려다보는 카메라가 가리지 않도록)
 * - 카메라가 벽 바깥으로 나가면 그 벽(과 벽에 붙은 키 큰 가구)을 반투명하게 → 벽 너머의 캐릭터가 가려지지 않는다
 * 방 로컬 좌표: 현관문 = +z 쪽 벽.
 */

const { width: W, depth: D, wallHeight: H, wallThickness: T, doorWidth: DOOR_W } = INTERIOR_ROOM;
const PLANKS = 12;
/** 방 바깥 바닥 (빈 공간처럼 보이지 않게 하는 어두운 흙색) */
export const INTERIOR_BACKDROP = '#3b2c25';
/** 벽마다 액자 그림 색 */
const PICTURE_COLORS: Record<InteriorWall, string> = { back: '#9fc98a', front: '#9fc98a', left: '#ffab92', right: '#8ec5f0' };

export function HouseInterior({ interior, style, hiddenFurnitureId = null }: { interior: Interior; style: HouseStyle; hiddenFurnitureId?: string | null }) {
  const { origin } = interior;
  const scenic = showsBalconyView(interior);
  return (
    <group position={[origin.x, 0, origin.z]}>
      <InteriorLighting />
      <StaticMerge>
        <Floor style={style} scenic={scenic} />
        {/* 현관 매트 */}
        <mesh position={[0, 0.015, D / 2 - 0.5]} receiveShadow>
          <boxGeometry args={[1.5, 0.03, 0.7]} />
          <LowPolyMaterial color={palette.woodDark} />
        </mesh>
      </StaticMerge>
      <WindowLight />
      {/* 뒤 벽 (현관 맞은편) */}
      <FadingWall side="back" style={style} glassDoor={isHomeSpace(interior.id) ? (interior.balcony ? 'open' : 'closed') : undefined}>
        <Sconce position={[-1.1, 1.75, T / 2]} />
        <Sconce position={[1.1, 1.75, T / 2]} />
      </FadingWall>
      {/* 앞 벽: 현관문 */}
      <FadingWall side="front" style={style}>
        <Door style={style} />
        <Sconce position={[-1.0, 1.85, T / 2]} />
        <Sconce position={[1.0, 1.85, T / 2]} />
      </FadingWall>
      <FadingWall side="left" style={style} />
      <FadingWall side="right" style={style} />
      {/* 업데이트 20-A: 발코니 (개인 집, 만든 뒤에만) */}
      {interior.balcony && <Balcony interior={interior} />}
      {/* 업데이트 23-A: 발코니 밖 풍경 (언덕 위 2층 집) */}
      {scenic && <BalconyView />}
      {/* 가구 (집마다 다른 배치). 옮기는 중인 가구를 빼면 key 가 바뀌어 다시 합친다 (StaticMerge 는 처음 한 번만 합침) */}
      <FurnitureSet key={hiddenFurnitureId ?? ''} interior={interior} hiddenId={hiddenFurnitureId} />
      {/* 업데이트 1: 은색 동전 (공용 집만 — 좌표가 월드 좌표라 방 이동을 되돌려 그린다) */}
      <group position={[-origin.x, 0, -origin.z]}>
        <SilverCoins interiorId={interior.id} />
      </group>
    </group>
  );
}

/** 창문으로 들어온 햇살: 창문 앞 바닥에 옅은 빛 자국 (그림자·조명 계산 없이 가볍게) */
function WindowLight() {
  const patches = useMemo(
    () =>
      INTERIOR_OPENINGS.filter((o) => o.kind === 'window' && o.wall !== 'front').map((o) => {
        const len = 1.3;
        const inward = o.wall === 'back' ? [0, 1] : o.wall === 'left' ? [1, 0] : [-1, 0];
        const along = o.wall === 'back';
        return {
          key: `${o.wall}${o.x}${o.z}`,
          position: [o.x + (inward[0] * len) / 2, 0.026, o.z + (inward[1] * len) / 2] as [number, number, number],
          size: (along ? [o.width + 0.2, len] : [len, o.width + 0.2]) as [number, number],
        };
      }),
    [],
  );
  return (
    <>
      {patches.map((p) => (
        <mesh key={p.key} position={p.position} rotation-x={-Math.PI / 2} renderOrder={1}>
          <planeGeometry args={p.size} />
          <meshBasicMaterial color="#fff4cf" transparent opacity={0.22} depthWrite={false} />
        </mesh>
      ))}
    </>
  );
}

/** 따뜻한 실내 조명: 은은한 전체 빛 + 방 위의 그림자 빛 + 노란 전등 두 개 */
function InteriorLighting() {
  const target = useMemo(() => new THREE.Object3D(), []);
  // 업데이트 11: 느린 기기면 실내 그림자도 함께 줄인다 (실내는 원래 1024)
  const light = useRef<THREE.DirectionalLight>(null);
  const shadow = useQualityStore((s) => s.shadow);
  useEffect(() => {
    if (light.current) applyShadowSize(light.current, shadow, 1024);
  }, [shadow]);
  return (
    <>
      <hemisphereLight args={['#fff4e2', '#b98a63', 1.05]} />
      <ambientLight intensity={0.25} color="#ffe9cf" />
      <primitive object={target} position={[0, 0, 0]} />
      <directionalLight
        ref={light}
        position={[3, 9, 5]}
        target={target}
        color="#ffe6c4"
        intensity={1.3}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-7}
        shadow-camera-right={7}
        shadow-camera-top={7}
        shadow-camera-bottom={-7}
        shadow-camera-near={1}
        shadow-camera-far={25}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
      />
      <pointLight position={[-2.2, 2.2, -1]} color="#ffcf8a" intensity={6} distance={9} decay={2} />
      <pointLight position={[2.2, 2.2, 1]} color="#ffcf8a" intensity={6} distance={9} decay={2} />
    </>
  );
}

/** 나무 바닥: 결이 다른 널빤지를 번갈아 깔고, 방 바깥은 어두운 흙색 */
/** scenic: 업데이트 23-A — 발코니 집은 방 둘레 어두운 흙 대신 바깥 풍경(BalconyView)을 그린다 */
function Floor({ style, scenic = false }: { style: HouseStyle; scenic?: boolean }) {
  const plankW = W / PLANKS;
  return (
    <group>
      {!scenic && (
        <mesh position={[0, -0.06, 0]} receiveShadow>
          <boxGeometry args={[60, 0.1, 60]} />
          <LowPolyMaterial color={INTERIOR_BACKDROP} />
        </mesh>
      )}
      {/* 벽 아래 돌 기초 (마을의 집과 같은 색) */}
      <mesh position={[0, -0.03, 0]} receiveShadow>
        <boxGeometry args={[W + T * 2 + 0.4, 0.06, D + T * 2 + 0.4]} />
        <LowPolyMaterial color={palette.stoneDark} />
      </mesh>
      {Array.from({ length: PLANKS }, (_, i) => (
        <mesh key={i} position={[-W / 2 + plankW * (i + 0.5), 0, 0]} receiveShadow>
          <boxGeometry args={[plankW - 0.02, 0.02, D]} />
          <LowPolyMaterial color={i % 3 === 0 ? palette.woodLight : i % 3 === 1 ? palette.wood : style.flowerBox} />
        </mesh>
      ))}
    </group>
  );
}

type WallSide = InteriorWall;

/** 벽 하나의 자리: 로컬 원점 = 벽 안쪽 면 가운데 바닥, +z = 방 안쪽 */
const WALL_PLACE: Record<WallSide, { position: [number, number, number]; rotY: number; length: number }> = {
  back: { position: [0, 0, -D / 2 - T / 2], rotY: 0, length: W + T * 2 },
  front: { position: [0, 0, D / 2 + T / 2], rotY: Math.PI, length: W + T * 2 },
  left: { position: [-W / 2 - T / 2, 0, 0], rotY: Math.PI / 2, length: D },
  right: { position: [W / 2 + T / 2, 0, 0], rotY: -Math.PI / 2, length: D },
};

/**
 * 벽 + 벽에 붙은 장식. 카메라가 벽 너머(방 바깥쪽)로 가면 벽 전체를 반투명하게 만든다.
 * 장식(children)은 벽 안쪽 면(z = T/2) 기준으로 놓는다.
 */
function FadingWall({ side, style, children, glassDoor }: { side: WallSide; style: HouseStyle; children?: ReactNode; glassDoor?: 'open' | 'closed' }) {
  const group = useRef<THREE.Group>(null);
  const place = WALL_PLACE[side];
  useWallFade(group, side);
  // 이 벽의 창문·액자 (shared 의 위치 = 가구 배치 검사와 같은 값)
  // 유리문이 있는 뒤 벽에서는 가운데 액자를 그리지 않는다 (문 자리)
  const openings = INTERIOR_OPENINGS.filter((o) => o.wall === side && !(glassDoor && o.kind === 'picture' && Math.abs(o.x) < 0.01));
  const gap = glassDoor === 'open' ? BALCONY.doorWidth / 2 : 0;
  const half = place.length / 2;

  return (
    <group ref={group} position={place.position} rotation-y={place.rotY}>
      {/* 벽 본체 */}
      {gap > 0 ? (
        <>
          {[-1, 1].map((d) => (
            <mesh key={d} position={[(d * (half + gap)) / 2, H / 2, 0]} castShadow receiveShadow>
              <boxGeometry args={[half - gap, H, T]} />
              <LowPolyMaterial color={style.wall} />
            </mesh>
          ))}
          {/* 유리문 위쪽 벽 */}
          <mesh position={[0, (H + 2.05) / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[gap * 2, H - 2.05, T]} />
            <LowPolyMaterial color={style.wall} />
          </mesh>
        </>
      ) : (
        <mesh position={[0, H / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[place.length, H, T]} />
          <LowPolyMaterial color={style.wall} />
        </mesh>
      )}
      {glassDoor && <GlassDoor open={glassDoor === 'open'} trim={style.trim} />}
      {/* 걸레받이와 위쪽 나무 테두리 */}
      <mesh position={[0, 0.09, T / 2 + 0.02]}>
        <boxGeometry args={[place.length - T * 2, 0.18, 0.05]} />
        <LowPolyMaterial color={palette.wood} />
      </mesh>
      <mesh position={[0, H - 0.06, 0]} castShadow>
        <boxGeometry args={[place.length, 0.12, T + 0.1]} />
        <LowPolyMaterial color={palette.woodDark} />
      </mesh>
      {openings.map((o) => (
        <group key={`${o.kind}${o.x}${o.z}`} position={[alongWall(side, o.x, o.z), o.y, T / 2 + 0.01]}>
          {o.kind === 'window' ? (
            <Window style={style} width={o.width} height={o.height} />
          ) : (
            <PictureFrame width={o.width} height={o.height} color={PICTURE_COLORS[side]} />
          )}
        </group>
      ))}
      {children}
    </group>
  );
}

/** 실내 현관문 (바깥 현관문과 같은 모양·색) */
function Door({ style }: { style: HouseStyle }) {
  return (
    <group position={[0, 0, T / 2 + 0.01]}>
      {/* 문틀 */}
      <mesh position={[0, 0.85, 0]}>
        <boxGeometry args={[DOOR_W + 0.2, 1.7, 0.06]} />
        <LowPolyMaterial color={style.trim} />
      </mesh>
      <mesh position={[0, 0.66, 0.04]} castShadow>
        <boxGeometry args={[DOOR_W - 0.12, 1.32, 0.08]} />
        <LowPolyMaterial color={style.door} />
      </mesh>
      <mesh position={[0, 1.32, 0.04]} rotation-x={Math.PI / 2}>
        <cylinderGeometry args={[(DOOR_W - 0.12) / 2, (DOOR_W - 0.12) / 2, 0.08, 12, 1, false, Math.PI / 2, Math.PI]} />
        <LowPolyMaterial color={style.door} />
      </mesh>
      <mesh position={[0.32, 0.7, 0.1]}>
        <sphereGeometry args={[0.055, 8, 6]} />
        <LowPolyMaterial color={palette.lampGlow} emissive={palette.lampGlow} emissiveIntensity={0.4} />
      </mesh>
    </group>
  );
}

/** 벽에 거는 작은 액자 */
function PictureFrame({ width, height, color }: { width: number; height: number; color: string }) {
  return (
    <group>
      <mesh>
        <boxGeometry args={[width, height, 0.05]} />
        <LowPolyMaterial color={palette.woodDark} />
      </mesh>
      <mesh position-z={0.03}>
        <boxGeometry args={[width - 0.18 * (width / 0.8), height - 0.18 * (height / 0.6), 0.02]} />
        <LowPolyMaterial color={color} />
      </mesh>
    </group>
  );
}

/** 벽 등 (따뜻하게 빛나는 작은 등) */
function Sconce({ position }: { position: [number, number, number] }) {
  return (
    <group position={position}>
      <mesh position-z={0.05}>
        <boxGeometry args={[0.12, 0.2, 0.1]} />
        <LowPolyMaterial color={palette.woodDark} />
      </mesh>
      <mesh position={[0, 0.14, 0.14]}>
        <icosahedronGeometry args={[0.1, 0]} />
        <LowPolyMaterial color={palette.lampGlow} emissive={palette.lampGlow} emissiveIntensity={0.9} />
      </mesh>
    </group>
  );
}
