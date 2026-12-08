import { useFrame, useThree } from '@react-three/fiber';
import { useRef } from 'react';

/**
 * [개발 모드 전용] 성능 측정값을 window.__lfPerf 에 남긴다 (브라우저 테스트용).
 * - drawCalls·triangles: 마지막 프레임의 그리기 호출 수와 삼각형 수
 * - fps: 최근 1초 평균, worstMs: 최근 1초 중 가장 느린 프레임
 */
export function PerfProbe() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  Object.assign(window as object, { __lfScene: scene, __lfGl: gl, __lfCamera: camera });
  const acc = useRef({ frames: 0, time: 0, worst: 0 });
  useFrame((_, dt) => {
    const a = acc.current;
    a.frames++;
    a.time += dt;
    a.worst = Math.max(a.worst, dt);
    if (a.time >= 1) {
      (window as unknown as { __lfPerf?: object }).__lfPerf = {
        fps: Math.round(a.frames / a.time),
        worstMs: Math.round(a.worst * 1000),
        drawCalls: gl.info.render.calls,
        triangles: gl.info.render.triangles,
        geometries: gl.info.memory.geometries,
        textures: gl.info.memory.textures,
        programs: gl.info.programs?.length ?? 0,
        dpr: gl.getPixelRatio(),
      };
      a.frames = 0;
      a.time = 0;
      a.worst = 0;
    }
  });
  return null;
}
