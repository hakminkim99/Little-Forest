import { create } from 'zustand';
import type { Emote, PetKind, Species } from '@little-forest/shared';

/**
 * 연결 상태
 * - connecting: 처음 접속 중
 * - connected: 마을에 들어와 있음
 * - reconnecting: 잠깐 끊겨서 자동으로 다시 연결하는 중 (캐릭터는 서버에 남아 있음)
 * - offline: 서버에 닿지 않음 → 혼자 걷기 모드, 몇 초마다 다시 시도
 * - replaced: 같은 캐릭터로 다른 창에서 들어옴 → 이 창은 쉰다
 * - rejected: 서버가 입장을 거절 (구성원이 아님, 마을이 가득 참 등)
 */
export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'replaced' | 'rejected';

/** HUD·캐릭터 목록용 플레이어 정보 (위치처럼 자주 바뀌는 값은 넣지 않는다) */
export interface NetPlayer {
  sessionId: string;
  userId: string;
  name: string;
  species: Species;
  colorId: string;
  connected: boolean;
  emote: Emote | '';
  /** 낚시·채집 등 지금 하는 활동 (모두에게 보임) */
  action: string;
  /** 지금 있는 공간 ('' = 마을, 'house-sky' 등 = 그 집 안) */
  space: string;
  /** 가구 사용 (서버가 정한 값): '' = 안 씀, 'sit' = 앉음, 'lie' = 누움 */
  furnitureAction: '' | 'sit' | 'lie';
  /** 쓰고 있는 가구 id 와 자리 번호 */
  furnitureId: string;
  furnitureSpot: number;
  /** 업데이트 6-1B: 데리고 다니는 반려동물 ('' = 없음, 서버가 정한 값) */
  pet: PetKind | '';
  /** 업데이트 19-A: 그 반려동물의 이름 ('' 또는 없음 = 이름 없음, 서버가 검사한 값) */
  petName?: string;
  /** 업데이트 10: 이름표 위 칭호 (도감 보상 id, '' = 없음, 서버가 정한 값) */
  title?: string;
  /** 업데이트 22-A: 입은 옷 (옷 id, '' 또는 없음 = 그 칸 없음, 서버가 정한 값) */
  hat?: string;
  top?: string;
  acc?: string;
  /** 업데이트 23-A: 바지 칸 */
  bottom?: string;
  isSelf: boolean;
}

interface NetworkState {
  status: ConnectionStatus;
  /** 사용자에게 보여 줄 설명 */
  detail: string | null;
  /** 다음 재시도 예정 시각 (offline 일 때) */
  retryAt: number | null;
  players: NetPlayer[];
  selfSessionId: string | null;
  /** 내 캐릭터가 있는 공간 (서버가 정한 값, '' = 마을). 연결이 끊겨도 마지막 값을 유지한다 */
  selfSpace: string;
  /** 서버까지 왕복 시간 (ms, 모르면 null) */
  pingMs: number | null;
}

export const useNetworkStore = create<NetworkState>()(() => ({
  status: 'connecting',
  detail: null,
  retryAt: null,
  players: [],
  selfSessionId: null,
  selfSpace: '',
  pingMs: null,
}));
