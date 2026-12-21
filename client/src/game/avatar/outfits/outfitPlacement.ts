/**
 * 업데이트 22-A: 옷을 어디에 붙일지 (순수 함수 — 테스트하기 쉽게).
 * 좌표는 PrimitiveAnimal 의 머리 묶음(원점 = 머리 공 가운데, 반지름 약 0.46, 정면 +z) /
 * 몸통 묶음(원점 = 몸통 공 가운데, 반지름 0.34) 기준. 종마다 다른 값은 shared 의 OUTFIT_ANCHORS.
 */
import { OUTFIT_ANCHORS, OUTFIT_SLOTS, getOutfit, isSpecies, type OutfitAnchor, type OutfitSlot, type OutfitState } from '@little-forest/shared';

export interface PartTransform {
  position: [number, number, number];
  rotationX: number;
  scale: number;
}

/** 주민 전용 종은 옷을 입지 않지만, 혹시 오면 토끼 자리를 쓴다 */
export function outfitAnchor(species: string): OutfitAnchor {
  return isSpecies(species) ? OUTFIT_ANCHORS[species] : OUTFIT_ANCHORS.rabbit;
}

/** 모자: 머리 위, 앞으로 조금 기울여 (토끼는 긴 귀 앞쪽 사이로, 귀가 챙을 뚫고 나온다) */
export function hatTransform(species: string): PartTransform {
  const h = outfitAnchor(species).hat;
  return { position: [0, h.y, h.z], rotationX: h.tilt, scale: h.scale };
}

/** 안경: 눈 앞 */
export function glassesTransform(species: string): PartTransform {
  const g = outfitAnchor(species).glasses;
  return { position: [0, g.y, g.z], rotationX: 0, scale: 1 };
}

/** 업데이트 23-A: 날개 자리 (몸통 묶음 기준, 등 가운데) */
export function backTransform(species: string): PartTransform {
  const b = outfitAnchor(species).back;
  return { position: [0, b.y, b.z], rotationX: 0, scale: b.scale };
}

/** 업데이트 23-A: 꼬리 옷 자리 (몸통 묶음 기준, 엉덩이 뒤 — 종마다 있는 꼬리 옆으로 비켜서) */
export function tailOutfitPosition(species: string): [number, number, number] {
  const t = outfitAnchor(species).tail;
  return [t.x, t.y, t.z];
}

/** 귀걸이 두 개 자리 (왼쪽, 오른쪽) */
export function earringPositions(species: string): [number, number, number][] {
  const e = outfitAnchor(species).earring;
  return [
    [-e.x, e.y, 0.04],
    [e.x, e.y, 0.04],
  ];
}

/** 이 옷이 머리 묶음에 붙는가 (모자·리본·안경·귀걸이) — 아니면 몸통 묶음 (옷·목도리·나비넥타이·바지) */
export function attachesToHead(id: string): boolean {
  const def = getOutfit(id);
  if (!def) return false;
  if (def.slot === 'hat') return true;
  if (def.slot === 'top') return false;
  return id === 'ribbon' || id === 'round_glasses' || id === 'flower_earrings';
}

/** 입은 옷 중 머리·몸통에 붙을 것 (빈 칸·모르는 옷은 빼고) */
export function splitOutfit(o: OutfitState | undefined): { head: { slot: OutfitSlot; id: string }[]; body: { slot: OutfitSlot; id: string }[] } {
  const head: { slot: OutfitSlot; id: string }[] = [];
  const body: { slot: OutfitSlot; id: string }[] = [];
  if (!o) return { head, body };
  for (const slot of OUTFIT_SLOTS) {
    const id = o[slot];
    if (!id || getOutfit(id)?.slot !== slot) continue;
    (attachesToHead(id) ? head : body).push({ slot, id });
  }
  return { head, body };
}
