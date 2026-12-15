import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { sceneLook } from './dayNight';

/**
 * 업데이트 16: 부드러운 빛 번짐 (블룸).
 * 밝은 곳(가로등·창문·노을 하늘·반딧불이·물결 반짝임)에서 빛이 살짝 번진다. 세기는 시간대를 따른다 (밤에 더 강하게).
 *
 * - three.js 에 들어 있는 효과만 쓴다 (추가 비용·라이브러리 없음).
 * - 화질 단계의 효과 세기(fx)가 2 일 때만 GameCanvas 가 이 컴포넌트를 넣는다. 빠지면 원래대로 바로 그린다.
 * - 이 컴포넌트가 있는 동안에는 R3F 대신 여기서 화면을 그린다 (useFrame 우선순위 1).
 * - 화면 밖 그림(렌더 타깃)에는 캔버스의 계단 현상 줄이기가 안 먹혀서, 켜져 있던 기기는 타깃에서 따로 4배 샘플링한다.
 */
/**
 * 밝기 1 을 넘는 곳만 번진다. 이름표·말풍선처럼 조명을 받지 않는 흰색(밝기 정확히 1)은 번지지 않고,
 * 가로등·창문(밤에 밝기 1.5~3)·반딧불이·물결 반짝임·해 둘레 하늘·한낮 햇빛을 정면으로 받은 흰 벽만 번진다.
 */
const THRESHOLD = 1.0;
const RADIUS = 0.55;

export function Bloom({ antialias }: { antialias: boolean }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);

  const { composer, bloom } = useMemo(() => {
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: antialias ? 4 : 0 });
    const composer = new EffectComposer(gl, target);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), sceneLook.bloom, RADIUS, THRESHOLD);
    composer.addPass(bloom);
    // 색 공간 바꾸기·톤 매핑 (원래 캔버스가 하던 마지막 단계)
    composer.addPass(new OutputPass());
    return { composer, bloom };
  }, [gl, scene, camera, antialias]);

  useEffect(() => {
    composer.setPixelRatio(dpr);
    composer.setSize(size.width, size.height);
  }, [composer, dpr, size.width, size.height]);

  useEffect(
    () => () => {
      composer.dispose();
      bloom.dispose();
    },
    [composer, bloom],
  );

  useFrame((_, dt) => {
    bloom.strength = sceneLook.bloom;
    composer.render(dt);
  }, 1);

  return null;
}
