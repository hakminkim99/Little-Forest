/**
 * Stage 5-4: 주민 연속 퀘스트 — 수락·보상 받기 (서버 권한).
 *
 * - 누구의 퀘스트인지는 입장 때 인증된 사용자(player.userId)로 정한다. 메시지에서는 주민 id 만 읽는다.
 * - 서버가 먼저 확인: 마을(집 밖)인지, 앉거나 낚시 중이 아닌지, 그 주민과 가까운지(서버가 아는 위치).
 * - 어떤 퀘스트를 줄지·순서·보상·목표 달성 여부는 DB(lf_quest_start / lf_quest_claim)가 정한다.
 * - 진행도는 채집·판매·구매가 DB 에 저장되는 같은 트랜잭션에서만 오른다 (activities·shopSystem → *_tracked).
 *   여기서는 진행도를 올리지 않는다.
 * - 퀘스트 상태는 그 사람에게만 보낸다 (방 전체에 방송하지 않는다).
 */
import type { Client } from '@colyseus/core';
import {
  EVENT,
  TALK_RANGE,
  getQuest,
  getVillager,
  type PlayerProgress,
  type QuestResultEvent,
  type QuestState,
  type QuestStateEvent,
  SHOP_KEEPER_INSIDE,
  SHOP_SPACE,
} from '@little-forest/shared';
import type { QuestRepo } from '../../db/questRepo';
import type { PlayerState } from '../schema/VillageState';

export interface QuestHost {
  villageId: string;
  repo: QuestRepo;
  villagerPosition: (id: string) => { x: number; z: number } | null;
  sendProgress: (userId: string, progress: PlayerProgress) => void;
  /** 업데이트 26-B: 보상까지 받은 뒤 — 부탁한 주민과의 친밀도 */
  onClaimed?: (userId: string, villagerId: string, questId: string) => void;
}

const ERRORS: Record<string, string> = {
  quest_in_progress: '지금 하고 있는 부탁을 먼저 끝내 주세요.',
  all_done: '지금은 더 부탁할 일이 없대요.',
  wrong_npc: '이 주민에게는 지금 부탁받을 일이 없어요.',
  nothing_to_claim: '받을 보상이 없어요.',
  not_ready: '아직 부탁한 걸 다 모으지 못했어요.',
  currency_full: '도토리를 더 가질 수 없어요.',
  not_member: '이 마을 구성원만 할 수 있어요.',
  no_progress: '캐릭터 정보를 불러오지 못했어요.',
  bad_request: '요청이 올바르지 않아요.',
};

/**
 * 주민에게 부탁을 받거나 보고할 수 있는지 (연속 퀘스트·오늘의 부탁 공통).
 * 마을(집 밖)에서, 앉거나 낚시 중이 아니고, 서버가 아는 그 주민 위치와 가까워야 한다. 안 되면 이유 글자.
 */
export function villagerRequestBlocked(
  player: PlayerState,
  villagerId: string,
  villagerPosition: (id: string) => { x: number; z: number } | null,
): string | null {
  const def = getVillager(villagerId);
  if (!def) return '그 주민을 찾을 수 없어요.';
  // 업데이트 25-C: 주민과 같은 공간에서만 (포근이 = 상점 안, 나머지 = 마을)
  const home = def.space ?? '';
  if (player.space !== home) return home === SHOP_SPACE ? SHOP_KEEPER_INSIDE : '마을에서 주민에게 직접 이야기해 주세요.';
  if (player.furnitureAction) return '앉거나 누운 채로는 할 수 없어요.';
  if (player.action === 'fishing' || player.action === 'fishBite') return '낚시를 마친 뒤에 해 주세요.';
  const pos = villagerPosition(villagerId);
  if (!pos) return '그 주민을 찾을 수 없어요.';
  if (Math.hypot(player.x - pos.x, player.z - pos.z) > TALK_RANGE + 0.6) return `${def.name}에게 조금 더 가까이 가 주세요.`;
  return null;
}

/** 퀘스트 상태를 이 연결에 보낸다 */
export function sendQuestState(client: Client, state: QuestState): void {
  client.send(EVENT.QUEST_STATE, { state } satisfies QuestStateEvent);
}

export class QuestSystem {
  /** DB 응답을 기다리는 사용자 (같은 사람의 수락·보상은 한 번에 하나) */
  private pending = new Set<string>();

  constructor(private host: QuestHost) {}

  /** 입장·재접속 때: DB 에서 읽은 최신 상태를 그 사람에게 */
  async sendState(client: Client, userId: string): Promise<void> {
    try {
      sendQuestState(client, await this.host.repo.getState(userId));
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 퀘스트 상태 읽기 실패:`, e);
    }
  }

  private blocked(player: PlayerState, villagerId: string): string | null {
    return villagerRequestBlocked(player, villagerId, this.host.villagerPosition);
  }

  async start(client: Client, player: PlayerState, villagerId: string): Promise<void> {
    return this.run(client, player, villagerId, 'start');
  }

  async claim(client: Client, player: PlayerState, villagerId: string): Promise<void> {
    return this.run(client, player, villagerId, 'claim');
  }

  private async run(client: Client, player: PlayerState, villagerId: string, action: 'start' | 'claim'): Promise<void> {
    const fail = (code: string, message: string) => client.send(EVENT.QUEST_RESULT, { ok: false, action, code, message } satisfies QuestResultEvent);
    const why = this.blocked(player, villagerId);
    if (why) return fail('not_allowed', why);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞의 요청을 처리하는 중이에요.');
    this.pending.add(userId);
    try {
      if (action === 'start') {
        const r = await this.host.repo.start(userId, this.host.villageId, villagerId);
        if (!r.ok) return fail(r.code, ERRORS[r.code] ?? '부탁을 받지 못했어요.');
        sendQuestState(client, r.state);
        const q = getQuest(r.questId);
        client.send(EVENT.QUEST_RESULT, { ok: true, action, questId: r.questId, message: `📜 「${q?.title ?? r.questId}」 부탁을 받았어요.` } satisfies QuestResultEvent);
      } else {
        const r = await this.host.repo.claim(userId, this.host.villageId, villagerId);
        if (!r.ok) return fail(r.code, ERRORS[r.code] ?? '보상을 받지 못했어요.');
        this.host.sendProgress(userId, r.progress);
        sendQuestState(client, r.state);
        const q = getQuest(r.questId);
        client.send(EVENT.QUEST_RESULT, {
          ok: true,
          action,
          questId: r.questId,
          reward: r.reward,
          message: `🎉 「${q?.title ?? r.questId}」 완료! 도토리 ${r.reward}개를 받았어요.`,
        } satisfies QuestResultEvent);
        this.host.onClaimed?.(userId, villagerId, r.questId);
      }
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 퀘스트 저장 실패:`, e);
      fail('save_failed', '저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
  }
}
