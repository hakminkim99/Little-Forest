import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { palette } from '../theme/palette';
import { POPUP_SECONDS, SLAM_FADE_MS, SLAM_MAX, popups, removeExpiredPopups, removeExpiredSlams, slams, type Popup, type PopupKind } from './combatFx';

/**
 * 업데이트 8-3B: 전투 숫자 팝업 (몬스터에게 준 데미지, 내가 받은 데미지, 🪙 +n, "퐁!" 연기).
 * 팝업 목록은 combatFx 의 모듈 변수 (React 상태 아님). 정해진 수의 스프라이트를 돌려 쓰고, 글자 그림은 한 번 만들어 둔다.
 * 모험의 숲 안에서만 그려진다 (GameCanvas).
 */
const POOL = 24;
/** 화면 높이 대비 크기 (거리와 상관없이 읽기 쉽게) */
const SIZE: Record<PopupKind, number> = { damage: 0.05, hurt: 0.05, coin: 0.055, poof: 0.085, heal: 0.055, mana: 0.055 };
const RISE: Record<PopupKind, number> = { damage: 0.9, hurt: 0.7, coin: 0.8, poof: 0.35, heal: 0.8, mana: 0.8 };

export function CombatEffects() {
  const textures = useMemo(() => new Map<string, THREE.CanvasTexture>(), []);
  useEffect(() => () => textures.forEach((t) => t.dispose()), [textures]);
  const sprites = useRef<(THREE.Sprite | null)[]>([]);

  useFrame(() => {
    const now = performance.now();
    removeExpiredPopups(now);
    const list = popups.slice(-POOL);
    for (let i = 0; i < POOL; i++) {
      const s = sprites.current[i];
      if (!s) continue;
      const p = list[i];
      if (!p) {
        s.visible = false;
        continue;
      }
      const mat = s.material as THREE.SpriteMaterial;
      const tex = textureFor(textures, p);
      if (mat.map !== tex) {
        mat.map = tex;
        mat.needsUpdate = true;
      }
      const life = POPUP_SECONDS[p.kind];
      const t = Math.min(1, (now - p.at) / 1000 / life);
      // 톡 튀어나왔다가 위로 떠오르며 흐려진다
      const pop = t < 0.15 ? 0.6 + (t / 0.15) * 0.6 : 1.2 - Math.min(0.2, (t - 0.15) * 0.8);
      const aspect = tex.image ? (tex.image as HTMLCanvasElement).width / (tex.image as HTMLCanvasElement).height : 2;
      const size = SIZE[p.kind] * pop;
      s.scale.set(size * aspect, size, 1);
      s.position.set(p.x, p.y + RISE[p.kind] * Math.sqrt(t), p.z);
      mat.opacity = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
      s.visible = true;
    }
  });

  return (
    <group>
      <SlamRings />
      {Array.from({ length: POOL }, (_, i) => (
        <sprite
          key={i}
          ref={(el) => {
            sprites.current[i] = el;
          }}
          visible={false}
          renderOrder={30}
        >
          <spriteMaterial sizeAttenuation={false} depthTest={false} depthWrite={false} transparent />
        </sprite>
      ))}
    </group>
  );
}

function textureFor(cache: Map<string, THREE.CanvasTexture>, p: Popup): THREE.CanvasTexture {
  const key = `${p.kind}|${p.text}`;
  let tex = cache.get(key);
  if (!tex) {
    tex = draw(p.kind, p.text);
    cache.set(key, tex);
  }
  return tex;
}

const COLOR: Record<PopupKind, string> = {
  damage: palette.combat.damage,
  hurt: palette.combat.hurt,
  coin: palette.combat.coin,
  heal: palette.combat.heal,
  mana: palette.combat.mana,
  poof: palette.combat.poof,
};

function draw(kind: PopupKind, text: string): THREE.CanvasTexture {
  const h = 96;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = `900 ${kind === 'poof' ? 44 : 56}px 'Pretendard', 'Apple SD Gothic Neo', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif`;
  ctx.font = font;
  const w = Math.max(h, Math.ceil(ctx.measureText(text).width) + 36);
  canvas.width = w;
  canvas.height = h;
  if (kind === 'poof') {
    // 몽글몽글 하얀 연기 구름
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (const [cx, cy, r] of [
      [0.3, 0.55, 0.3],
      [0.5, 0.4, 0.34],
      [0.7, 0.55, 0.3],
      [0.5, 0.65, 0.3],
    ] as const) {
      ctx.beginPath();
      ctx.arc(cx * w, cy * h, r * h, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 10;
  ctx.strokeStyle = kind === 'poof' ? '#9fb7c9' : 'rgba(59,53,50,0.9)';
  ctx.strokeText(text, w / 2, h / 2 + 2);
  ctx.fillStyle = COLOR[kind];
  ctx.fillText(text, w / 2, h / 2 + 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** 업데이트 23-C: 수정 비(원 여러 개)도 보이게 (combatFx 의 SLAM_MAX 와 같게) */
const SLAM_POOL = SLAM_MAX;

/**
 * 업데이트 17: 보스 땅 쿵 경고 — 바닥에 빨간 원이 windup 동안 안에서부터 차오르고, 쿵! 순간 번쩍 사라진다.
 * 원 밖으로 나가면 맞지 않는다 (판정은 서버).
 */
function SlamRings() {
  const fills = useRef<(THREE.Mesh | null)[]>([]);
  const rings = useRef<(THREE.Mesh | null)[]>([]);
  useFrame(() => {
    const now = performance.now();
    removeExpiredSlams(now);
    const list = slams.slice(-SLAM_POOL);
    for (let i = 0; i < SLAM_POOL; i++) {
      const fill = fills.current[i];
      const ring = rings.current[i];
      if (!fill || !ring) continue;
      const s = list[i];
      if (!s) {
        fill.visible = ring.visible = false;
        continue;
      }
      const t = now - s.at;
      const grow = Math.min(1, t / s.windupMs);
      const after = Math.max(0, t - s.windupMs) / SLAM_FADE_MS;
      fill.visible = ring.visible = true;
      fill.position.set(s.x, 0.04, s.z);
      ring.position.set(s.x, 0.05, s.z);
      fill.scale.setScalar(Math.max(0.001, s.radius * grow));
      ring.scale.setScalar(s.radius);
      (fill.material as THREE.MeshBasicMaterial).opacity = after > 0 ? 0.6 * (1 - after) : 0.18 + grow * 0.25;
      (ring.material as THREE.MeshBasicMaterial).opacity = after > 0 ? 1 - after : 0.85;
    }
  });
  return (
    <>
      {Array.from({ length: SLAM_POOL }, (_, i) => (
        <group key={i}>
          <mesh
            ref={(el) => {
              fills.current[i] = el;
            }}
            rotation-x={-Math.PI / 2}
            visible={false}
            renderOrder={5}
          >
            <circleGeometry args={[1, 32]} />
            <meshBasicMaterial color={palette.monster.slam} transparent opacity={0.3} depthWrite={false} />
          </mesh>
          <mesh
            ref={(el) => {
              rings.current[i] = el;
            }}
            rotation-x={-Math.PI / 2}
            visible={false}
            renderOrder={6}
          >
            <ringGeometry args={[0.93, 1, 40]} />
            <meshBasicMaterial color={palette.monster.slam} transparent opacity={0.85} depthWrite={false} />
          </mesh>
        </group>
      ))}
    </>
  );
}
