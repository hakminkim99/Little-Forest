/**
 * 업데이트 19-A: 반려동물 돌봄 화면의 계산 (순수 함수 — 화면 그리기와 따로 테스트한다).
 * 친밀도·좋아함·한도는 서버가 정한 값(MY_PETS)과 shared 표를 그대로 읽는다. 여기서는 보여 줄 모양만 만든다.
 */
import {
  PET_TREATS,
  PET_PLAY_DAILY_MAX,
  PET_TREAT_DAILY_MAX,
  PETS,
  affinityProgress,
  getCollectible,
  heartsText,
  petDisplayName,
  treasureDailyCap,
  treatTaste,
  type OwnedPet,
  type TreatTaste,
} from '@little-forest/shared';

export interface TreatOption {
  itemId: string;
  name: string;
  emoji: string;
  quantity: number;
  taste: TreatTaste;
}

/** 내 가방에서 이 반려동물에게 줄 수 있는 간식 (없는 것·별로 안 좋아하는 것은 뺀다). 좋아하는 간식이 먼저 */
export function treatOptions(pet: OwnedPet, inventory: readonly { itemId: string; quantity: number }[]): TreatOption[] {
  const out: TreatOption[] = [];
  for (const row of inventory) {
    if (row.quantity <= 0) continue;
    const taste = treatTaste(pet.kind, row.itemId);
    const item = getCollectible(row.itemId);
    if (!taste || !item) continue;
    out.push({ itemId: item.id, name: item.name, emoji: item.emoji, quantity: row.quantity, taste });
  }
  // 좋아하는 간식이 먼저, 같은 쪽 안에서는 표에 적힌 순서 (맨 앞이 가장 좋아하는 간식)
  const rank = (o: TreatOption) => (PET_TREATS[pet.kind][o.taste] as readonly string[]).indexOf(o.itemId);
  return out.sort((a, b) => (a.taste === b.taste ? rank(a) - rank(b) : a.taste === 'love' ? -1 : 1));
}

export interface PetCareView {
  name: string;
  emoji: string;
  level: number;
  hearts: string;
  /** 다음 단계까지 0~1 (마지막 단계는 1) */
  ratio: number;
  /** 다음 단계까지 남은 점수 (마지막 단계면 null) */
  toNext: number | null;
  treatsToday: number;
  treatsMax: number;
  /** 오늘 더 줄 수 있는지 (하루 한도) */
  canFeedMore: boolean;
  /** 업데이트 19-B: 오늘 주운 보물 / 오늘 한도 (♥ 단계마다 다르다) */
  digsToday: number;
  digsMax: number;
  /** 오늘 공놀이로 오른 점수 / 한도 (한도가 차도 놀 수는 있다) */
  playsToday: number;
  playsMax: number;
}

export function petCareView(pet: OwnedPet): PetCareView {
  const p = affinityProgress(pet.affinity);
  return {
    name: petDisplayName(pet.kind, pet.nickname),
    emoji: PETS[pet.kind].emoji,
    level: p.level,
    hearts: heartsText(p.level),
    ratio: p.ratio,
    toNext: p.needed === null ? null : p.needed - p.current,
    treatsToday: pet.treatsToday,
    treatsMax: PET_TREAT_DAILY_MAX,
    canFeedMore: pet.treatsToday < PET_TREAT_DAILY_MAX,
    digsToday: pet.digsToday,
    digsMax: treasureDailyCap(p.level),
    playsToday: pet.playsToday,
    playsMax: PET_PLAY_DAILY_MAX,
  };
}
