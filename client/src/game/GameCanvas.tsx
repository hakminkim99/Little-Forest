import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import { palette } from './theme/palette';
import { Lighting } from './environment/Lighting';
import { Clouds, Moon, SkyDome, Stars } from './environment/Sky';
import { DayNightDriver } from './environment/DayNightDriver';
import { HOUSE_STYLES, World } from './world/World';
import { HouseInterior, INTERIOR_BACKDROP } from './world/interior/HouseInterior';
import { roomMaskFor, showsBalconyView } from './world/interior/balconyViewModel';
import { HomeEditPreview } from './homeEdit/HomeEditPreview';
import { useHiddenFurnitureId } from './homeEdit/homeEditStore';
import { PlacedDecorations } from './world/props/PlacedDecorations';
import { EventDecor } from './world/props/EventDecor';
import { CameraRig } from './camera/CameraRig';
import { LocalPlayer } from './player/LocalPlayer';
import { RemotePlayers } from './player/RemotePlayers';
import { Pets } from './pets/Pets';
import { TreasureSparkle } from './pets/TreasureSparkle';
import { Villagers } from './villagers/Villagers';
import { ColliderDebug } from './debug/ColliderDebug';
import { PerfProbe } from './debug/PerfProbe';
import { AdaptiveQuality } from './quality/AdaptiveQuality';
import { buildQualityLevels, loadSavedQuality, smoothLevel, startAntialias, startLevelFor, useQualityStore } from './quality/qualityLevels';
import { loadQualityMode } from './quality/qualityModeStore';
import { Bloom } from './environment/Bloom';
import { SceneReady } from './SceneReady';
import { useUiStore } from '../store/uiStore';
import { useCurrentInterior } from './space/useCurrentInterior';
import { HomeGate } from './world/places/HomeGate';
import { MineCave } from './world/mine/MineCave';
import { DeepMineCave } from './world/mine/DeepMineCave';
import { ShopInteriorProps, ShopKeeperSign } from './world/places/ShopProps';
import { MineEntrance } from './world/mine/MineEntrance';
import { AdventureForest } from './world/adventure/AdventureForest';
import { CrystalCave } from './world/cave/CrystalCave';
import { AdventureGate } from './world/adventure/AdventureGate';
import { HidePavilion } from './world/places/HidePavilion';
import { HideSeekForest } from './world/hideseek/HideSeekForest';
import { ForestDuri } from './world/hideseek/ForestDuri';
import { Smithy } from './world/places/Smithy';
import { Kitchen } from './world/places/Kitchen';
import { Weather } from './environment/Weather';
import { Bugs } from './bugs/Bugs';
import { Monsters } from './monsters/Monsters';
import { CombatEffects } from './combat/CombatEffects';
import { SHOP_SPACE, isHomeSpace, type AvatarAppearance } from '@little-forest/shared';
import { useEffect, useState } from 'react';
import { useThree } from '@react-three/fiber';
import { registerPhotoRenderer } from '../photo/photoCapture';

/**
 * 3D 장면 조립. 부모 요소 크기를 그대로 채우며, 창 크기가 바뀌면 R3F 가 자동으로 캔버스·카메라 비율을 맞춘다.
 * 다른 플레이어(<RemotePlayers />)는 게임 서버에서 받은 상태로 그린다.
 */
export function GameCanvas({ appearance }: { appearance: AvatarAppearance }) {
  const showColliders = useUiStore((s) => s.showColliders);
  // 내가 있는 공간 (서버가 정함). 집 안이면 마을을 숨기고(다시 만들지 않음) 그 집의 실내를 그린다
  // 개인 집(개인 집 시스템 3단계)은 서버가 검증한 내 집 배치로 만든 실내
  const { space, interior, indoors, mine, adventure, hide, cave, deepMine } = useCurrentInterior();
  const scenic = showsBalconyView(interior);
  const editingId = useHiddenFurnitureId();
  // 업데이트 16: 빛 번짐은 화질 효과 세기가 가장 높을 때만
  const fx = useQualityStore((s) => s.fx);
  const hiddenFurnitureId = interior && isHomeSpace(interior.id) ? editingId : null;
  // 업데이트 11: 지난번 접속에서 저장한 화질로 시작 (안티에일리어싱은 캔버스를 만들 때 한 번만 정할 수 있다)
  // 업데이트 25-D: 휴대폰은 휴대폰 단계표, 저장한 단계보다 한 단계 위에서, 화질 설정(선명하게·부드럽게)을 따라
  const [start] = useState(() => {
    const saved = loadSavedQuality();
    const now = Date.now();
    const mode = loadQualityMode();
    const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const levels = buildQualityLevels(window.devicePixelRatio || 1, { touch });
    const auto = startLevelFor(saved, now, levels.length);
    const level = mode === 'sharp' ? 0 : mode === 'smooth' ? Math.max(auto, smoothLevel(levels)) : auto;
    return { levels, level, dpr: levels[level].dpr, antialias: startAntialias(saved, mode, now) };
  });

  return (
    <Canvas
      shadows={{ type: THREE.PCFShadowMap }}
      dpr={start.dpr}
      camera={{ fov: 45, near: 0.1, far: 500, position: [10, 20, 30] }}
      gl={{ antialias: start.antialias, toneMapping: THREE.NeutralToneMapping }}
      onCreated={({ gl }) => gl.setClearColor(palette.skyHorizon)}
    >
      {/* 업데이트 23-A: 발코니 집은 바깥처럼 하늘색 배경(DayNightDriver 의 clearColor) + 안개 */}
      {indoors && !scenic ? (
        <color attach="background" args={[mine || deepMine ? palette.mineHole : adventure ? palette.advSky : cave ? palette.cave.sky : hide ? palette.hide.sky : INTERIOR_BACKDROP]} />
      ) : (
        <fog attach="fog" args={[palette.fog, 70, 170]} />
      )}
      {/* 하늘 (반지름 300 의 공이라 집 안 자리에서도 그대로 둘러싼다) — 마을과 발코니 집에서 */}
      <group visible={!indoors || scenic}>
        <SkyDome />
        {/* 업데이트 7-A: 밤하늘 (낮에는 숨어 있음) */}
        <Stars />
        <Moon />
        <Clouds />
      </group>
      <group visible={!indoors}>
        <World />
        <HomeGate />
        <MineEntrance />
        {/* 업데이트 8-3A: 모험의 숲 입구 아치 */}
        <AdventureGate />
        {/* 업데이트 20-C: 숨바꼭질 정자 */}
        <HidePavilion />
        {/* 업데이트 8-3C: 뚝딱의 야외 대장간 */}
        <Smithy />
        {/* 업데이트 10: 모닥불 부엌 */}
        <Kitchen />
        {/* 업데이트 25-C: 작은 상점 앞 안내판 (포근이는 가게 안) */}
        <ShopKeeperSign />
        {/* 업데이트 21-B: 마을 이벤트가 열려 있는 동안 광장 가장자리 깃발·꽃 */}
        <EventDecor />
      </group>
      {/* 업데이트 10: 비·눈 (마을·모험의 숲에서만, 숲의 시계로 정한 날씨) */}
      <Weather roomMask={scenic && interior ? roomMaskFor(interior.origin) : null} />
      {/* 업데이트 7-A: 아침·낮·밤 (조명·하늘·안개·밤 불빛을 시간대에 맞춤) */}
      <DayNightDriver />
      {!indoors && <Lighting />}
      {!indoors && <PlacedDecorations />}
      {/* key 에 revision: 개인 집 배치가 바뀌면 새로 그린다 (StaticMerge 는 처음 그릴 때 한 번만 합치므로) */}
      {interior && (
        <HouseInterior
          key={`${interior.id}:${interior.revision ?? 0}:${interior.balcony ? 'b' : ''}`}
          interior={interior}
          style={HOUSE_STYLES[interior.styleId ?? interior.id] ?? HOUSE_STYLES['house-sky']}
          hiddenFurnitureId={hiddenFurnitureId}
        />
      )}
      {/* 업데이트 25-C: 포근이네 상점 안 소품 (계산대·상자·옷걸이·조명) */}
      {interior?.id === SHOP_SPACE && <ShopInteriorProps />}
      {/* 업데이트 3-A: 광산 동굴 (광산 안에 있을 때만) */}
      {mine && <MineCave />}
      {/* 업데이트 24-B: 깊은 광산 (그 안에 있을 때만) */}
      {deepMine && <DeepMineCave />}
      {/* 업데이트 8-3A: 모험의 숲과 몬스터 (숲 안에 있을 때만) */}
      {adventure && <AdventureForest />}
      {/* 업데이트 20-C: 숨바꼭질 숲 (숲 안에 있을 때만) + 두리가 술래일 때의 두리 */}
      {hide && <HideSeekForest />}
      {hide && <ForestDuri />}
      {/* 업데이트 23-C: 수정 동굴 (동굴 안에 있을 때만) */}
      {cave && <CrystalCave />}
      {(adventure || cave) && <Monsters />}
      {/* 업데이트 22-C: 마을 곤충 (마을에 있을 때만 — 서버도 마을 공간 사람에게만 보낸다) */}
      {!indoors && <Bugs />}
      {/* 업데이트 8-3B: 데미지 숫자·🪙·"퐁!" 팝업 */}
      {(adventure || cave) && <CombatEffects />}
      {/* 개인 집 4-4단계: 꾸미기 미리 보기 (내 집 안에서 편집 중일 때만) */}
      {interior && isHomeSpace(interior.id) && <HomeEditPreview interior={interior} />}
      {/* 순서 중요: 캐릭터가 먼저 움직이고 카메라가 같은 프레임에 따라간다 */}
      <LocalPlayer appearance={appearance} />
      <RemotePlayers />
      {/* 업데이트 6-1B: 데리고 다니는 반려동물 (주인보다 뒤에: 같은 프레임의 주인 위치를 따라간다) */}
      <Pets />
      {/* 업데이트 19-B: 반려동물이 찾은 보물 ✨ */}
      <TreasureSparkle />
      {/* 주민은 자기 공간에만 (마을 주민은 마을, 업데이트 25-C 포근이는 상점 안) */}
      <Villagers space={space} />
      <CameraRig />
      {showColliders && <ColliderDebug />}
      <AdaptiveQuality levels={start.levels} startLevel={start.level} antialias={start.antialias} />
      {fx >= 2 && <Bloom antialias={start.antialias} />}
      <SceneReady />
      {/* 업데이트 18: 사진 찍기 모드가 화면을 복사할 수 있게 */}
      <PhotoBridge />
      {import.meta.env.DEV && <PerfProbe />}
    </Canvas>
  );
}

/** 업데이트 18: 사진 찍기 모드에 렌더러를 알려 준다 */
function PhotoBridge() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    registerPhotoRenderer(gl);
    return () => registerPhotoRenderer(null);
  }, [gl]);
  return null;
}
