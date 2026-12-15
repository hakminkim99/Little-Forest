import * as THREE from 'three';

/**
 * 업데이트 16: 반짝이는 물결 (바다·개울·연못).
 * 물 재질의 셰이더에 잔물결 무늬와 햇빛(밤에는 달빛) 반짝임을 더한다. 계산은 모두 그래픽 카드에서 하고,
 * 재질·물체는 그대로라 추가 그리기 호출이 없다. 세기는 DayNightDriver 가 시간대·날씨·화질에 맞춰 정한다.
 *  - 반짝임 점이 빛 번짐(블룸)과 만나면 물 위에서 빛이 살짝 번진다.
 *  - 카메라에서 먼 물은 반짝임을 줄여 자글거리지 않게 한다.
 */
export const waterUniforms = {
  uWaterTime: { value: 0 },
  /** 0 = 반짝임 끄기 (가장 가벼운 화질), 1 = 맑은 낮 */
  uSparkle: { value: 1 },
  uSparkleColor: { value: new THREE.Color('#fff6dc') },
};

export const WATER_CACHE_KEY = 'water-sparkle';

export function injectWaterSparkle(shader: THREE.WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, waterUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWaterPos;')
    .replace('#include <project_vertex>', '#include <project_vertex>\n  vWaterPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWaterPos;\nuniform float uWaterTime;\nuniform float uSparkle;\nuniform vec3 uSparkleColor;')
    .replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `#include <emissivemap_fragment>
      {
        vec2 wp = vWaterPos.xz;
        float t = uWaterTime;
        float n1 = sin(wp.x * 1.9 + t * 1.5) * sin(wp.y * 1.6 - t * 1.2);
        float n2 = sin((wp.x + wp.y) * 3.1 - t * 1.9) * sin((wp.x - wp.y) * 2.6 + t * 1.1);
        float ripple = n1 * 0.55 + n2 * 0.45;
        float fade = 1.0 - smoothstep(25.0, 70.0, distance(vWaterPos, cameraPosition));
        // 잔물결: 밝고 어두운 물빛 띠
        diffuseColor.rgb *= 1.0 + ripple * 0.07 * uSparkle;
        // 반짝임: 더 잘게 일렁이는 물결이 큰 물결 꼭대기와 겹치는 곳에서만 작게 반짝인다
        float fine = sin(wp.x * 7.3 + t * 2.6) * sin(wp.y * 6.1 - t * 2.2 + wp.x * 1.7);
        float glint = smoothstep(0.86, 0.99, fine) * smoothstep(0.1, 0.6, ripple) * fade;
        totalEmissiveRadiance += uSparkleColor * glint * 1.6 * uSparkle;
      }`,
    );
}
