import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import { useUiStore } from '../store/uiStore';

/** 3D 장면이 실제로 몇 프레임 그려졌으면 "준비됨"으로 알린다 (셰이더 준비 등 첫 프레임은 느리므로 몇 장 기다림) */
export function SceneReady() {
  const frames = useRef(0);
  useFrame(() => {
    if (frames.current > 3) return;
    frames.current++;
    if (frames.current === 3) useUiStore.getState().setSceneReady(true);
  });
  return null;
}
