/**
 * 서버가 쓰는 외부 연결을 환경변수에 맞게 준비한다.
 * - 운영/일반: 실제 Supabase (DB 함수 호출 + JWT 공개키 검증)
 * - LOCAL_SUPABASE=true (개발 전용): PGlite 데이터베이스 + 로그인 흉내 서버 (같은 SQL·같은 JWT 검증 코드)
 */
import { createAccessVerifier, type AccessVerifier } from './auth/accessVerifier';
import { createTokenVerifier, type TokenVerifier } from './auth/tokenVerifier';
import type { ServerEnv } from './config/env';
import { createSupabaseDb } from './db/db';
import { activityRepo, type ActivityRepo } from './db/activityRepo';
import { homeRepo, type HomeRepo } from './db/homeRepo';
import { homeFarmRepo, type HomeFarmRepo } from './db/homeFarmRepo';
import { shopRepo, type ShopRepo } from './db/shopRepo';
import { petRepo, type PetRepo } from './db/petRepo';
import { monsterRepo, type MonsterRepo } from './db/monsterRepo';
import { smithRepo, type SmithRepo } from './db/smithRepo';
import { consumableRepo, type ConsumableRepo } from './db/consumableRepo';
import { cookingRepo, type CookingRepo } from './db/cookingRepo';
import { collectionRepo, type CollectionRepo } from './db/collectionRepo';
import { hideSeekRepo, type HideSeekRepo } from './db/hideSeekRepo';
import { visitGameRepo, type VisitGameRepo } from './db/visitGameRepo';
import { eventRepo, type EventRepo } from './db/eventRepo';
import { outfitRepo, type OutfitRepo } from './db/outfitRepo';
import { friendsRepo, type FriendsRepo } from './db/friendsRepo';
import { friendshipRepo, type FriendshipRepo } from './db/friendshipRepo';
import { questRepo, type QuestRepo } from './db/questRepo';
import { dailyQuestRepo, type DailyQuestRepo } from './db/dailyQuestRepo';
import { wishRepo, type WishRepo } from './db/wishRepo';
import { playerRepo, type PlayerRepo } from './db/playerRepo';
import { villageRepo, type VillageRepo } from './db/villageRepo';
import type { Db } from './db/db';
import type { LocalAuth } from './dev/localAuth';

export interface Services {
  verifyToken: TokenVerifier;
  repo: VillageRepo;
  /** 7단계: 플레이 데이터 저장·불러오기 */
  players: PlayerRepo;
  /** 8단계: 주민·낚시·채집·텃밭 */
  activities: ActivityRepo;
  /** 개인 집 시스템 2단계: 개인 집 생성·조회 */
  homes: HomeRepo;
  homeFarm: HomeFarmRepo;
  /** Stage 5-3: 도토리 상점 */
  shops: ShopRepo;
  /** 업데이트 1: 분수에 은색 동전 던지기 */
  wishes: WishRepo;
  /** Stage 5-4: 주민 연속 퀘스트 */
  quests: QuestRepo;
  /** 업데이트 8-2: 오늘의 부탁 */
  dailyQuests: DailyQuestRepo;
  /** 업데이트 6-1A: 내 반려동물 */
  pets: PetRepo;
  /** 업데이트 8-3B: 몬스터 보상 */
  monsters: MonsterRepo;
  /** 업데이트 8-3C: 뚝딱의 대장간 (장비 읽기·만들기) */
  smiths: SmithRepo;
  /** 업데이트 8-4: 복숭아·레몬 먹기 */
  consumables: ConsumableRepo;
  /** 업데이트 10: 모닥불 부엌 요리 */
  cooking: CookingRepo;
  /** 업데이트 10: 도감 보상·칭호 */
  collection: CollectionRepo;
  /** 업데이트 18: 선물 · 마을 게시판 */
  friends: FriendsRepo;
  /** 업데이트 20-C: 숨바꼭질 보상 */
  hideSeek: HideSeekRepo;
  /** 업데이트 21-C: 방문 놀이 보상 */
  visitGames: VisitGameRepo;
  events: EventRepo;
  /** 업데이트 22-A: 옷·모자 */
  outfits: OutfitRepo;
  /** 업데이트 26-B: 주민 친밀도 */
  friendship: FriendshipRepo;
  verifyAccess: AccessVerifier;
  /** 로컬 개발 모드일 때만 */
  localAuth?: LocalAuth;
  mode: 'supabase' | 'local';
}

export async function createServices(env: ServerEnv): Promise<Services> {
  if (env.LOCAL_SUPABASE) {
    // 운영 번들에 PGlite 가 실리지 않도록 필요할 때만 불러온다
    const { openLocalDatabase } = await import('./db/pgliteDb');
    const { createLocalAuth } = await import('./dev/localAuth');
    const { pg, db } = await openLocalDatabase(env.LOCAL_DATA_DIR);
    const localAuth = await createLocalAuth({ pg, publicUrl: `http://localhost:${env.PORT}`, dataDir: env.LOCAL_DATA_DIR });
    return withDb(createTokenVerifier({ issuer: localAuth.issuer, keys: localAuth.keys }), db, 'local', localAuth);
  }
  const url = env.SUPABASE_URL!.replace(/\/$/, '');
  const verifyToken = createTokenVerifier({ issuer: `${url}/auth/v1`, apiKey: env.SUPABASE_SECRET_KEY });
  return withDb(verifyToken, createSupabaseDb(url, env.SUPABASE_SECRET_KEY!), 'supabase');
}

export function withDb(verifyToken: TokenVerifier, db: Db, mode: Services['mode'], localAuth?: LocalAuth): Services {
  const repo = villageRepo(db);
  return { verifyToken, repo, players: playerRepo(db), activities: activityRepo(db), homes: homeRepo(db), homeFarm: homeFarmRepo(db), shops: shopRepo(db), wishes: wishRepo(db), quests: questRepo(db), dailyQuests: dailyQuestRepo(db), pets: petRepo(db), monsters: monsterRepo(db), smiths: smithRepo(db), consumables: consumableRepo(db), cooking: cookingRepo(db), collection: collectionRepo(db), friends: friendsRepo(db), hideSeek: hideSeekRepo(db), visitGames: visitGameRepo(db), events: eventRepo(db), outfits: outfitRepo(db), friendship: friendshipRepo(db), verifyAccess: createAccessVerifier({ verifyToken, repo }), localAuth, mode };
}
