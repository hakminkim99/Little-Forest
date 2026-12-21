import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { isAdventureSpace, isHideSeekSpace } from '@little-forest/shared';
import { SCENIC_GROUND_Y, insideRoom, type RoomMask } from '../world/interior/balconyViewModel';
import { useNetworkStore } from '../../net/networkStore';
import { weatherState } from './seasonLook';

/**
 * 업데이트 10: 비·눈 알갱이. 카메라 둘레의 상자(가로·세로 BOX, 높이 TOP) 안에서만 내리고,
 * 카메라가 움직이면 상자 밖으로 나간 알갱이를 반대쪽으로 옮겨 언제나 내 주변에 내린다.
 * 세기는 seasonLook.weatherState (날씨가 바뀌면 몇 초에 걸쳐 많아지고 적어진다). 마을·모험의 숲에서만 보인다.
 * 업데이트 23-A: 발코니 집(roomMask 가 있을 때)에서도 내린다. 방(지붕 아래) 사각형 안 알갱이는 숨기고, 집 아래 들판까지 떨어진다.
 * 매 프레임 위치 배열만 고치고 React 상태는 쓰지 않는다.
 */
const BOX = 36;
const TOP = 16;
const RAIN_COUNT = 900;
const SNOW_COUNT = 700;
const RAIN_SPEED = 16;
const RAIN_LEN = 0.55;
const SNOW_SPEED = 1.3;

function wrap(v: number, center: number): number {
  const half = BOX / 2;
  return center + ((((v - center + half) % BOX) + BOX) % BOX) - half;
}

function snowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.8)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 숨길 알갱이를 보내는 곳 (화면 밖 아래) */
const HIDDEN_Y = -1000;

export function Weather({ roomMask = null }: { roomMask?: RoomMask | null }) {
  const camera = useThree((s) => s.camera);
  const rainRef = useRef<THREE.LineSegments>(null);
  const snowRef = useRef<THREE.Points>(null);

  const rain = useMemo(() => {
    const drops = new Float32Array(RAIN_COUNT * 3);
    for (let i = 0; i < RAIN_COUNT; i++) {
      drops[i * 3] = (Math.random() - 0.5) * BOX;
      drops[i * 3 + 1] = Math.random() * TOP;
      drops[i * 3 + 2] = (Math.random() - 0.5) * BOX;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAIN_COUNT * 6), 3));
    const material = new THREE.LineBasicMaterial({ color: '#d6e6ff', transparent: true, opacity: 0, depthWrite: false });
    return { drops, geometry, material };
  }, []);

  const snow = useMemo(() => {
    const flakes = new Float32Array(SNOW_COUNT * 3);
    const phase = new Float32Array(SNOW_COUNT);
    for (let i = 0; i < SNOW_COUNT; i++) {
      flakes[i * 3] = (Math.random() - 0.5) * BOX;
      flakes[i * 3 + 1] = Math.random() * TOP;
      flakes[i * 3 + 2] = (Math.random() - 0.5) * BOX;
      phase[i] = Math.random() * Math.PI * 2;
    }
    const geometry = new THREE.BufferGeometry();
    // 그리는 위치는 따로 (방 안 눈송이는 그리는 쪽에서만 숨긴다)
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SNOW_COUNT * 3), 3));
    const material = new THREE.PointsMaterial({ color: '#ffffff', size: 0.16, map: snowTexture(), transparent: true, opacity: 0, depthWrite: false });
    return { flakes, phase, geometry, material };
  }, []);

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const space = useNetworkStore.getState().selfSpace;
    const outdoors = !space || isAdventureSpace(space) || isHideSeekSpace(space) || !!roomMask;
    // 발코니 집: 땅이 방 바닥보다 아래라서 그만큼 아래까지 내린다
    const base = roomMask ? SCENIC_GROUND_Y : 0;
    const r = outdoors ? weatherState.rain : 0;
    const s = outdoors ? weatherState.snow : 0;
    const cx = camera.position.x;
    const cz = camera.position.z;

    // 비: 비스듬한 짧은 선
    const rainOn = r > 0.02;
    if (rainRef.current) rainRef.current.visible = rainOn;
    if (rainOn) {
      rain.material.opacity = 0.5 * r;
      const shown = Math.floor(RAIN_COUNT * r);
      const pos = rain.geometry.attributes.position as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      const d = rain.drops;
      for (let i = 0; i < RAIN_COUNT; i++) {
        let y = d[i * 3 + 1] - RAIN_SPEED * dt;
        if (y < base) y += TOP;
        d[i * 3 + 1] = y;
        const x = (d[i * 3] = wrap(d[i * 3] + 1.2 * dt, cx));
        const z = (d[i * 3 + 2] = wrap(d[i * 3 + 2], cz));
        // 방 안(지붕 아래)에는 내리지 않는다
        if (insideRoom(roomMask, x, z)) y = HIDDEN_Y;
        const o = i * 6;
        arr[o] = x;
        arr[o + 1] = y;
        arr[o + 2] = z;
        arr[o + 3] = x - 0.04 * RAIN_LEN;
        arr[o + 4] = y + RAIN_LEN;
        arr[o + 5] = z;
      }
      pos.needsUpdate = true;
      // 세기만큼만 그린다 (나머지는 계속 내려오고 있다가 세기가 오르면 나타남)
      rain.geometry.setDrawRange(0, shown * 2);
    }

    // 눈: 살랑살랑 흔들리며 천천히
    const snowOn = s > 0.02;
    if (snowRef.current) snowRef.current.visible = snowOn;
    if (snowOn) {
      snow.material.opacity = 0.95 * s;
      const t = clock.elapsedTime;
      const f = snow.flakes;
      const snowPos = snow.geometry.attributes.position as THREE.BufferAttribute;
      const out = snowPos.array as Float32Array;
      const shown = Math.floor(SNOW_COUNT * s);
      for (let i = 0; i < SNOW_COUNT; i++) {
        let y = f[i * 3 + 1] - SNOW_SPEED * dt * (0.7 + (i % 5) * 0.12);
        if (y < base) y += TOP;
        f[i * 3 + 1] = y;
        const p = snow.phase[i];
        const x = (f[i * 3] = wrap(f[i * 3] + Math.sin(t * 0.8 + p) * 0.4 * dt, cx));
        const z = (f[i * 3 + 2] = wrap(f[i * 3 + 2] + Math.cos(t * 0.6 + p) * 0.3 * dt, cz));
        out[i * 3] = x;
        out[i * 3 + 1] = insideRoom(roomMask, x, z) ? HIDDEN_Y : y;
        out[i * 3 + 2] = z;
      }
      snowPos.needsUpdate = true;
      snow.geometry.setDrawRange(0, shown);
    }
  });

  return (
    <group>
      <lineSegments ref={rainRef} geometry={rain.geometry} material={rain.material} frustumCulled={false} renderOrder={5} visible={false} />
      <points ref={snowRef} geometry={snow.geometry} material={snow.material} frustumCulled={false} renderOrder={5} visible={false} />
    </group>
  );
}
