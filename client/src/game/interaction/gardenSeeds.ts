/**
 * 업데이트 8-4: 텃밭 씨앗 고르기·작물별 문구 (테스트할 수 있는 작은 함수들).
 * 씨앗이 한 종류만 있으면 지금처럼 바로 심고, 여러 종류면 고르는 창을 연다.
 * 작물은 서버가 GARDEN_CROPS 표로 정한다 — 여기서는 화면에 보일 이름만 고른다.
 * 업데이트 22-B: 채소(veg·vine) 문구, 제철 표시, 텃밭 칸 이름표.
 */
import {
  cropSeason,
  GARDEN_CROPS,
  GARDEN_SEED_IDS,
  getCollectible,
  isInSeason,
  SEASON_INFO,
  seedForCrop,
  withJosa,
  type GardenCropDef,
  type GardenSeedId,
  type PlotStage,
  type Season,
} from '@little-forest/shared';

export interface OwnedSeed {
  seedId: GardenSeedId;
  name: string;
  count: number;
}

/** 가방에 있는 텃밭 씨앗 (표 순서: 꽃씨 → 복숭아 씨앗 → 레몬 씨앗 → 채소 씨앗) */
export function ownedSeeds(inventory: readonly { itemId: string; quantity: number }[]): OwnedSeed[] {
  const qty = new Map(inventory.map((i) => [i.itemId, i.quantity]));
  return GARDEN_SEED_IDS.map((seedId) => ({ seedId, name: getCollectible(seedId)?.name ?? seedId, count: qty.get(seedId) ?? 0 })).filter((s) => s.count > 0);
}

export type PlantChoice = { kind: 'none' } | { kind: 'direct'; seed: OwnedSeed } | { kind: 'pick'; seeds: OwnedSeed[] };

/** 빈 칸에서 E: 씨앗이 없으면 안내, 한 종류면 바로 심기, 여러 종류면 고르기 */
export function plantChoice(seeds: readonly OwnedSeed[]): PlantChoice {
  if (seeds.length === 0) return { kind: 'none' };
  if (seeds.length === 1) return { kind: 'direct', seed: seeds[0] };
  return { kind: 'pick', seeds: [...seeds] };
}

/** 심어진 칸의 작물별 이름 (저장된 작물 id 로) */
export function cropWords(flowerId: string): { crop: string; seed: string; tree: boolean; look: GardenCropDef['look']; emoji: string } {
  const seed = seedForCrop(flowerId);
  const def: GardenCropDef = GARDEN_CROPS[seed];
  return {
    crop: def.name,
    seed: getCollectible(seed)?.name ?? '씨앗',
    tree: def.look === 'fruitTree',
    look: def.look,
    emoji: getCollectible(def.crop)?.emoji ?? '🌱',
  };
}

/** 칸 단계별 버튼 문구 (who = '내' 또는 '이웃의') */
export function plotActionLabel(flowerId: string, stage: PlotStage, who: string, mine: boolean): string {
  const w = cropWords(flowerId);
  const veg = w.look === 'veg' || w.look === 'vine';
  switch (stage) {
    case 'seed':
      return `${who} ${w.look === 'flower' ? '꽃씨' : w.seed}에 물 주기`;
    case 'sprout':
      return `${who} 새싹에 물 주기`;
    case 'growingSprout':
    case 'growingBloom':
      if (w.tree) return `${who} ${w.crop} 나무가 자라는 중이에요`;
      return veg ? `${who} ${withJosa(w.crop, '이/가')} 자라는 중이에요` : `${who} 꽃이 자라는 중이에요`;
    case 'bloom':
      if (w.tree) return mine ? `${w.crop} 따기` : `${who} ${w.crop} 나무 구경하기`;
      if (veg) return mine ? `${w.emoji} ${w.crop} 거두기` : `${who} ${w.crop} 구경하기`;
      return mine ? '활짝 핀 해바라기 거두기' : `${who} 해바라기 구경하기`;
  }
}

/** 업데이트 22-B: 씨앗 고르는 창의 제철 표시 ("🌸 지금 제철!", 제철이 아니면 "제철: 🌻 여름", 제철 없는 작물은 '') */
export function seedSeasonText(seedId: string, season: Season): string {
  const s = cropSeason(seedId);
  if (!s) return '';
  return isInSeason(seedId, season) ? `${SEASON_INFO[s].emoji} 지금 제철!` : `제철: ${SEASON_INFO[s].emoji} ${SEASON_INFO[s].name}`;
}

/** 업데이트 22-B: 텃밭 칸 이름표 ("🥕 모모의 당근 · 물 1/2", 다 자라면 "· 다 자랐어요") */
export function plotNameTag(flowerId: string, plantedByName: string, waterCount: number, ready: boolean): string {
  const w = cropWords(flowerId);
  const owner = plantedByName ? `${plantedByName}의 ` : '';
  const state = ready ? '다 자랐어요' : `물 ${Math.min(waterCount, 2)}/2`;
  return `${w.emoji} ${owner}${w.crop} · ${state}`;
}
