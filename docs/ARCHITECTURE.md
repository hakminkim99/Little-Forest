# LITTLE FOREST (모여봐요, 작은 숲) — 기술 아키텍처 설계서

> 1단계 산출물 (2026-12-08 개정). 아직 게임 기능은 구현하지 않았다.
> 이 문서는 "어떤 기능이 어느 파일에 들어가는가"를 정하는 기준이다. 구조를 바꾸면 이 문서도 같이 고친다.

목차
1. 프런트엔드와 게임 서버의 분리 구조
2. 3D 게임 렌더링 구조
3. 멀티플레이 서버 구조
4. Supabase 데이터베이스 구조
5. 사용자 인증과 초대 시스템 구조
6. 캐릭터 및 게임 상태 저장 구조
7. 전체 폴더 및 파일 구조 (기능 → 파일 매핑)
8. 로컬 개발 환경 실행 방법
9. 배포 구조
10. 의존성 목록
11. 환경변수 목록
12. 임시 데이터와 실제 데이터의 구분

---

## 1. 프런트엔드와 게임 서버의 분리 구조

하나의 저장소(모노레포) 안에 4개 + 공용 1개 폴더를 두고, **npm workspaces**로 한 번에 설치·실행한다.

| 폴더 | 역할 | 실행 위치 | 비밀 키 보유 |
|---|---|---|---|
| `client/` | React + R3F 3D 게임 화면, UI | 사용자의 브라우저 (Vercel이 파일 제공) | ❌ 공개 키만 |
| `server/` | Colyseus 실시간 게임 서버 + 초대/관리자 REST API | 항상 켜져 있는 Node.js 서버 | ✅ Supabase secret 키 |
| `shared/` | 클라·서버 공용 코드 (맵, 충돌, 이동 규칙, 메시지 타입, 아이템/주민 정의) | 양쪽에 포함되어 빌드됨 | ❌ (비밀 금지) |
| `supabase/` | DB 테이블·보안 정책 SQL 마이그레이션, 설정 | Supabase 클라우드에 적용 | — |
| `docs/` | 설계·계획 문서 | — | — |

> 추천 구조(client/server/supabase/docs)에 **`shared/`를 하나 추가**했다.
> 이동 속도, 충돌체, 맵 경계를 서버와 클라이언트가 **똑같은 코드**로 계산해야 "내 화면에선 지나갔는데 서버는 막는" 엇박자가 생기지 않는다.
> 복사해서 두 곳에 두면 언젠가 반드시 어긋나므로 한 곳에 둔다.

```
                 ┌──────────── shared/ (공용 규칙) ────────────┐
                 ▼                                            ▼
┌──────────────────────────────┐   WebSocket(wss)   ┌──────────────────────────────┐
│ client/  (브라우저)             │ ◀════════════════▶ │ server/  (Node.js)             │
│ React 19 · R3F 9 · three r187 │  입력 → / ← 상태패치  │ Colyseus 0.18  VillageRoom    │
│ @colyseus/sdk                 │                    │                              │
│ supabase-js (publishable 키)  │ ── HTTPS REST ───▶ │ Express 라우트 /api/*          │
└──────────────┬───────────────┘  (초대·관리·상점)     └──────────────┬───────────────┘
               │ 로그인 → JWT 발급                                     │ secret 키로 읽기/쓰기
               ▼                                                      ▼
        ┌──────────────────── Supabase (Auth + PostgreSQL) ────────────────────┐
        │  supabase/migrations/*.sql 로 구조 관리, RLS로 직접 쓰기 차단             │
        └──────────────────────────────────────────────────────────────────────┘
```

**누가 무엇을 하나**
- 클라이언트 → Supabase 직접: **로그인/로그아웃, 내 프로필 읽기**만.
- 클라이언트 → 게임 서버 REST: 초대 확인·수락, 관리자 초대 관리, (8단계) 상점 거래.
- 클라이언트 ↔ 게임 서버 WebSocket: 이동 입력, 채팅, 감정 표현, 상호작용, 실시간 상태.
- 게임 서버 → Supabase: 회원 생성(초대 수락 시), 저장/불러오기, 재화·인벤토리 변경.

---

## 2. 3D 게임 렌더링 구조

### 2.1 화면 계층
```
<App>                                  화면 전환 (라우터 대신 단순 상태 머신)
 ├─ <AuthGate>                         로그인/초대 화면 ↔ 게임
 ├─ <CharacterCreator>                 이름·종·색 선택 (3D 미리보기 포함)
 └─ <GameScreen>
     ├─ <GameCanvas>  (R3F <Canvas shadows>)
     │   ├─ <Lighting />               햇빛(DirectionalLight + 그림자) + 하늘색 HemisphereLight
     │   ├─ <SkyAndFog />              파스텔 그라데이션 하늘, 옅은 안개
     │   ├─ <World />                  지형·물·길·나무·꽃·건물 (정적, 한 번만 렌더)
     │   ├─ <Villagers />              동물 주민 NPC
     │   ├─ <Decorations />            배치한 장식물 (7단계)
     │   ├─ <LocalPlayer />            내 캐릭터: 입력 → 예측 → 서버 보정
     │   ├─ <RemotePlayers />          다른 플레이어: 보간
     │   └─ <FollowCamera />           3인칭 추적 카메라
     └─ <Hud>  (HTML 오버레이)          채팅, 접속자, 연결 상태, 이모티콘, 대화창
```

### 2.2 아트 스타일 구현 방법
| 요소 | 방법 |
|---|---|
| 로우폴리 | 낮은 분할 수의 기본 도형(구·원기둥·원뿔·박스) + `flatShading` |
| 파스텔 색 | `client/src/game/theme/palette.ts` 한 곳에 색상표. 모든 재질이 여기서 색을 가져옴 |
| 부드러운 빛 | 따뜻한 색 DirectionalLight 1개 + Hemisphere/Ambient, PCFSoft 그림자 |
| 둥근 캐릭터 | 큰 머리 + 작은 몸통 + 귀/꼬리 조합 (종마다 귀·꼬리 모양만 다름) |
| 많은 나무·꽃 | `InstancedMesh`(직접 만든 `InstancedParts`)로 한 번에 그려 성능 확보 |

### 2.3 모델 교체 구조 (도형 → GLB)
```
Avatar.tsx  (공통: 위치·회전·이름표·말풍선·감정·애니메이션 상태)
   └─ <AvatarModel species color animState />    ← 이 인터페이스만 고정
        ├─ PrimitiveRabbit / PrimitiveBear / PrimitiveCat   (지금)
        └─ GlbAvatar (나중: useGLTF('/models/rabbit.glb'))   (client/public/models/ 에 실제 파일을 넣었을 때만)
```
- `avatarRegistry.ts` 에서 종 → 모델 컴포넌트를 연결. 교체는 이 파일 한 줄 수정.
- 건물·나무도 같은 방식(`world/props/` 의 컴포넌트 단위).
- 존재하지 않는 외부 URL은 사용하지 않는다.

### 2.4 성능 원칙
- 매 프레임 바뀌는 값(위치·회전)은 **React 상태에 넣지 않는다** → `useFrame` 안에서 ref로 직접 갱신. React 리렌더는 UI 변화(입장·퇴장·채팅)에만.
- 네트워크 상태 → `net/` 계층에서 받아 **zustand 스토어**(UI용)와 **플레이어 버퍼**(보간용 ref)로 나눠 전달.
- 정적 월드는 `memo`로 고정, 그림자 맵 크기는 마을 범위에만 맞춤.

### 2.5 애니메이션
- 절차적(코드) 애니메이션: 대기 = 숨쉬듯 위아래·좌우 살랑, 걷기 = 통통 튀기 + 팔다리 흔들기, 감정 = 점프/고개 끄덕임 + 머리 위 아이콘.
- `animState`(`idle | walk | emote:<종류>`)는 서버 상태의 `moving`, `emote` 값에서 계산 → 다른 플레이어에게도 같은 동작이 보임.

---

## 3. 멀티플레이 서버 구조

### 3.1 서버 구성
```
server/src/index.ts
  defineServer({
    rooms:   { village: defineRoom(VillageRoom).filterBy(['villageId']) },
    express: (app) => { cors, json, /api/health, /api/invites, /api/admin, /api/shop }
  }).listen(PORT)
```
- **마을 1개 = 방(Room) 1개.** `villageId`가 같은 사람만 같은 방으로 모인다.
- `maxClients = 8` → 꽉 차면 자동 잠금.
- 초당 메시지 상한(`maxMessagesPerSecond`) 설정, 모든 메시지 zod 검증.

### 3.2 VillageRoom 내부 (기능별 시스템 분리)
| 파일 | 책임 |
|---|---|
| `rooms/VillageRoom.ts` | 수명주기만: onAuth → onCreate → onJoin → onDrop/onReconnect → onLeave → onDispose. 각 시스템을 연결 |
| `rooms/schema/VillageState.ts` | 동기화 상태 정의 (players 맵, 장식물 목록) |
| `rooms/schema/PlayerState.ts` | userId, name, species, color, x, z, rotY, moving, emote, emoteUntil, lastInputSeq, connected |
| `rooms/systems/movementSystem.ts` | 입력 저장 + 매 틱 `shared/movement.ts` 로 위치 확정 |
| `rooms/systems/socialSystem.ts` | 채팅, 감정 표현, 인사(거리 검사) |
| `rooms/systems/interactionSystem.ts` | NPC 대화 요청, 아이템 줍기(거리 검사) |
| `rooms/systems/persistenceSystem.ts` | 입장 시 로드, 퇴장/주기적 저장 |

### 3.3 이동 동기화 흐름 (서버 권위)
> 4단계 구현: 클라는 1/30초마다 입력 1개(`{seq,dx,dz}`)를 보내고 같은 입력으로 즉시 예측 이동. 서버는 입력 1개 = 1/30초 이동으로 계산하되 **실제로 흐른 시간(최대 0.25초 여유)만큼만** 처리한다. 클라는 서버의 `lastInputSeq` 이후 입력만 다시 적용해 맞춘다(같은 `stepMovement` 라 보통 오차 0). 다른 사람은 110ms 뒤를 보간.
```
[클라] 키 입력 → 방향(dx,dz) ──20Hz── send('input',{seq,dx,dz}) ─▶ [서버] 입력 검증·저장
[클라] 같은 shared 규칙으로 즉시 예측 이동                           [서버] setTimestep 틱(약 30Hz)
                                                                    stepMovement(): 속도 상한, 충돌, 경계
[클라] 내 캐릭터: 서버 위치와 차이 나면 부드럽게 보정  ◀─ 상태 패치(50ms) ─ x,z,rotY,lastInputSeq
[클라] 남의 캐릭터: 약 100ms 뒤를 보간하여 표시
```
- 클라이언트는 **좌표를 절대 보내지 않는다.** 방향만 보내므로 순간이동·속도 핵이 원천 차단된다.
- 방향 벡터 길이 > 1, NaN, 너무 잦은 입력은 거부.

### 3.4 메시지 규약 (`shared/src/net/messages.ts`)
| 방향 | 타입 | 내용 | 서버 검증 |
|---|---|---|---|
| C→S | `input` | `{seq, dx, dz}` | 숫자 범위, 빈도 |
| C→S | `emote` | `{emote}` | 허용 목록, 쿨다운 |
| C→S | `chat` | `{text}` | 1~120자, 쿨다운 |
| C→S | `greet` | `{targetSessionId}` | 거리 ≤ 3 |
| C→S | `talk` | `{villagerId, hour}` → `villagerTalk` 로 대사 | 거리 ≤ 3.2, 주민 id, hour 0~23 |
| C→S | `fishCast` / `fishReel` / `fishCancel` | `{}` | 연못가 거리, 멈춰 있음, 입질 시각·당길 수 있는 시간(서버 시계) |
| C→S | `gather` | `{spotId}` | 거리, 사람별 재생 시간(DB) |
| C→S | `garden` | `{plotId, action: plant\|water\|harvest}` | 거리, 꽃씨 개수, 자라는 시간, 심은 사람만 거두기(DB) |
| S→C | `villagerTalk` / `fishBite` / `activityResult` / `gatherState` | 나에게만: 대사·입질·결과(보상은 DB 저장 후)·채집 재생 시각 | — |
| S→C | `chat` / `greet` / `system` | 일회성 이벤트 broadcast | — |

### 3.5 입장·퇴장·재접속
- `onJoin`: DB에서 프로필 로드 → 마지막 위치(없으면 광장)에 생성.
- `onDrop`(갑작스런 끊김): `allowReconnection(client, 20)` 동안 캐릭터 유지(`connected=false`, 반투명 표시).
- 클라이언트 SDK 자동 재접속 사용, 실패하면 저장한 `reconnectionToken`으로 재시도 → 그래도 실패하면 새로 입장.
- `onLeave`: 위치 저장 후 상태에서 제거.

---

## 4. Supabase 데이터베이스 구조

### 4.1 테이블
```
auth.users (Supabase 관리)
   │ 1:1
profiles ───────────────┬──────────────┬───────────────┬────────────────┐
 id, display_name,      │              │               │                │
 species, color, role   │ 1:1          │ 1:N           │ 1:N            │ N:M
                    wallets      inventory_items  collection_entries  village_members ── villages
                    acorns       item_id,qty      item_id,first_at    role              id,name,owner_id
                                                                                          │ 1:N
                                                    invites (village_id, token_hash...)   placed_decorations
                                                    player_positions (user_id,village_id,x,z)
```

| 테이블 | 컬럼 | 설명 |
|---|---|---|
| `profiles` | `id uuid PK → auth.users`, `display_name text`, `species text check(rabbit/bear/cat)`, `color text`, `role text default 'player'`, `created_at`, `updated_at` | 캐릭터 정보. `role='admin'`이 관리자 |
| `villages` | `id uuid PK`, `name text`, `owner_id`, `created_at` | 초기엔 1개 |
| `village_members` | `village_id`, `user_id`, `joined_at`, PK(village_id,user_id) | 입장 권한 |
| `invites` | `id`, `village_id`, `token_hash text unique`, `label text`, `created_by`, `expires_at`, `max_uses`, `use_count`, `revoked_at`, `created_at` | 원문 토큰은 저장 안 함 |
| `invite_redemptions` | `invite_id`, `user_id`, `redeemed_at` | 누가 어떤 초대로 들어왔는지 기록 |
| `wallets` | `user_id PK`, `acorns int check ≥ 0` | 재화 "도토리" |
| `inventory_items` | `user_id`, `item_id text`, `quantity int check > 0`, PK(user_id,item_id) | |
| `collection_entries` | `user_id`, `item_id`, `first_collected_at` | 도감 |
| `placed_decorations` | `id`, `village_id`, `owner_id`, `item_id`, `x`, `z`, `rot_y`, `placed_at` | 마을 꾸미기 |
| `player_positions` | `user_id`, `village_id`, `x`, `z`, `updated_at` | 마지막 위치 |

아이템 종류·가격·NPC 대사 같은 **게임 정의 데이터는 DB가 아니라 `shared/src/data/`의 코드**에 둔다(버전 관리가 쉽고 서버·클라가 동시에 앎). DB에는 `item_id` 문자열만 저장.

### 4.2 보안 정책 (RLS)
| 테이블 | 로그인 사용자(클라이언트) | 게임 서버(secret 키) |
|---|---|---|
| `profiles` | 자기 행 읽기. 자기 `display_name/species/color`만 수정 (`role` 수정 불가) | 전체 |
| `villages`, `village_members` | 내가 속한 마을만 읽기 | 전체 |
| `wallets`, `inventory_items`, `collection_entries` | 자기 것 **읽기만** | 전체 |
| `placed_decorations` | 내가 속한 마을 것 읽기만 | 전체 |
| `invites`, `invite_redemptions` | **접근 불가** | 전체 |

### 4.3 원자적 처리용 DB 함수 (`supabase/migrations/*_functions.sql`)
재화·아이템이 꼬이지 않도록 여러 단계 변경은 Postgres 함수 하나로 묶는다. 서버만 호출 가능.
- `redeem_invite(token_hash, user_id)` — 검증 + 사용횟수 증가 + 구성원 추가를 한 트랜잭션으로
- `grant_item(user_id, item_id, qty)` — 인벤토리 + 도감 갱신
- `shop_buy(user_id, item_id, price)` / `shop_sell(...)` — 잔액 검사 + 차감 + 지급
- `place_decoration(...)` — 인벤토리 차감 + 배치

### 4.4 마이그레이션 관리
- `supabase/migrations/` 에 날짜 붙은 SQL 파일을 순서대로 추가 (이미 적용한 파일은 수정하지 않고 새 파일로 변경).
- `supabase/seed.sql`: 개발용 마을 1개 등 기본 데이터.

---

## 5. 사용자 인증과 초대 시스템 구조

> 6단계 구현으로 처음 계획(공개 가입 끔·서버가 계정 생성·`profiles.role`·`#` 토큰)에서 아래처럼 바뀌었다.
> 요구사항("링크 열기 → 로그인/가입 → 서버가 확인 → 구성원 등록"), 비밀번호 재설정, 이메일 확인을 Supabase Auth 기본 기능 그대로 쓰기 위해서다.

### 5.1 원칙
- Supabase **공개 회원가입은 켜 둔다**. 하지만 가입한 것만으로는 아무것도 못 한다: 게임 방 입장·마을 데이터 읽기는 모두 **마을 구성원(village_members)** 이어야 하고, 구성원은 서버가 초대 사용을 확인했을 때만 생긴다.
- 모든 권한 판단은 서버가 한다: 게임 서버가 JWT 를 검증하고, 실제 판단(관리자인지, 토큰이 유효한지, 횟수가 남았는지)은 DB 의 `lf_*` SECURITY DEFINER 함수 안에서 한 트랜잭션으로 한다. 이 함수들은 `service_role`(서버의 secret 키)만 실행할 수 있다.
- 관리자 = 그 마을의 `village_members.role = 'owner'` (마을을 만든 사람, 마을당 1명). 관리자 비밀번호는 없다. 관리자 권한을 넘기거나 주는 API 는 없다.
- 마을 만들기: 아직 마을이 하나도 없을 때의 첫 사용자, 또는 `VILLAGE_CREATOR_EMAILS` 에 있는 이메일만. 한 사람당 마을 1개.
- RLS: profiles(본인 + 같은 마을 사람만 읽기, 본인 닉네임만 수정), villages·village_members(내가 속한 마을만 읽기), invites·invite_redemptions(브라우저 접근 불가). 브라우저 역할(anon/authenticated)은 표에 쓰기 권한이 없다.

### 5.2 초대 발급 → 가입 → 입장
```
① 관리자: 메뉴 → 마을 관리 → POST /api/villages/:id/invites {label, expiresInHours(1~744), maxUses(1~100)}
   서버: JWT 검증 → randomBytes(32) → base64url 43자 토큰
         lf_create_invite(): owner 확인, 만료 ≤ 31일, 활성 링크 ≤ 50개, SHA-256(token) 만 저장
         응답으로 https://<게임주소>/invite/<token> 을 딱 한 번 반환 (목록에는 다시 안 나옴)
② 친구: 링크 열기 → 화면이 토큰을 주소창에서 지우고 이 탭(sessionStorage)에 보관
         (회원가입 확인 메일이 새 탭으로 열릴 때를 위해 localStorage 사본 24시간)
         POST /api/invites/peek → 마을 이름·상태만 안내 (화면 표시용, 최종 판단 아님)
③ 친구: 로그인 또는 회원가입(supabase.auth) → 세션(JWT)
④ 화면: POST /api/invites/redeem {token}  (Authorization: Bearer <JWT>)
   서버: JWT 검증 → lf_redeem_invite(): 토큰 행 FOR UPDATE 잠금
         → 이미 구성원이면 그대로 성공(횟수 안 씀) → 취소·만료·횟수 소진 확인 → use_count+1, 구성원 등록, 기록
⑤ 화면: 캐릭터 → Colyseus 입장 (5.3 에서 다시 구성원 확인)
```
- 관리자: 링크 목록(상태·남은/최대/사용 횟수·만료), 폐기(`DELETE /api/villages/:id/invites/:inviteId`), 구성원 목록, 접근 해제(`DELETE /api/villages/:id/members/:userId` → 접속 중이면 방에서 종료 코드 4103 으로 내보냄). 관리자 자신은 해제 불가.
- `/api/invites/*` 는 IP당 분당 `INVITE_RATE_LIMIT_PER_MINUTE`(기본 20)회 제한.
- 로컬 개발 모드(`LOCAL_SUPABASE=true`): 같은 마이그레이션을 PGlite 에 적용하고, 게임 서버가 `/auth/v1` 에서 Supabase Auth 를 흉내 낸다(ES256 JWT·JWKS, 메일 대신 콘솔). 운영에서는 시작 거부.

### 5.3 게임 서버 입장 인증
```
client:  client.auth.token = session.access_token
         client.joinOrCreate('village', { villageId })
server:  static onAuth(token, options)
           → Supabase JWT 서명 검증 (jose: 프로젝트 JWKS, iss·aud·role 확인; 예전 HS256 프로젝트는 /auth/v1/user 로 확인)
           → village_members 에 (villageId, userId) 있는지 확인
           → client.auth = { userId }  /  실패 시 입장 거부
```
→ 구성원이 아니면 방 자체에 못 들어오므로 **채팅·상호작용도 자동으로 초대된 구성원끼리만**.

---

## 6. 캐릭터 및 게임 상태 저장 구조

### 6.1 "어디에 있는 상태인가" 3단계
| 종류 | 예시 | 보관 위치 | 수명 |
|---|---|---|---|
| 순간 상태 | 위치, 이동 중 여부, 감정 표현 | Colyseus 방 메모리(`VillageState`) | 접속 중에만 |
| 영구 상태 | 이름, 종, 색, 재화, 인벤토리, 도감, 장식물, 마지막 위치 | Supabase DB | 영구 |
| UI 상태 | 채팅창 열림, 선택한 메뉴 | 클라이언트 zustand | 탭 열려 있는 동안 |

### 6.2 저장 시점
| 데이터 | 언제 저장 | 누가 |
|---|---|---|
| 캐릭터(이름·종·색) | 캐릭터 만들기/수정 완료 시 | 클라이언트 → 서버 REST `PUT /api/me/character`(검사) → DB 함수. 입장 시 서버가 DB에서 다시 읽음(클라가 보낸 값 신뢰 안 함) |
| 개인 설정(음소거·채팅창) | 바꿀 때마다 | 클라이언트 → `PUT /api/me/settings`(버전 확인, 충돌 시 409 + 서버 값). 끊긴 동안은 localStorage 에 임시 보관 |
| 마을 설정 | 관리자가 저장할 때 | `PATCH /api/villages/:id` → DB(관리자 확인) → 열린 방에 즉시 전달 |
| 재화·인벤토리·도감 | 획득/거래 **즉시** | 서버 → DB 함수 |
| 장식물 배치 | 배치 즉시 | 서버 → DB 함수 → 방 상태에 반영(모두에게 보임) |
| 마지막 위치 | 퇴장 시 + 60초마다(변경된 사람만) | 서버 |

### 6.3 불러오기
입장(`onJoin`) 시 서버가 `lf_enter_village` 한 번으로 캐릭터·마지막 위치·진행 상황을 읽고(처음이면 시작 선물 생성) `PlayerState` 생성 → `player_data`·`village_info` 메시지로 클라이언트에 보냄. 클라이언트는 이 서버 값을 기준으로 삼는다(재접속 때마다 다시 받음). 브라우저는 RLS 로 자기 행을 읽을 수만 있고 쓸 수 없다.

(7단계에서 구현. `persistenceSystem.ts` 대신 `db/playerRepo.ts` + `rooms/systems/positionSaver.ts` 로 나눴다.)

---

## 7. 전체 폴더 및 파일 구조 (기능 → 파일 매핑)

```
little-forest/  (C:\Users\kormh\ClaudeProject)
├─ package.json                 # workspaces: ["shared","client","server"], 루트 스크립트
├─ tsconfig.base.json           # 공통 TS 설정
├─ .gitignore                   # node_modules, dist, .env*, (.env.example 은 포함)
├─ .nvmrc                       # Node 버전 고정
├─ README.md                    # 진행 상황 + 실행 방법
│
├─ docs/
│  ├─ ARCHITECTURE.md           # 이 문서
│  ├─ ROADMAP.md                # 단계별 계획·완료 기준
│  └─ DEPLOY.md                 # (9단계) 배포 절차
│
├─ shared/                      # ★ 클라·서버 공용 (브라우저/Node 둘 다에서 도는 순수 TS)
│  ├─ package.json              # name: "@little-forest/shared"
│  └─ src/
│     ├─ index.ts               # 공개 export 모음
│     ├─ constants.ts           # MAX_PLAYERS=8, MOVE_SPEED, TICK_HZ, INPUT_HZ, 상호작용 거리
│     ├─ world/
│     │  ├─ layout.ts           # 7개 장소 좌표·크기 (광장·연못·집·산책로·꽃밭·상점·주민구역)
│     │  ├─ colliders.ts        # 원/사각형 충돌체 + 맵 경계 (layout에서 생성)
│     │  └─ spawn.ts            # 스폰 지점
│     ├─ movement/
│     │  ├─ stepMovement.ts     # (위치, 입력, dt) → 새 위치  ※ 서버 확정 + 클라 예측 공용
│     │  ├─ collision.ts        # 원-원, 원-사각형 밀어내기
│     │  └─ stepMovement.test.ts
│     ├─ avatar/
│     │  ├─ species.ts          # 'rabbit'|'bear'|'cat'
│     │  ├─ colors.ts           # 선택 가능한 파스텔 색 목록
│     │  └─ validateName.ts     # 이름 규칙(길이, 허용 문자)
│     ├─ net/
│     │  ├─ messages.ts         # 메시지 이름 + payload 타입
│     │  └─ emotes.ts           # 감정 표현/이모티콘 목록
│     └─ data/                  # 정적 게임 데이터 (임시 아님, "정의" 데이터)
│        ├─ villagers.ts        # 주민 3명: 성격·말투·대사·위치
│        └─ items.ts            # 아이템·가격·장식물 정의
│
├─ client/                      # React 게임 프런트엔드 → Vercel
│  ├─ package.json
│  ├─ vite.config.ts
│  ├─ index.html
│  ├─ .env.example
│  ├─ public/
│  │  ├─ favicon.svg
│  │  └─ models/                # (나중) 직접 만든/라이선스 확인된 GLB만
│  └─ src/
│     ├─ main.tsx               # 진입점
│     ├─ App.tsx                # 화면 상태 머신: boot → auth → create → game
│     ├─ config/env.ts          # VITE_ 환경변수 읽기·검증 (없으면 친절한 오류 화면)
│     │
│     ├─ auth/                  # 로그인·초대
│     │  ├─ supabaseClient.ts   # publishable 키로 생성
│     │  ├─ useSession.ts       # 세션 상태 훅
│     │  ├─ LoginScreen.tsx
│     │  ├─ InviteAcceptScreen.tsx  # /invite#token 처리
│     │  └─ AuthGate.tsx
│     │
│     ├─ character/             # 캐릭터 만들기
│     │  ├─ CharacterCreator.tsx    # 이름·종·색 선택 + 3D 미리보기
│     │  └─ profileApi.ts           # 프로필 읽기/저장
│     │
│     ├─ game/
│     │  ├─ GameScreen.tsx      # Canvas + HUD 조립
│     │  ├─ GameCanvas.tsx      # <Canvas shadows>, 조명/하늘/월드/플레이어 배치
│     │  ├─ theme/palette.ts    # 파스텔 색상표 (모든 색은 여기서)
│     │  ├─ environment/
│     │  │  ├─ Lighting.tsx
│     │  │  └─ SkyAndFog.tsx
│     │  ├─ world/
│     │  │  ├─ World.tsx        # shared/world/layout 을 읽어 아래 요소 배치
│     │  │  ├─ Terrain.tsx      # 잔디 섬 지형
│     │  │  ├─ Water.tsx        # 강·연못
│     │  │  ├─ Paths.tsx        # 흙길·산책로
│     │  │  ├─ Fence.tsx        # 맵 경계 울타리
│     │  │  ├─ places/          # Plaza, Pond, PlayerHouse, ForestTrail, FlowerField, Shop, VillagerArea
│     │  │  └─ props/           # Tree, Flower(Instances), Rock, Bush, Bench, Lamp ...
│     │  ├─ avatar/
│     │  │  ├─ Avatar.tsx       # 공통 래퍼: 이름표, 말풍선, 감정 아이콘, 반투명(끊김)
│     │  │  ├─ avatarRegistry.ts    # 종 → 모델 컴포넌트 연결 (GLB 교체 지점)
│     │  │  ├─ models/          # PrimitiveRabbit.tsx, PrimitiveBear.tsx, PrimitiveCat.tsx, (나중) GlbAvatar.tsx
│     │  │  └─ useAvatarAnimation.ts  # idle/walk/emote 절차적 애니메이션
│     │  ├─ player/
│     │  │  ├─ LocalPlayer.tsx  # 입력 → 예측 → 서버 보정
│     │  │  ├─ RemotePlayers.tsx
│     │  │  └─ interpolation.ts # 스냅샷 버퍼·보간
│     │  ├─ npc/
│     │  │  ├─ Villagers.tsx
│     │  │  └─ useNearbyTarget.ts   # 가장 가까운 상호작용 대상(NPC/플레이어) 찾기
│     │  ├─ decor/Decorations.tsx   # 배치된 장식물 (7단계)
│     │  └─ camera/FollowCamera.tsx
│     │
│     ├─ input/                 # 조작 (모바일 확장 대비 인터페이스 분리)
│     │  ├─ InputSource.ts      # { getMove(): {dx,dz}, onAction(cb) } 인터페이스
│     │  ├─ keyboardInput.ts    # WASD/방향키/E/Enter/숫자키
│     │  └─ (나중) touchInput.ts # 가상 조이스틱
│     │
│     ├─ net/                   # 서버 통신
│     │  ├─ colyseusClient.ts   # Client 생성, 토큰 첨부, join, 재접속
│     │  ├─ RoomProvider.tsx    # 방 연결 수명주기를 React에 연결
│     │  ├─ roomBindings.ts     # Callbacks.get(room) → 스토어/버퍼로 전달
│     │  └─ api.ts              # 게임 서버 REST 호출 (초대·관리·상점)
│     │
│     ├─ store/                 # zustand (UI가 쓰는 상태만)
│     │  ├─ connectionStore.ts  # connected/reconnecting/disconnected, 인원 수
│     │  ├─ playersStore.ts     # 접속자 목록(이름·종·색)
│     │  ├─ chatStore.ts
│     │  └─ uiStore.ts          # 열린 패널, 대화창
│     │
│     ├─ ui/                    # 귀여운 게임 UI (HTML 오버레이)
│     │  ├─ Hud.tsx
│     │  ├─ ConnectionBadge.tsx # 연결 상태 + n/8
│     │  ├─ PlayerList.tsx
│     │  ├─ ChatBox.tsx
│     │  ├─ EmoteWheel.tsx
│     │  ├─ InteractPrompt.tsx  # "E 말 걸기 / 인사하기"
│     │  ├─ DialogueBox.tsx     # NPC 대화창
│     │  ├─ InventoryPanel.tsx  # 7~8단계
│     │  ├─ ShopPanel.tsx       # 8단계
│     │  ├─ admin/InvitePanel.tsx   # 관리자만 표시 (6단계)
│     │  └─ kit/                # Button, Panel, Bubble 등 공통 UI 부품
│     └─ styles/                # 전역 CSS, 폰트, CSS 변수(파스텔 톤)
│
├─ server/                      # Colyseus 멀티플레이 서버 → Node 호스팅
│  ├─ package.json
│  ├─ tsconfig.json
│  ├─ .env.example
│  ├─ (Dockerfile 은 저장소 맨 위 — shared 도 함께 넣어야 해서)
│  └─ src/
│     ├─ index.ts               # defineServer + listen
│     ├─ config/env.ts          # 환경변수 검증 (zod) — 빠지면 시작 시 바로 오류
│     ├─ rooms/
│     │  ├─ VillageRoom.ts
│     │  ├─ schema/VillageState.ts, PlayerState.ts, DecorationState.ts
│     │  └─ systems/movementSystem.ts, socialSystem.ts, interactionSystem.ts, persistenceSystem.ts
│     ├─ auth/
│     │  ├─ verifyJwt.ts        # Supabase JWT 검증
│     │  └─ requireAdmin.ts     # Express 미들웨어
│     ├─ http/
│     │  ├─ routes.ts           # 라우트 등록
│     │  ├─ health.ts           # GET /api/health
│     │  ├─ invites.ts          # POST /api/invites/check, /accept
│     │  ├─ admin.ts            # GET/POST/DELETE /api/admin/invites
│     │  └─ shop.ts             # (8단계)
│     ├─ db/
│     │  ├─ supabaseAdmin.ts    # secret 키 클라이언트 (서버 전용)
│     │  ├─ profiles.ts, villages.ts, invites.ts, inventory.ts, positions.ts
│     ├─ security/
│     │  ├─ rateLimit.ts
│     │  ├─ inviteToken.ts      # 생성(randomBytes 32) + SHA-256 해시
│     │  └─ chatFilter.ts       # 길이·공백·금칙어
│     ├─ scripts/
│     │  └─ bootstrapAdmin.ts   # 최초 관리자 계정 생성 (로컬 실행 전용)
│     └─ test/                  # @colyseus/testing 으로 방 동작 테스트
│        ├─ movement.test.ts    # 속도 상한·벽 통과 불가
│        └─ join.test.ts        # 인증 실패 시 거부, 9번째 입장 거부
│
└─ supabase/
   ├─ config.toml               # Supabase CLI 설정 (`supabase init`으로 생성)
   ├─ migrations/
   │  ├─ 0001_profiles_villages.sql
   │  ├─ 0002_invites.sql
   │  ├─ 0003_inventory_wallet.sql
   │  ├─ 0004_decorations_positions.sql
   │  ├─ 0005_rls_policies.sql
   │  └─ 0006_functions.sql     # redeem_invite, grant_item, shop_buy ...
   └─ seed.sql                  # 개발용 기본 마을
```
(실제 파일 이름은 `supabase migration new` 가 붙이는 타임스탬프 형식을 따른다.)

> **4단계에서 실제로 만든 파일** (위 계획과 이름이 다른 것 포함)
> - 공용: `shared/src/net/protocol.ts`(규약·상수, 계획의 messages.ts), `net/prediction.ts`(예측·보정), `net/interpolation.ts`(보간)
> - 서버: `server/src/index.ts`(시작), `app.ts`(defineServer·/api/health·CORS), `config/env.ts`(환경변수 검사), `auth/accessVerifier.ts`(입장 권한), `rooms/VillageRoom.ts`, `rooms/schema/VillageState.ts`, `rooms/systems/movementSystem.ts`, `rooms/positionMemory.ts`(임시), 테스트는 각 파일 옆 `*.test.ts`
> - 클라: `client/src/net/villageConnection.ts`(계획의 colyseusClient.ts), `net/networkStore.ts`, `net/config.ts`, `net/guestIdentity.ts`(임시), `game/player/RemotePlayers.tsx`, `game/avatar/EmoteBubble.tsx`, `ui/VillageStatus.tsx`
>
> **6단계에서 실제로 만든 파일**
> - DB: `supabase/migrations/20261208000000_auth_invites.sql`
> - 서버: `auth/tokenVerifier.ts`(JWT), `auth/inviteToken.ts`(토큰 생성·해시), `auth/accessVerifier.ts`(방 입장: 토큰 + 구성원), `db/db.ts`(Supabase rpc), `db/pgliteDb.ts`(로컬), `db/villageRepo.ts`, `http/api.ts`, `http/rateLimit.ts`, `services.ts`, `dev/localAuth.ts`·`dev/supabaseStub.sql`(로컬 개발 전용), 테스트 `http/inviteFlow.test.ts`
> - 클라: `auth/supabaseClient.ts`·`authStore.ts`·`pendingInvite.ts`, `api/gameApi.ts`, `screens/`(AuthScreen·NewPasswordScreen·SignedInApp·ForestPanel), `admin/AdminPanel.tsx`. `net/guestIdentity.ts` 는 삭제
>
> **5단계에서 실제로 만든 파일**
> - 공용: `shared/src/net/social.ts`(채팅·인사 규칙), 감정 표현 목록은 `net/protocol.ts` 의 `EMOTES`/`EMOTE_INFO` (계획의 emotes.ts)
> - 서버: `server/src/rooms/systems/socialSystem.ts`(ChatRateLimiter·SocialHistory), 채팅·인사 처리는 `VillageRoom.ts` 의 handleChat/handleGreet
> - 클라: `client/src/social/socialStore.ts`, `ui/ChatWindow.tsx`, `ui/EmotePalette.tsx`(계획의 EmoteWheel.tsx, 알림 SocialToasts 포함), `game/avatar/ChatBubble.tsx`

### 7.1 "이 기능을 고치려면 어디로?" 빠른 표
| 기능 | 주요 파일 |
|---|---|
| 마을 배치 바꾸기 | `shared/src/world/layout.ts` (충돌·렌더링 모두 자동 반영) |
| 나무/건물 모양 | `client/src/game/world/props/`, `places/` |
| 캐릭터 모양 → GLB 교체 | `client/src/game/avatar/models/` + `avatarRegistry.ts` |
| 이동 속도·충돌 규칙 | `shared/src/movement/` |
| 새 감정 표현 추가 | `shared/src/net/protocol.ts`(EMOTES·EMOTE_INFO) → 몸 동작이 있으면 `client/src/game/avatar/useAvatarAnimation.ts` (메뉴·단축키는 자동) |
| 새 서버 메시지 추가 | `shared/src/net/protocol.ts` → `server/src/rooms/VillageRoom.ts`(messages) / `systems/*` → `client/src/net/villageConnection.ts` |
| 새 주민 추가 | `shared/src/data/villagers.ts` |
| 새 아이템 추가 | `shared/src/data/items.ts` |
| DB 컬럼 추가 | `supabase/migrations/` 새 파일 → `server/src/db/*` |
| 초대 규칙 | `server/src/http/invites.ts`, `security/inviteToken.ts` |
| 터치 조작 추가 | `client/src/input/touchInput.ts` (게임 코드 변경 없음) |
| 색감 조정 | `client/src/game/theme/palette.ts`, `client/src/styles/` |

---

## 8. 로컬 개발 환경 실행 방법

### 8.1 준비물
- Node.js 22 이상 (현재 PC 24.12 ✅), npm 10 이상
- 6단계부터: Supabase 계정 + **개발용 클라우드 프로젝트** 1개 (Docker가 필요 없어 초보자에게 쉬움)
  - 선택: Docker Desktop을 설치하면 `npx supabase start` 로 PC 안에 로컬 Supabase도 가능

### 8.2 실행 순서 (2단계 이후 기준)
```powershell
npm install                                # 루트에서 한 번: shared/client/server 모두 설치
Copy-Item client/.env.example client/.env  # 값 채우기
Copy-Item server/.env.example server/.env  # 값 채우기
npm run dev                                # client(5173) + server(2567) 동시 실행
```
- 브라우저: `http://localhost:5173`
- 멀티플레이 확인: 브라우저 창 2개, 또는 같은 와이파이의 휴대폰에서 `http://<PC의 IP>:5173`
- 서버 상태 확인: `http://localhost:2567/api/health`

### 8.3 루트 스크립트 (계획)
| 명령 | 하는 일 |
|---|---|
| `npm run dev` | client + server 동시 실행 (concurrently) |
| `npm run dev:client` / `dev:server` | 하나만 실행 |
| `npm run typecheck` | 전체 타입 검사 |
| `npm test` | shared·server 테스트 (Vitest) |
| `npm run build` | client 빌드 + server 번들 |
| (아직 없음) `npm run db:push` | 계획만. 지금은 Supabase SQL Editor 에 마이그레이션 SQL 을 붙여 실행하거나 `npx supabase db push` 사용 (README "실제 Supabase 연결하기") |
| `npm run admin:bootstrap -w server` | 최초 관리자 생성 |

---

## 9. 배포 구조

```
            GitHub 저장소 (main 브랜치)
              │                    │
     자동 빌드 │                    │ 자동 빌드
              ▼                    ▼
   Vercel (client/)        Node 호스팅 (server/, Dockerfile)
   https://little-forest…   wss://game.…  (Render, 루트 Dockerfile + render.yaml)
              │                    │
              └──────┬─────────────┘
                     ▼
          Supabase 운영 프로젝트 (개발용과 분리)
```

| 대상 | 설정 |
|---|---|
| Vercel | Root Directory: `client`, 빌드는 루트 workspaces 설치 후 `npm run build -w client`, 환경변수 `VITE_*` 등록 |
| 게임 서버 | WebSocket을 지원하고 **계속 켜져 있는** 서비스 필요 (Vercel 서버리스는 불가). Render(Docker) 선택: HTTPS 자동 → `wss://`, `/api/health` 상태 확인, 인스턴스 1개. 무료 플랜은 잠들 수 있음(첫 접속 지연 → 로딩 화면의 "오래 걸려요" 안내). 실행은 `tsx`(운영 의존성) |
| Supabase | 개발/운영 프로젝트 분리. 운영에 같은 마이그레이션 적용. 공개 가입은 켜 둠(입장은 구성원만), 사이트 URL·Redirect URL 설정, 이메일 확인 켜기 |
| 보안 | 서버 CORS는 Vercel 도메인만 허용, Colyseus Playground/Monitor는 운영에서 비활성 |
| 규모 | 8명 × 마을 1개 → 서버 프로세스 1개로 충분 (Redis·다중 서버 불필요) |

---

## 10. 의존성 목록 (2026-12-08 npm 최신 버전 확인)

### shared
| 패키지 | 버전 | 용도 |
|---|---|---|
| (런타임 의존성 없음) | | 순수 TS. 클라·서버가 소스로 가져다 씀 |

### client
| 패키지 | 버전 | 용도 |
|---|---|---|
| `react`, `react-dom` | `~19.3.1` | UI (R3F 9.8이 `<19.4`까지 지원 → 19.3 고정) |
| `three` | `~0.187.0` | 3D 엔진 |
| `@react-three/fiber` | `^9.8.2` | React용 Three.js 렌더러 |
| ~~`@react-three/drei`~~ | — | 3단계에서 제거. `<Html>` 이름표가 그려지지 않고 React 오류를 내서 캔버스 스프라이트 이름표로 대체. 인스턴싱·카메라도 직접 구현. GLB 로딩이 필요해지면 three 의 `GLTFLoader` 를 직접 쓴다 |
| `@colyseus/sdk` | `^0.18.10` | 게임 서버 접속 (옛 `colyseus.js` 아님) |
| `@supabase/supabase-js` | `^2.120.0` | 로그인, 프로필 읽기 |
| `zustand` | `^5.1.0` | UI 상태 관리 |
| `@little-forest/shared` | workspace | 공용 코드 |
| dev: `vite` `^8.4.1`, `@vitejs/plugin-react` `^6.3.1`, `typescript`, `@types/react`, `@types/react-dom`, `@types/three` `~0.187.0` | | 빌드·타입 |

### server
| 패키지 | 버전 | 용도 |
|---|---|---|
| `@colyseus/core` | `^0.18.30` | 게임 서버 본체. (4단계 변경) 묶음 패키지 `colyseus` 는 쓰지 않는 OAuth 플러그인을 함께 설치하고, 그 의존성(`elliptic`)에 보안 경고가 있어 core 만 쓴다 |
| `@colyseus/ws-transport` | `^0.18.5` | WebSocket 연결 |
| `@colyseus/schema` | `^5.0.52` | 동기화 상태 정의 (`schema()` 빌더 사용, 데코레이터 불필요) |
| `express` | `^5.3.0` | REST API (Colyseus `express` 옵션으로 연결) |
| `cors` | `^2.8.6` | 허용 도메인 제한 |
| `@supabase/supabase-js` | `^2.120.0` | DB·Admin API (secret 키) |
| `jose` | `^6.3.0` | Supabase JWT 서명 검증 (JWKS) |
| `zod` | `^4.6.7` | 메시지·요청·환경변수 검증 |
| `@little-forest/shared` | workspace | 공용 코드 |
| dev: `tsx` `^4.23` (개발 실행), `tsup` `^9.0` (배포 번들, shared 포함), `@colyseus/testing` `^0.18.6`, `@types/express`, `@types/cors`, `typescript` | | |

### 루트 (dev)
| 패키지 | 버전 | 용도 |
|---|---|---|
| `typescript` | `^7.0.2` (2단계에서 Vite·Vitest와 함께 동작 확인) | 타입 검사 |
| `vitest` | `^5.1.2` | 테스트 |
| `concurrently` | `^10.1.0` | client+server 동시 실행 |
| `supabase` (CLI) | `^3.5.0` | 마이그레이션 생성·적용 |
| `eslint` `^10`, `prettier` `^3.10` | | 코드 품질 (선택) |

`.env` 파일은 Vite(클라)와 Node 24의 `--env-file`(서버)로 읽으므로 `dotenv`는 쓰지 않는다.

---

## 11. 환경변수 목록

### `client/.env` (브라우저에 그대로 노출됨 → 공개해도 되는 값만)
| 변수 | 예시 | 설명 |
|---|---|---|
| `VITE_SUPABASE_URL` | `https://xxxx.supabase.co` | Supabase 프로젝트 주소. **비워 두면 로컬 개발 모드**(게임 서버의 로그인 흉내) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` | 공개용 키 (구 `anon` 키도 가능). RLS가 보호 |
| `VITE_GAME_SERVER_URL` | `http://localhost:2567` / 운영 `https://game.example.com` | Colyseus·REST 서버 주소 |

### `server/.env` (절대 커밋·공개 금지)
| 변수 | 예시 | 설명 |
|---|---|---|
| `PORT` | `2567` | 서버 포트 |
| `NODE_ENV` | `development` / `production` | |
| `CLIENT_ORIGINS` | `http://localhost:5173,https://little-forest.vercel.app` | CORS 허용 목록(쉼표 구분) |
| `PUBLIC_CLIENT_URL` | `http://localhost:5173` | 초대 링크 만들 때 쓰는 주소 |
| `SUPABASE_URL` | `https://xxxx.supabase.co` | |
| `SUPABASE_SECRET_KEY` | `sb_secret_...` | 서버 전용 관리 키 (구 `service_role`). **프런트 금지** |
| `LOCAL_SUPABASE` | `true` (개발) / `false` | 로컬 개발 모드: PGlite DB + 로그인 흉내. **production 에서 켜져 있으면 시작 거부** |
| `LOCAL_DATA_DIR` | `./.local-data` | 로컬 모드 DB·서명 키 저장 폴더 (gitignore) |
| `INVITE_RATE_LIMIT_PER_MINUTE` | `20` | 초대 확인·사용 요청 IP당 분당 한도 |
| `VILLAGE_CREATOR_EMAILS` | `me@example.com` | 마을을 만들 수 있는 이메일(쉼표 구분). 비우면 "마을이 하나도 없을 때 첫 사용자"만 |
| `TRUST_PROXY` | `0` (로컬) / `1` (Render 등 프록시 뒤) | 믿을 프록시 단계 수. 실제 접속 IP 로 초대 요청 제한 |

> production 에서는 `CLIENT_ORIGINS`·`PUBLIC_CLIENT_URL` 이 `https://` 실제 주소가 아니면 시작을 거부한다. 화면 빌드는 `VITE_*` 에 secret/service_role 키가 있으면 멈춘다 (`client/vite.config.ts`).

> JWT 발급자는 `SUPABASE_URL` + `/auth/v1` 로 계산한다. 4~5단계의 `DEV_AUTH_BYPASS`·`DEV_VILLAGE_IDS` 는 6단계에서 삭제했다.

### 배포 시 등록 위치
- Vercel → Project Settings → Environment Variables: `VITE_*` 만
- 게임 서버 호스팅 → 환경변수: `server/.env` 항목 전부
- 저장소에는 `client/.env.example`, `server/.env.example` 만 (값은 비워 둠)

---

## 12. 임시 데이터와 실제 데이터의 구분

| 단계 | 상태 | 표시 |
|---|---|---|
| 2~3단계 | 캐릭터 정보는 화면 입력값만, 저장 안 함 | 코드 `// TEMP:` 주석 + README "임시" 표기 |
| 4~5단계 | **멀티플레이는 처음부터 실제 Colyseus 서버** 사용. 로그인만 `DEV_AUTH_BYPASS`로 대체 | README에 명시 |
| 6단계~ | Supabase 인증·초대 실연동 ✅, 바이패스 삭제. 개발용 `LOCAL_SUPABASE`(같은 SQL 을 PGlite 로 + 로그인 흉내)는 운영에서 시작 거부 | README에 명시 |
| 7단계 ✅ | 프로필·재화·인벤토리·도감·장식물·위치·개인/마을 설정 DB 저장 (`20261209000000_player_data.sql`). DB 가 기준, 방 상태는 DB 성공 후에만 변경. 위치는 1분 간격(움직인 사람만)+퇴장 시 | ROADMAP 7단계 참고 |
| 8단계 ✅ | 주민 대사·아이템·채집 장소·물고기 확률은 `shared/src/data` 의 정적 "게임 콘텐츠". 만난 횟수·채집 재생 시각·꽃밭은 DB(`20261210000000_villagers_activities.sql`). 주민 위치·행동은 서버 메모리(방이 새로 열리면 집 근처에서 다시 시작) | ROADMAP 8단계 참고 |
| 업데이트 4 ✅ | 나무 베기: 채집 나무가 아닌 나머지 둥근 나무·소나무가 채집 장소 `chopTree`(나뭇가지 10개). 채집 장소가 다시 나타나는 시간은 종류별(`rollRespawnMsFor`: 나무 베기 10~30분, 나머지 15~90초)이고 `GatherSystem` 이 장소를 보고 정한다. 베인 나무는 그루터기만 그리며 충돌체는 그대로(지형 충돌은 서버·클라 공용 정적 데이터) | DB 변경 없음 (기존 `lf_gather_tracked` 로 지급) |
| 업데이트 1 ✅ | 은색 동전 → 분수 소원: 공용 집 안에 동전 자리 3곳씩(채집 장소 `silverCoin`, 5~10분 뒤 다시 나타남). 채집 장소에 공간(`space`)이 생겨 서버가 "지금 그 집 안에 있는지"를 확인한다(마을 채집물도 마을에서만). 개인 집은 집마다 따로 생기는 공간이라 이번에는 넣지 않음. 광장 분수 둘레에서 `THROW_COIN` → `WishSystem` 이 거리·쿨다운(3초)·앉기·낚시를 확인하고 10% "분수의 선물"(도토리 3~8개 또는 네잎클로버)과 멘트를 서버가 정한다. 던지는 동작 `throwCoin` 은 모두에게 보인다 | `20261219000000_wish_fountain.sql`: `wish_events` + `lf_throw_coin` (동전 1개 차감 + 선물 지급 한 트랜잭션, 사건 id 로 중복 차감 방지, service_role 전용) |
| 업데이트 3-A ✅ | 광산 공간과 출입: 공간 id `'mine'`(월드 좌표 (-100, 0) 둘레, `shared/world/mine.ts`). 폭 14 × 깊이 30 동굴, 벽·바위 기둥 충돌체와 범위를 `movementOptionsFor('mine')` 로 서버·클라가 같이 쓴다. 마을 서쪽 외곽의 바위 언덕에 광산 입구(언덕 충돌체). `ENTER_MINE`/`EXIT_MINE` → `HouseSystem.enterMine/exitMine` 이 입구·출구 거리·쿨다운·점프·활동을 확인하고 공간을 바꾼다. 광산 안 좌표는 저장하지 않음(들어가기 전 마을 위치). 마을 전용 활동은 "광산 안에서는…" 으로 거절. 광석은 3-B | 없음 |
| 업데이트 3-B ✅ | 광석 채집: 광석 아이템 6종(분류 `ore`, 판매는 3-C). 광산 안 광석 바위 27곳(`MINE_ORE_ROCKS`, 채집 종류 6가지, space `'mine'`, 깊을수록 귀함 — 금·다이아는 가장 깊은 곳). 보상·재생성 표 `ORE_ROCK_TABLE`(일반 2~5분, 금 5~10분, 다이아 10~20분, 30% 돌멩이 추가). E 한 번 → 곡괭이질(`mine` 동작) `MINE_ACTION_MS` 2.4초를 서버 시계로 기다린 뒤에만 보상 저장. 바위는 시작할 때 맡아 두고, 걷거나 떠나면 멈추고 되돌린다. 캔 자리는 돌무더기(충돌체 유지). 광산 밖에서 광석 id 요청은 거절 | 없음 |
| 업데이트 3-C ✅ | 광산 연출과 상점: 곡괭이가 닿을 때 조각·불꽃·"땅", 바위가 사라지는 순간 같은 광산 모두에게 조각·먼지 + 가까우면 "와그작"(`MineEffects`). 랜턴 일렁임, 광석 점 빛·금·다이아 반짝임, 광산 안 물방울 소리(새소리 대신). 입구 옆 표지판 `sign-mine`, 입장 안내 `MINE_ENTER_MESSAGE`, 가방 '⛏️ 광석' 구역. 광석 판매가 돌 1·석탄 2·구리 3·철 6·금 20·다이아 60 (`SELL_PRICES`) | `20261220000000_shop_sell_ores.sql`: `shop_products` 에 판매 상품 6개 (두 번 실행해도 같음) |
| 업데이트 2 ✅ | 여울·모모·곰돌의 새 퀘스트 6개를 기존 연속 퀘스트 뒤에 (order 5~10): 꽃다발(튤립·데이지) · 낚시 3마리 · 나뭇가지 20 · 분수 소원 3번 · 구리 5·철 3 · 금 1. 새 사건 종류 `fish`·`wish` (광석은 `gather`). 대사의 `{name}` 은 `fillQuestName` 으로 내 이름 | `20261221000000_more_npc_quests.sql`: 정의 추가, 사건 종류 제한 확장, `lf_grant_catch_tracked`·`lf_throw_coin_tracked` (성공과 같은 트랜잭션에서만 진행도, service_role 전용) |
| 업데이트 6-2 ✅ | 퀘스트 일지: 어디서든 Q 키(휴대폰은 📜 버튼, 왼쪽 위 진행 표시를 눌러도)로 "시작 가능 · 진행 중 · 완료" 탭 창을 연다. 서버가 보낸 `QuestState` 만 `buildQuestJournal`(`client/src/quest/questJournal.ts`)로 나눠 보여 준다 — 잠긴 퀘스트는 개수만, 주는 주민 위치는 `findPlaceAt`. 수락·보상은 지금처럼 주민 대화에서. 가구 편집 중 Q 는 키 가로채기가 먼저 받아 회전만, 다른 창·대화 중에는 열리지 않는다 | 없음 |
| 업데이트 6-3A ✅ | 새 주민 4명: 호두🐯(호랑이, (-10.5,-9.5) 숲길 입구~광산 길, "~다구!", 첫 선물 도토리 20) · 코코🐘(코끼리, (-4.5,6) 분수~연못, "~지요, ~하렴", 네잎클로버 1) · 루루🦘(캥거루, (-2.5,19) 다리~꽃밭 길목 서쪽 — 꽃 채집 자리를 피해서, "통! 통!", 꽃씨 2) · 망고🐵(원숭이, (3,-9) 열매 나무 옆, "우끼끼!", 사과 2). 모델은 `PrimitiveAnimal` 의 종별 부품(+ 몸 부품 `Body`: 줄무늬·주머니), 코끼리 코는 `rig.trunk` 로 흔들림, 캥거루는 두 발 모아 통통. 대사·가방 상황 대사는 `villagers.ts`. 서버는 `VILLAGERS` 를 그대로 읽어 산책·대화 처리 | 없음 (`villager_friendship.villager_id` 는 형식만 확인) |
| 업데이트 6-3B ✅ | 새 주민 퀘스트 4개를 연속 퀘스트 뒤에 (order 11~14): 망고 과일 바구니(사과 3·산딸기 3, 45) · 루루 꽃 배달 준비(코스모스 3·들꽃 3, 45) · 호두 용감한 광부(철 광석 3, 60) · 코코 옛 소원 다시 빌기(동전 2번, 50). 기존 사건 `gather`·`wish` 만 사용. 10번 곰돌의 끝인사가 망고를 안내하고, 14번 코코가 마무리 인사. 퀘스트 창은 `QUESTS` 를 읽어 그대로 보인다 | `20261223000000_new_villager_quests.sql`: 정의·목표 추가만 (두 번 실행해도 같음, `20261222000000` 은 반려동물 자리) |
| 업데이트 6-1A ✅ | 반려동물 5종(`shared/src/data/pets.ts`)을 포근이 상점 '반려동물 🐾' 탭에서 도토리로 산다 (같은 종류는 하나, 메시지 `PET_BUY` → 결과 `SHOP_RESULT` type `pet`). 가방 '반려동물' 탭에서 데리고 다닐 한 마리를 고른다 (`SET_ACTIVE_PET`). 내 목록은 `MY_PETS` 로 나에게만 (입장·구매·변경 때, `petSystem.ts`). 반려동물 구매는 퀘스트 진행도를 올리지 않는다 | `20261222000000_pets.sql`: `owned_pets`(내 것만 읽기), `player_progress.active_pet`(가진 것만, FK), 상품표에 `pet_*` 5개(거래 종류 `pet`), `lf_shop_buy_pet`·`lf_set_active_pet`·`lf_my_pets` (service_role 전용) |
| 업데이트 6-1B ✅ | 데리고 다니는 반려동물이 주인을 따라다닌다. `PlayerState.pet`(서버만 바꿈: 입장 때 DB `active_pet`, 구매·가방에서 바꿀 때)으로 모두에게 보이고, **위치는 보내지 않는다** — 각 화면이 그려진 주인 위치(`client/src/game/pets/ownerPoses.ts`)를 보고 `petFollow.ts` 로 따라간다 (뒤쪽 1.2, 6 이상 멀면 곁으로, 공용 충돌체로 밀어냄, 앉으면 발치·낚시면 옆에서 구경). 모델은 `PetModel.tsx`(기본 도형, 발밑 동그라미 그림자 1개). 같은 공간의 주인 것만 그린다 → 집·광산도 함께 | 없음 |
| 업데이트 6-1C ✅ | 반려동물 쓰다듬기: 가까이 가면 "🐶 강아지 쓰다듬기"(남의 반려동물은 "○○의 …") → `PET_INTERACT`(주인 sessionId 만) → 서버가 같은 공간·주인과의 거리(`PET_INTERACT_SERVER_RANGE`, 반려동물 위치는 화면마다 그리므로 주인 기준)·1.5초 쿨다운 확인 후 반응(하트·폴짝·꼬리·울음소리)을 골라 **같은 공간 사람들에게만** `PET_REACTION`. 반려동물은 다른 상호작용 대상이 없을 때만 대상이 된다 (늘 곁에 있어서 낚시·분수·문·주민 대화를 가로막지 않게). 간식 주기는 이번에 넣지 않았다: 사과·산딸기를 줄이는 DB 함수(새 마이그레이션)가 필요하고, 그 아이템이 퀘스트 11번 목표·판매 상품이라 함께 확인할 것이 많아서 | 없음 |
| 업데이트 7-A ✅ | 아침·낮·밤: 내 기기 시계 기준 아침 5~11시·낮 11~18시·밤 18~5시, 시간대 시작 후 30분 동안 섞임 (`client/src/game/environment/dayNight.ts`). `DayNightDriver` 가 매 프레임 `sceneLook`(하늘·안개·해/달빛·반사광·구름·별·불빛)을 정하고 각 부분이 읽는다. 밤 불빛은 공용 재질(`nightGlow.ts`)을 한꺼번에 바꿈 → StaticMerge 로 합쳐진 가로등·창문도 같이 켜짐. 설정의 시간대(자동·아침·낮·밤 고정)는 브라우저(localStorage)에만 저장. 집 안·광산은 그대로 | 없음 |
| 업데이트 7-B ✅ | 시간대별 배경음악: 곡 데이터를 `client/src/sound/songs.ts` 로 분리 (아침 "이슬 맺힌 아침" C장조 84BPM / 낮 "작은 숲의 오후" 원래 곡 / 밤 "반딧불 자장가" G장조 3/4 60BPM, 모두 WebAudio 합성 오리지널). `MusicPlayer` 가 곡(BPM·박자·음표·크기·번갈아 쓰는 악기)을 받아 재생, 새 악기 오르골·새소리. 시간대가 바뀌면(`setMusicPhase`) 새 재생기를 만들어 4초 크로스페이드, 작아지던 재생기는 끝나면 정리. 음악 켜기·크기 설정은 그대로 | 없음 |
| 업데이트 7+ ✅ (추가) | 나무 베기에 시간: `CHOP_ACTION_MS` 4초(도끼질 4번). 서버가 광석 캐기와 같은 대기(`waitTimedAction`)로 시간이 지나야 보상, 걸으면 멈추고 나무는 그대로. 베는 동안은 `claim(spotId, false)` 로 서버 안에서만 맡아 두어 모두의 화면에 나무가 서 있고, 다 베면 `showDepleted` 로 쓰러진다. 화면은 방 상태의 위치·동작으로 베고 있는 나무를 짐작해(`chopState.ts`) 도끼가 닿을 때마다 흔들고 나무 조각을 튀긴다. 소리·배경음악·시간대 설정은 가방 → Esc 메뉴 "소리·시간대" 로 옮김 (`SoundSettings.tsx`, 저장 방식은 그대로) | 없음 |
| 업데이트 8-1 ✅ | 미니맵: 표시 규칙은 순수 함수 `client/src/game/minimap/minimapModel.ts` (공간별 범위 `minimapFrameFor` — 마을 섬·광산·집 안, 북쪽(-z) 위 좌표 변환, 같은 공간만 점으로·범위 밖은 가장자리로, 배경 도형은 `layout.ts`·`MINE`·`getHouseInterior` 에서). `ui/Minimap.tsx` 가 오른쪽 위 동그란 미니맵(140px, 터치 100px)과 큰 지도를 canvas 2D 로 그린다: 배경은 공간이 바뀔 때 한 번만 오프스크린에, 점은 rAF 에서 약 12번/초로 `localPose`·`ownerPoses`·`villagerShown` 을 직접 읽어 그림 (React 상태 아님). 나 초록 #2ecc71 + 방향, 친구 연한 초록, 주민 노랑, 몬스터 빨강(3-A 에서 `readMonsterPositions` 연결). `M` 키·미니맵 누르기로 큰 지도 (`minimapKeys.ts`, 열려 있으면 캐릭터 멈춤), 대화·가구 편집 중에는 흐리게. 메뉴 "미니맵 보기" = 설정 `minimapOn` (계정 settings jsonb, 없으면 켜짐) | 없음 |
| 업데이트 8-3A ✅ | 모험의 숲: 새 공간 `'adventure'` (`shared/src/world/adventure.ts`, 원점 (0,-140), 44×64, 입구 쪽부터 풀밭→숲→깊은 숲). 나무·바위는 시드로 정해진 `ADVENTURE_PROPS`(둘 사이 틈 1.3 이상 → 어디든 걸어서 닿음) + 울타리 = `ADVENTURE.colliders`, `movementOptionsFor('adventure')` 로 서버·예측 이동이 같은 충돌. 마을 북쪽 숲 가장자리 나무 아치 `ADVENTURE_GATE`(기둥 둘은 마을 충돌 목록) 앞에서 E → `ENTER_ADVENTURE`/`EXIT_ADVENTURE` (광산과 같은 `HouseSystem` 검사, 숲 안 좌표는 저장 안 함, 재접속 때 이어받음). 몬스터 4종 정의 `shared/src/data/monsters.ts`(말랑이·가시콩·버섯도깨비·돌돌이, 구역별 자리 14곳, 보상 `monsterReward` 는 3-B 용). 서버 `MonsterSystem`: `VillageState.monsters`, 숲에 아무도 없으면 멈춤, 초당 10번 어슬렁→AGGRO 6 안이면 쫓기→1.4 안이면 공격 몸짓(`seq`, 1.5초 쿨다운, 데미지 없음)→자리에서 LEASH 12 넘으면 돌아가며 체력 회복. 클라: `AdventureForest`(구역별 바닥·잎 색, 깊을수록 짙은 FogExp2), `Monsters`/`MonsterModel`(주민처럼 따라가며 그림, 통통·종종걸음·화난 눈썹·갓 부풂·박치기, 쫓을 때만 체력바), 미니맵 숲 배경·출구·마을 ⚔️·몬스터 빨간 점(`monsterShown`) | 없음 |
| 업데이트 8-3B ✅ | 모험의 숲 전투: 수치·판정 `shared/src/data/combat.ts` (HP 100·MP 40·맨손 2, 기본 공격 = 앞 부채꼴 100°·1.9 안 가장 가까운 하나·600ms, 회오리 베기 = MP 10·반지름 2.6 모두·×1.8·3초, `attackTargets`·`damageRoll`·`incomingDamage`·`regenTick`·`fountainRevivePoint`). `ATTACK {}`/`SKILL {skillId}` 는 의도만 → 서버 `CombatSystem` 이 숲 안·기절·앉기·쿨다운·MP 확인 후 **서버가 아는 위치·방향**으로 대상·데미지 계산 → 같은 공간에 `COMBAT_HIT`. `MonsterSystem` 은 공격 순간 `onAttack` → `PLAYER_HURT`, 맞으면 움찔(`hurt`)·때린 사람을 쫓음, HP 0 이면 `dead`→20~40초 뒤 다시. `PlayerState.hp/maxHp/mp/maxMp`(DB 저장 안 함, 재접속하면 가득 — 벌칙이 없어 괜찮음), HP 0 = 기절 → 이동 무시 → 3초 뒤 분수 옆에서 50%. 마을·집·광산에서만 3초마다 3% 회복. 잡으면 때린 사람 **모두** 각자 `lf_monster_reward`(사람마다 사건 id, 사람별 차례 저장, 실패하면 같은 id 로 한 번 더) → `MONSTER_REWARD`. 클라: 마우스 오른쪽 버튼만 카메라·왼쪽 클릭은 숲에서 공격(`pointerRole`, 터치는 그대로), `J`·`Shift`(`combatKey`, repeat·조합 무시), 연출은 `combatFx` 모듈 변수(휘두르기·번쩍·숫자·퐁·🪙), HP·MP 바·⚔️🌀 버튼은 숲에서만(`CombatHud`), 다른 사람 머리 위 HP 바·💫, HUD·가방에 🪙 개수. `1`·`2` 키는 업데이트 4 에서 | `20261224000000_adventure_combat.sql`: `monster_kills`(같은 사건 한 번만), `lf_monster_reward`(보상 → `lf_grant_reward` → `lf_quest_record(..., 'hunt')` 한 트랜잭션), 퀘스트 사건 종류에 `'hunt'` 추가 |
| 업데이트 8-3C ✅ | 대장장이와 장비: 정의 `shared/src/data/equipment.ts` (등급 0~5 = 없음·나무·구리·철·금·다이아, 칼 공격력 2·5·9·14·20·28, 갑옷 최대 HP +0·20·40·70·100·150 / 방어 0·1·2·4·6·9, `EQUIPMENT_RECIPES` — 등급이 오를수록 은색 동전·나뭇가지·광석이 모두 늘어남(사용자 요청으로 문서 표보다 늘림), `nextRecipe`·`checkRecipe`·`combatStats`). 3-B 의 `combatStatsFor(weaponTier, armorTier)` 가 장비로 계산. 새 주민 뚝딱(`ttukttak`, 비버, `FIRST_GIFTS` 나뭇가지 5)과 야외 대장간 `shared/src/world/smithy.ts`(광산 입구 남쪽, 텃밭 너머 서쪽 외곽 — 텃밭 물 주기와 E 가 겹치지 않게 떨어뜨림, 화덕·모루·작업대 = 마을 충돌 목록, 장소 이름 "대장간", 미니맵 🔨). `SMITH_OPEN`/`SMITH_CRAFT {requestId, slot, toTier}` 는 의도만 → 서버 `SmithSystem` 이 마을인지·뚝딱과 가까운지(`SMITH_RANGE`)·앉기/낚시·지금 등급 + 1 인지 확인 → DB. 성공하면 `PlayerState.weaponTier/armorTier`(uint8) 와 최대 HP 를 바로 바꿈(`CombatSystem.applyEquipment`) → 같은 공간 사람 화면에 칼·갑옷. 입장할 때 `lf_my_equipment` 로 읽어 넣음(못 읽으면 맨손). 클라: `SmithyPanel`(지금 장비·다음 단계 카드·가진 수/필요 수·능력치 변화·반짝), `smith/smithModel.ts`, `Equipment.tsx`(칼 = 숲에서는 오른손, 마을에서는 등 / 갑옷 = 가슴판 + 어깨판, 등급 색), 뚝딱 모델(`PrimitiveAnimal` 의 `beaver`), `Smithy.tsx`(숨 쉬는 화덕 빛·불똥은 ref), 가방 '⚔️ 장비' 구역 | `20261225000000_blacksmith.sql`: `player_equipment`(내 것만 읽기, 쓰기는 함수로만), `smith_recipes`(= `equipment.ts`, 일치 테스트), `smith_trades`(같은 요청 한 번만), `lf_my_equipment`, `lf_smith_craft`(장비 행 잠금 → 같은 요청이면 앞 결과 → 등급 확인 → 재료 잠금·확인 → 모두 차감 → 등급 올림 → 기록, 하나라도 모자라면 아무것도 안 바뀜) |
| 업데이트 8-4 ✅ | 복숭아·레몬: 아이템 `peach`·`lemon`(과일)·`peach_seed`·`lemon_seed`(씨앗), 회복 `shared/src/data/consumables.ts` (`CONSUMABLES` peach HP 40 · lemon MP 25, `EAT_COOLDOWN_MS` 1000, `eatBlockedReason`·`applyConsumable`). `USE_ITEM {requestId, itemId}` 는 의도만 → 서버 `ConsumableSystem` 이 먹을 수 있는 아이템·모험의 숲 안·기절/앉기 아님·쿨다운·이미 가득(가득이면 DB 를 부르지 않음) 확인 → DB 1개 차감 → HP/MP 올림(최대치까지) + `PlayerState.action = 'eat'`(`PLAYER_ACTIONS`) → 결과 `USE_ITEM_RESULT`. 클라: 숫자 키 분기 `digitKeyAction`(숲 안 1·2 = 먹기, 3~7 감정 표현 / 밖에서는 1~7 감정 표현), `tryEat`, 🍑·🍋 버튼, 가방 "먹기", 냠냠 자세·💗/💙 팝업. 텃밭 `GARDEN_CROPS`(꽃씨 → 해바라기, 복숭아 씨앗 → 복숭아, 레몬 씨앗 → 레몬), `GARDEN {plotId, action, seedId?}`(없으면 꽃씨) — 서버가 씨앗을 표에서 확인하고 작물을 정해 기존 `lf_garden_plant(…, p_seed, p_flower)` 그대로 부름(DB 변경 없음), 거둘 때 저장된 작물로 `harvestReward(seed, random)`. 클라 `SeedPicker`(씨앗이 두 종류 이상일 때) · `gardenSeeds.ts` · `Garden.tsx` 의 `FruitTree`. 포근이 잡화 `COIN_SHOP_PRICES`(peach·lemon 3, 씨앗 2 🪙) + `COIN_SHOP_BUY` → `ShopSystem.buyWithCoins`(가구 구매와 같은 확인, 퀘스트·`onTradeCompleted` 없음) → `SHOP_RESULT` type `'coin'`, 화면 '잡화 🪙' 탭. 몬스터 씨앗 드롭(5%)은 아이템이 생겨 자동으로 켜짐 | `20261226000000_peach_lemon.sql`: `coin_shop_products`(= `COIN_SHOP_PRICES`, 일치 테스트), `coin_shop_trades`, `lf_coin_shop_buy`(진행도 행 잠금 → 같은 요청이면 앞 결과 → 상품·수량 → `silver_coin` 잠금·확인 → 차감 → 가방·도감 → 기록), `consumable_uses` + `lf_use_consumable`(가방 행 잠금 → 같은 요청이면 앞 결과 → 1개 차감 → 기록). 도토리 `shop_*`·퀘스트에는 영향 없음 |
| 업데이트 8-2 ✅ | 오늘의 부탁: 정의 `shared/src/data/dailyQuests.ts` (템플릿 16개 — 목표 `gather`·`sell`·`fish`·`wish`·`hunt`·`deliver`, 보상 도토리 + 은색 동전, 주민 태그·주민별 대사 `linesByVillager`). 하루 = 한국 시간 자정(`dailyKey`, +9시간 계산). `pickDailyBoard(마을 id, 날짜)` 는 결정적 난수라 같은 마을·같은 날이면 모두 같은 4명·같은 부탁: 마을마다 섞은 11명 원형 순서에서 날 수 D 의 [4D…4D+3] 자리(11·4 서로소 → 어제와 안 겹치고 사흘이면 모두 등장), 부탁은 그 주민 태그 중 안 쓴 것. `DAILY_START`/`DAILY_CLAIM {villagerId}` 는 의도만 → 서버 `DailyQuestSystem` 이 연속 퀘스트와 같은 거리·공간 확인(`villagerRequestBlocked`) + 오늘 게시판에 있는 주민인지 확인하고 템플릿을 정해 DB 로. `DAILY_STATE {day, resetAt, board}` 는 나에게만: 입장·받기·보고 뒤, 사건 뒤(`afterTrackedEvent` — 오늘 active 부탁이 있는 사람만 다시 읽음), 1분마다 날짜가 바뀌었으면 모두에게. 클라: 같은 퀘스트 창을 `panel.daily` 로 씀(`questStore`·`questActions`), 계산은 `client/src/quest/dailyJournal.ts`(deliver 는 가방 수량으로 보고 가능 표시), 대화 끝 "📋 오늘의 부탁 듣기"(다른 마지막 버튼이 없으면 E 로도), 퀘스트 창 네 번째 탭·카운트다운, 왼쪽 위 "📋 오늘의 부탁 n/4", 주민 머리 위 📋/❗(`DailyMark`) | `20261227000000_daily_quests.sql`: `daily_quest_templates`·`daily_quest_objectives`(= `dailyQuests.ts`, 일치 테스트), `player_daily_quests`(사용자·날짜·주민, 연속 퀘스트의 하나만 제한과 무관), `daily_quest_events`(사건×주민 한 번만), `lf_daily_record`(오늘 active 부탁에 반영), `lf_quest_record` 를 `create or replace`(입력·반환 같음, 맨 앞에서 `lf_daily_record`), `lf_daily_get_state`·`lf_daily_start`(DB 오늘과 날짜가 다르면 `wrong_day`)·`lf_daily_claim`(세는 목표 확인 → deliver 가방 잠금·확인 → 차감·도토리·🪙·완료를 한 블록에서, 실패하면 아무것도 안 바뀜) |
| 업데이트 8 수정 ✅ | 퀘스트·오늘의 부탁을 받을 때 가방에 있는 재료부터 센다: `gather` 목표는 수락 순간 가방 수량(목표 수까지)으로 시작하고 재료는 가져가지 않는다. 그 뒤로는 지금처럼 채집 사건마다 오름. 판매·구매·낚시·소원·사냥은 지난 일을 셀 수 없어 0 에서, `deliver` 는 원래대로 보고할 때 가방 확인. 바로 다 채우면 시작부터 `ready_to_claim`. 서버·화면 코드는 그대로 (DB 가 돌려주는 상태를 그대로 보여 줌) | `20261228000000_quest_start_from_bag.sql`: 도우미 `lf_quest_bag_start`(아무도 직접 못 부름), `lf_quest_start`·`lf_daily_start` 를 같은 입력·반환으로 `create or replace` (가방은 `lf_quest_lock` 이 진행도 행을 잠근 뒤 읽음) |
| 업데이트 10 ✅ | 숲의 시계·계절·날씨: `shared/src/data/gameTime.ts` (`GAME_HOUR_MS` 2분, 하루 48분, `DAYS_PER_SEASON` 30 = 실제 24시간, `GAME_EPOCH_MS` = 봄 1일 06:00, `gameTimeAt`·`weatherAt`(4게임시간 칸의 해시 → 결정적, 서버·DB 불필요)). 화면은 `serverNow()`(GATHER_STATE 의 serverNow 로 맞춘 시계)로 계산해 모두 같은 시간·날씨. `DayNightDriver` 가 게임 시각으로 아침·낮·밤, 흐림은 매 프레임 기본 모습 복사본에 더함, `Weather.tsx`(카메라 주변 빗줄기 LineSegments·눈 Points), `seasonLook.ts`(onBeforeCompile 로 잎·풀 색에 계절 색조 uniform), `ForestClock` HUD. 요리: `cooking.ts`(8가지, `COOK_ACTION_MS` 1.8초), `world/kitchen.ts`(x 18.5·z 2.5, `COOK_RANGE` 2.6, 마을 충돌), `COOK {requestId, recipeId}` → 서버 `CookingSystem`(막힘 확인 → action `cook` → 1.8초 뒤 그대로 서 있는지 → DB) → `COOK_RESULT`. 요리는 `CONSUMABLES` 에 추가(숲에서만, 두 수치 요리는 둘 다 가득일 때만 막음)·`SELL_PRICES` 에 추가. 도감 보상·칭호: `collectionRewards.ts`(9개, 칭호 id = 보상 id), `COLLECTION_CLAIM`/`SET_TITLE` → `CollectionSystem` → `COLLECTION_STATE`/`COLLECTION_RESULT`, `PlayerState.title`(이름표 위 리본) | `20261229000000_cooking_collection_titles.sql`: `cook_recipes`·`cook_ingredients`(= `cooking.ts`)·`cook_trades`·`lf_cook`(진행도 잠금 → 같은 요청이면 앞 결과 → 재료 잠금·확인 → 차감 → 요리 지급), `consumable_items`(= `CONSUMABLES`) + `lf_use_consumable` 같은 입력·반환으로 교체, 요리 판매 `shop_products`, `collection_rewards`·`collection_reward_items`(= `collectionRewards.ts`)·`collection_reward_claims`, `player_progress.active_title`, `lf_collection_state`·`lf_collection_claim`(첫 칭호 자동)·`lf_set_title` |
| 업데이트 12 ✅ | 섬 넓히기: `WORLD` 잔디 42·해변 46·걸을 수 있는 반지름 40.5, 예전 섬 `CORE_RADIUS` 30. `layout.ts` 는 예전 것과 새 것을 나눠 둔다 — `CORE_PATHS`+`OUTER_PATHS`=`PATHS`(`coast-loop` 반지름 36.5 닫힌 원 48점, `to-pine-hill`, `to-orchard`), `CORE_DECOR`+`OUTER_DECOR`=`DECOR`(새 종류 `lighthouse`, 충돌 반지름 1.25), `RIVER.corePoints`(예전 강) / `RIVER.points`(새 가장자리까지), `STEPPING_STONES`(colliders.ts 가 다리와 같은 방식으로 강 충돌을 비움), 새 장소 5곳. `props.ts` 는 안쪽 땅을 예전 배치(`CORE_GROUND`)로 똑같이 만든 뒤 `addOuterLand`(시드+12, 각도로 나눈 `OUTER_ZONES` 솔숲·과수원·들꽃 언덕, `ORCHARD_ROWS` 열매 나무 줄)로 바깥 땅을 뒤에 붙인다. 땅 채집 8번부터는 `OUTER_GROUND_SPOTS`. 앉을 수 있는 벤치 = 모든 `bench`. 화면: `SteppingStones.tsx`, `Decor.tsx` 의 `Lighthouse`, 그림자 범위가 내 쪽으로(`environment/shadowWindow.ts`, `Lighting.tsx` 의 `followShadow`), 미니맵 🗼 | 없음 |
| 업데이트 14 ✅ | 광산·모험의 숲 입구 옮기기: `MINE_ENTRANCE` 각도 190°·반지름 32(정면 = 광장), `ADVENTURE_GATE` 각도 -135°·반지름 33.3(정면 = 둘레길, `rotY = atan2(x, z)`). 옛 자리는 `LEGACY_MINE_ENTRANCE`·`LEGACY_ADVENTURE_GATE`(테스트용). 새 길 `ROUTE_PATHS`(`to-mine` = 주민 마을 길에서 갈라져 굴 앞까지, `mine-to-coast` = 둘레길 -162°까지), 새 표지판 `ROUTE_DECOR`(`sign-mine` 옮김). 나무·꽃 배치는 업데이트 12 때의 길·소품(`LEGACY_LAYOUT_DECOR` 포함, `ROUTE_*` 제외)으로 그대로 만든 뒤 `blocksRoute` 에 걸리는 것만 뺀다 → 남은 나무 id·자리 그대로(솔숲 소나무 3그루만 빠짐). 저장 위치는 바꿀 필요 없음(예전 입구 자리는 빈 땅, 입장 때 `resolveCollisions`). 휴대폰 감정 표현 메뉴: `ui/emoteMenuFit.ts` 가 펼친 메뉴를 화면 안으로 밀어 넣음 | 없음 |
| 업데이트 11 ✅ | 주민 인사: `shared/src/data/villagerTalk.ts`(`MORE_GREETS` 시간대 추가분, `SEASON_GREETS`, `WEATHER_GREETS`), `villagers.ts` 의 `greetingPool`·`pickDialogue`(새 선택값 `season`·`weather`·`lastGreeting`·`random`). 서버 `Activities.talk` 이 DB 시각으로 계절·날씨를 계산하고, 직전 첫 마디를 `lastGreeting` 맵(메모리, `userId:villagerId`)에 둔다. 화질: `client/src/game/quality/qualityLevels.ts`(`buildQualityLevels`, `useQualityStore.shadow`, `applyShadowSize`, localStorage `lf.quality`), `AdaptiveQuality` 가 단계 이동, `Lighting`·실내 조명이 그림자 크기를 따름, `GameCanvas` 가 저장된 단계·안티에일리어싱으로 시작 | 없음 |
| 업데이트 19-A ✅ | 반려동물 돌봄 — 간식·이름·친밀도: 규칙 `shared/src/data/petCare.ts` (`PET_TREATS` 종류별 좋아함/보통 → 친밀도 +4/+2, 하루 간식 5개, `AFFINITY_LEVELS` [0,20,60,150,300] = ♥1~5, 쓰다듬기 +1 하루 10점, `validatePetName` = 캐릭터 이름 규칙, 단계별 쓰다듬기 반응 `petTouchReactions`). `OwnedPet` 에 `affinity·treatsToday·touchToday`(없으면 0). `PET_FEED {requestId,itemId}`·`PET_RENAME {kind,name}` 는 의도만 → 서버 `PetCareSystem`(`server/src/rooms/systems/petCareSystem.ts`) 이 데리고 다니는 내 반려동물·간식표·기절/앉기/낚시 아님·쿨다운 2초·오늘 한도(메모리에서 알면 DB 를 부르지 않음)·한 사람 한 번에 하나 확인 → DB → `MY_PETS`(친밀도 포함)·`PET_CARE_RESULT`·같은 공간에 `PET_REACTION`(eat/love, 단계가 오르면 shower). 반려동물 위치는 서버가 모르므로 모두 주인·`PlayerState.pet` 기준. `PlayerState.petName` 은 `showPet(userId, kind, name)` 로 동기화(이름이 있는 반려동물만 머리 위 작은 이름표, 14 안에서만). 내 반려동물 쓰다듬기는 친밀도가 오르고 단계가 오를수록 반응이 늘어난다(남의 반려동물은 예전 그대로). 클라: 🐾 `PetBar`(간식 고르기·이름 짓기, 새 키 없음), 가방 반려동물 탭의 ♥·다음 단계 막대·오늘 간식, `Pets.tsx` 새 반응(냠냠·빙글·앉기·하트 샤워·한마디), 효과음 `munch`·`levelUp` | `20270101000000_pet_care.sql`: `owned_pets.affinity`, `pet_treats`(= `PET_TREAT_ITEMS`, 일치 테스트), `pet_care_daily`(하루 기록, 19-B 용 `plays`·`digs` 칸 포함), `pet_care_events`(같은 요청 한 번만), `lf_pet_feed`(가방 행 잠금 → 같은 요청이면 앞 결과 → 간식표·가진 반려동물·한도 확인 → 1개 차감·친밀도·기록을 한 트랜잭션에서, 실패하면 아무것도 안 바뀜)·`lf_pet_touch`(쓰다듬기·공놀이 공용)·`lf_pet_rename`, `lf_pets_json` 은 같은 키에 새 키만 더해 `create or replace`. 새 표는 service_role 만 (RLS), 연속 퀘스트 진행도·상점·오늘의 부탁은 영향 없음(테스트) |
| 업데이트 19-B ✅ | 반려동물 보물 찾기·공놀이: 규칙 `shared/src/data/petCare.ts` (`TREASURE_WALK_DISTANCE` 80 걸을 때마다 `treasureChance`(0.30+0.05×(♥-1)) 로 발견, 하루 줍기 한도 `TREASURE_DAILY_CAP` [3,3,4,5,6], 60초 안에 `TREASURE_CLAIM_RANGE` 2.5 안에서 줍기, 보상표 `PET_TREASURE_TABLE`+`rollTreasure`, 공놀이 `PET_PLAY_*` 쿨다운 6초·하루 10점, `fetchPlan(kind, seed)`·`fetchPoints`·`ballAt` 순수 함수). 반응 `dig`·`fetch` 추가(`PetReactionEvent.seed?`, 모르는 반응은 예전 화면이 그대로 무시). 서버 `PetTreasureSystem`(`server/src/rooms/systems/petTreasureSystem.ts`): 주인이 마을 야외(`space ''`)에서 서버 틱마다 움직인 거리를 세어(틱당 3 넘는 이동=순간이동은 제외) 한 사람에 하나의 보물 자리를 주인 앞 1.8 에 만들고 주인에게만 `PET_TREASURE`·같은 공간에 `PET_REACTION dig`; `PET_TREASURE_CLAIM {requestId, spotId}`(보상·좌표 필드는 스키마가 버림)는 내 자리·만료·같은 공간·거리·기절/낚시/앉기 아님을 확인하고 **보상은 서버가 `rollTreasure` 로 뽑아** DB 에 넘긴다. 못 주운 보물은 벌칙 없이 사라지고 한도는 주운 순간에만 깎인다. `PetCareSystem.play`(`PET_PLAY`): 쿨다운 뒤 `fetch`+서버가 정한 seed 를 같은 공간에, 친밀도 +2(하루 10점, 찬 뒤에도 놀 수 있고 DB 안 부름; 쓰다듬기와 같은 `earn` 사용). 클라: `petFollow.ts` 에 `fetch` 상태(run→dawdle(고양이)→grab→return→drop, 주인이 `FETCH_ABANDON_DISTANCE` 10 넘게 멀어지면 공을 놓고 따라옴), `Pets.tsx` 의 공·흙먼지(ref/useFrame), `petTreasureStore`·`TreasureSparkle`(땅 위 ✨, `nearestPet` 이 보물을 먼저 `E` 대상으로), `PetBar` 🎾, 효과음 `dig`·`treasure`·`ball` | `20270102000000_pet_treasure.sql`: `pet_care_events.reward`, `lf_pets_json` 에 `playsToday`·`digsToday` 만 더해 `create or replace`, `lf_pet_treasure`(같은 요청이면 앞 보상 그대로 → 가진 반려동물·오늘 줍기 한도·보상 모양 확인 → `lf_grant_reward`(도감 포함)·친밀도 +3·기록을 한 트랜잭션에서, 한도 넘으면 아무것도 안 바뀜, service_role 만) |
| 업데이트 20-A ✅ | 집 발코니 개인 밭: 같은 공간 `home:<id>` 안에 뒤 벽 바깥 폭 10×깊이 3 구역 (`shared/src/world/balcony.ts` `BALCONY`·`balconyBounds`·유리문 `BALCONY_DOOR_FRONT`, `makeInterior(…, balcony)` 가 뒤 벽 유리문 틈과 이동 범위를 넓힘, `HouseInterior.balcony`). `buildHomeInterior` 는 `balconyBuilt` 이고 유리문 앞을 가구가 막으면 거절 (가구 놓기 범위는 그대로, 서버 편집 검사도 같은 함수). 규칙 `shared/src/data/homeFarm.ts` (`BALCONY_BUILD_COST` 200, `HOME_GROW_MS` 10분, `HOME_PLOTS` hp-0~hp-5, 단계는 마을 `plotStage`·보상은 `harvestReward`·씨앗은 `GARDEN_CROPS` 재사용). 메시지 `HOME_BALCONY_BUILD {requestId}`·`HOME_PLOT_PLANT {requestId,plotId,seedId}`·`HOME_PLOT_WATER`·`HOME_PLOT_HARVEST {requestId,plotId}` (그 밖의 필드는 스키마가 버림), 이벤트 `HOME_FARM` (그 집 안 사람에게만: 주인·손님). 서버 `HomeFarmSystem`(`server/src/rooms/systems/homeFarmSystem.ts`): 주인이 자기 집 안에 있을 때만 (손님은 구경만), 칸 거리·기절/앉기/하던 일·쿨다운 0.5초·한 사람 한 번에 하나 확인 → DB(`db/homeFarmRepo.ts`), 작물·보상은 서버가 표에서 정함. 밭은 집에 들어올 때 읽어 메모리에 두고 나가면 지운다 (마을 `garden_plots`·`activities.garden` 과 상태는 완전히 분리). 클라: `homeFarmStore`·`homeFarmModel`(단계·버튼·유리문 상태 순수 함수), `Balcony.tsx`(유리문·바닥·난간·화분, 마을 `PlotPlant` 재사용), 발코니에 서면 뒤 벽이 반투명, 심기는 `SeedPicker` 재사용 | `20270103000000_home_balcony_farm.sql`: `personal_homes.balcony_built`, `home_plots`, `home_farm_events`(같은 요청 한 번만), `lf_home_layout_json` 에 `balconyBuilt` 만 더해 `create or replace`, `lf_home_build_balcony`·`lf_home_plots`·`lf_home_plot_plant/water/harvest` (모두 service_role 만, 실패하면 아무것도 안 바뀜, 거두기는 DB 시각으로 다 자랐는지 확인하고 `lf_grant_reward` 로 도감까지) |
| 업데이트 20-B ✅ | 도토리 실용품: `shared/src/data/shop.ts` 의 `ACORN_GOODS`(→ `ACORN_GOODS_PRICES`·`ACORN_GOODS_DAILY_MAX`·분류 몬스터/농사/요리), 새 아이템·`CONSUMABLES`(물약·주먹밥)·새 요리 3개(`cooking.ts`, 판매가 ≤ 재료값). `GOODS_BUY {requestId,itemId,quantity}`(가격 필드는 스키마가 버림)는 포근이 가까이에서만, 숫돌은 서버 메모리 `PlayerState` 버프로 `damageRoll` 배율에만 곱함(저장 안 함), 비료는 `HOME_PLOT_FERTILIZE`(칸마다 한 번). 클라: 상점 "실용품" 탭·`goodsModel`, 전투 화면 숫돌 남은 시간 | `20270104000000_acorn_goods.sql`: `acorn_goods`(= `ACORN_GOODS`, 일치 테스트), `acorn_goods_daily`, `lf_shop_buy_goods`(요청 id 한 번만·한도·잔액 확인, 한 트랜잭션), `lf_home_plot_fertilize`, 요리 도감 표 추가 (service_role 만) |
| 업데이트 20-C ✅ | 숨바꼭질: 마을 정자(`shared/src/world/hidePavilion.ts`)·두리(`villagers.ts`, 오늘의 부탁 게시판에서는 제외)·별도 공간 `hideseek`(`shared/src/world/hideSeek.ts`, 원점 (0,140), 36×36, 숨는 자리 `HIDE_SPOTS` 12곳)·규칙 `shared/src/data/hideSeek.ts`(단계 lobby→counting→seeking→done, 시간·보상·`canSeeInHide`·`hideRewardFor`). 서버 `HideSeekSystem`(`systems/hideSeekSystem.ts`)+두리 AI(`hideSeekNpc.ts`): 한 방에 한 판, 모든 판정·숨은 자리는 서버 메모리에만, 진행 중 DB 호출 없음. **정보 숨김**: `VillageRoom.refreshViews` 가 숨은 사람(숨기 전 포함)을 본인 외 누구의 `StateView` 에도 넣지 않고, 숲 안 사람은 같은 공간에게만 보임. `HIDE_STATE` 는 역할별로 걸러 자리·좌표 없음, 찾기 실패 응답은 모든 자리(없는 id 포함)가 같고, 인사·반려동물·선물 대상이 숨은 사람이면 없는 사람과 같은 응답, 스스로 나온 사람은 정자 중립 지점으로 옮긴 뒤 다시 보임(`EVENT.HIDE_POSE` 로 그 클라 예측 위치 맞춤). 보상은 판 id·사용자로 정한 결정적 요청 id, 하루 한도가 차면 DB 를 부르지 않음. 클라: `hideseek/`(스토어·모델·액션), `HideSeekUi`, 숲·정자·`ForestDuri` 장면, 미니맵(다른 사람 점은 대기·결과 때만) | `20270105000000_hide_and_seek.sql`: `hide_seek_daily`, `hide_seek_events`, `collection_rewards` 의 특별 칭호 자리 `hide_seek_dreamer`(도감으로는 못 받음), `lf_hide_seek_reward`(한도·요청 id 확인 → `lf_grant_reward` → 첫 판이면 칭호, 한 트랜잭션, service_role 만) |
| 업데이트 21-A ✅ | 발코니 꾸미기: `shared/src/world/balcony.ts` 의 `BALCONY_FENCE_COLORS`(6가지)·`BALCONY_ITEMS`(화분·등불·의자·탁자, 🌰 20~40)·`BALCONY_SLOTS`(뒤 난간 6자리 — 걷는 길·밭 칸을 안 막아 충돌 검사 불필요), `shared/src/data/homeFarm.ts` 의 `HOME_PLOT_STAGES`(6·8·10)·`HOME_EXPAND_COSTS`(150·300)·`HOME_HELP_*`. 메시지 `HOME_BALCONY_FENCE`·`HOME_BALCONY_ITEM {requestId,slot,kind|null}`·`HOME_BALCONY_EXPAND {requestId}`·`HOME_HELP_SET {enabled}`·`HOME_PLOT_HELP_WATER`. `HomeFarmSystem` 이 처리하고 손님은 `homeVisits` 로 주인을 찾음(물 주기만, 집 주인이 켠 때만). 클라 `BalconyDecoPanel`·`Balcony.tsx` | `20270106000000_balcony_deco.sql`: `personal_homes.balcony_fence/balcony_plots/balcony_help`, `home_balcony_items`, `home_help_daily`, `lf_home_balcony_fence/set_help/balcony_item/balcony_expand/plot_water_help` (요청 id 한 번만·실패하면 변화 없음, service_role 만), 기존 `lf_home_plots`·`lf_home_plot_*` 는 `create or replace` 로 키만 더함 |
| 업데이트 21-B ✅ | 마을 이벤트: `shared/src/data/events.ts`(`EVENTS`·`activeEvent(nowMs)`·`eventPeriodKey`·`eventStageFor`·단계 보상표, 한국 시간 현실 날짜 기준, 겹치면 먼저 정의된 하나), 한정 장식 `flower_arch`·`fishing_flag`(`items.ts`). 서버 `EventSystem`(`systems/eventSystem.ts`): 낚시 성공·꽃 줍기·꽃 거두기 지점에서 `addPoints`(이벤트가 아니면 무시, 하루 한도 30), 점수는 메모리, 단계가 오를 때·60초마다(바뀐 사람만)·마지막 창이 닫힐 때·방이 닫힐 때 저장. `EVENT_CLAIM {stage}`(그 밖의 필드는 스키마가 버림, 단계는 순서대로 한 번씩) → `lf_event_reward`. `EVENT.VILLAGE_EVENT`(열림·닫힘·점수), `EVENT_RESULT`. 클라: 상단 안내 띠·단계 창, 광장 깃발·꽃, 주민 이벤트 대사 | `20270107000000_village_events.sql`: `event_progress`(점수는 줄지 않음), `event_claims`, `lf_event_progress_get/save`, `lf_event_reward`(요청 id → 이미 받은 단계 → 점수 → `lf_grant_reward` → 장식(이미 있으면 도토리로 대체) 한 트랜잭션, service_role 만) |
| 업데이트 21-C ✅ | 친구 방문 활동: `shared/src/data/visitGames.ts`(`rpsOutcome`·`diceOutcome`·`rollDie`·시간·보상 상수). 서버 `VisitGameSystem`(`systems/visitGameSystem.ts`): 판 상태는 서버 메모리, 신청은 `VillageRoom.visitPairOf` 가 "내 집 안에 주인과 손님이 정확히 둘, 둘 다 접속 중"일 때만 허용하고 `HomeVisitSystem.onChange`·1초 tick 으로 다시 확인(셋이 되거나 나가거나 끊기면 조용히 종료). **정보 숨김**: 가위바위보 선택은 `Game.picks` 에만 있고, 기다리는 동안 보내는 화면에는 `myDone/partnerDone` 만, 두 선택은 `result` 화면으로 함께 공개. 주사위는 서버가 굴림. 메시지 `VISIT_GAME_INVITE/ACCEPT/DECLINE/PICK/ROLL/LEAVE`, 이벤트 `VISIT_GAME`·`VISIT_GAME_REWARD`. 보상은 판 id·사용자로 정한 결정적 요청 id, 같은 상대 쿨다운·하루 판 수는 서버 메모리에서 먼저 걸러 DB 를 부르지 않음. 클라: `visitGame/`(스토어·모델·`VisitGameUi`), 소리는 `hideTick/hideDing/treasure` 재사용 | `20270108000000_visit_games.sql`: `visit_game_daily`, `visit_game_events`, `lf_visit_game_reward`(요청 id → 하루 한도(넘으면 변화 없음) → `lf_grant_reward` → 기록, service_role 만) |
| 업데이트 22-A ✅ | 캐릭터 옷·모자: `shared/src/avatar/outfits.ts`(`OUTFITS` 15벌, 칸 `hat`·`top`·`acc`, 가격 0 = 무료, `isValidOutfit`, 종마다 모자 자리 `OUTFIT_ANCHORS`). 메시지 `OUTFIT_BUY {requestId,outfitId}`·`OUTFIT_WEAR {hat,top,acc}`(가격 필드는 스키마가 버림), 이벤트 `OUTFIT_STATE`(나에게만, 모든 창)·`OUTFIT_RESULT`. 서버 `OutfitSystem`(`systems/outfitSystem.ts`) → `db/outfitRepo.ts`, 성공하면 `PlayerState.hat/top/acc`(빈 문자열 = 없음)를 바꿔 모두에게 보임. **정보 숨김**: 숨바꼭질에서 숨은 사람은 `PlayerState` 가 통째로 다른 사람 view 에 없으므로 옷도 새지 않음. 클라: `outfits/`(스토어·모델·액션), `game/avatar/outfits/*`(모자·옷·소품 도형, `outfitPlacement.ts`), `OutfitShopTab`·`OutfitPanel`·`OutfitPreview` | `20270109000000_outfits.sql`: `profiles.outfit_hat/top/acc`(null = 없음, 예전 코드는 옷 없이 보임), `outfit_prices`(= `OUTFITS`, 일치 테스트), `owned_outfits`, `outfit_trades`(같은 요청 한 번만), `lf_outfit_buy`·`lf_outfit_wear`·`lf_outfit_json`, `lf_enter_village` 에 `outfit`·`ownedOutfits` 키만 더함 (service_role 만) |
| 업데이트 22-B ✅ | 새 작물·마을 텃밭: `items.ts` 분류 `vegetable`·씨앗 4개, `GARDEN_CROPS` 에 당근·토마토·호박·배추(`look: 'veg' \| 'vine'`), `shared/src/data/crops.ts`(`CROP_SEASON`·`isInSeason`·`cropGrowMs`·`cropHarvestBonus`), 채소 요리 3개(`cooking.ts`). 심을 때 서버가 `gameTimeAt(now).season` 으로 제철을 정해 칸의 `inSeason` 에 저장(자라는 시간 ×0.5, 거둘 때 +1). `GARDEN_PLOTS` 12칸(`plot-6`~`plot-11` 은 기존 밭 서쪽, `layout.ts`), 남의 칸 물 주기 보상 `GARDEN_HELP_*`(`Activities`(`systems/activities.ts`) → `db/activityRepo.ts`). 발코니 밭도 같은 작물·제철 규칙(`homeFarm.ts`·`HomeFarmSystem`). 클라: `Garden.tsx`(새 밭·허수아비·칸 이름표 "물 1/2"), `SeedPicker`("🌸 지금 제철!"), `gardenSeeds.ts` | `20270110000000_crops_garden.sql`: `garden_plots.in_season`·`home_plots.in_season`(기본 false = 예전 시간), `garden_help_daily`, 새 함수 `lf_garden_plant_season`·`lf_home_plot_plant_season`(예전 `lf_garden_plant`·`lf_home_plot_plant` 그대로), `lf_garden_water_help`, `lf_crop_grow_ms`, 칸 json·물 주기·거두기 함수는 `create or replace` 로 키만 더함, 도감 묶음 `forest_chef`·`forest_legend` 갱신 (service_role 만) |
| 업데이트 22-C ✅ | 계절 물고기·곤충: `shared/src/data/fish.ts`(`FISH_DEFS` 물가·계절·시간·날씨·가중치, `fishingWaterAt(x,z)`: 연못·강 둑·바다 가장자리, 다리·징검다리 근처 제외, `rollFishAt`; 예전 `canFishFrom`·`rollFish` 그대로), `shared/src/data/bugs.ts`(`BUG_DEFS` 10종, `BUG_SPOTS` 30곳(꽃밭·나무·물가·풀밭), `rollBugAt`, 돌아다니는 위치 `bugPositionAt(곤충, 서버 시각)`, `nowAppearing`). 낚시는 서버 `Activities`(`systems/activities.ts`) 이 서 있는 자리로 물가를 정하고 서버 시각으로 물고기를 고름. 서버 `BugSystem`(`systems/bugSystem.ts`): 서버 메모리에서 최대 8마리, 2~4분 뒤 사라지고 30~90초 뒤 다른 자리, `BugState {spotId,bugId,seed,spawnedAt}` 는 마을 공간 사람의 view 에만. `BUG_CATCH {bugId}` → 1초 동작(움직이면 취소) → 거리·아직 있는지 확인 → 먼저 끝낸 한 사람만 DB 한 번. 도감 보상 `bug_friend`·`sea_angler`, `pond_friend` 는 `POND_FRIEND_ITEMS` 로 고정. 클라: `game/bugs/`(`Bugs.tsx` 인스턴싱·`bugStore`), `fishBugTargets.ts`, `collection/catchHints.ts`·`nowAppearingModel.ts`, `NowAppearing` | `20270111000000_fish_bugs.sql`: `bug_kinds`, `bug_catch_events`(같은 사건 한 번만), `lf_bug_catch`(→ `lf_grant_reward` 로 가방·도감, service_role 만), 곤충 판매가, `collection_rewards`·`collection_reward_items` 에 새 보상 2개와 커진 `forest_legend` 묶음 (`collection_reward_claims` 는 그대로) |
| 업데이트 23-A ✅ | 발코니 풍경·새 옷: `client/src/game/world/interior/BalconyView.tsx`(발코니 있는 개인 집에서만, 들판·개울·마을 지붕·바다·둘레 언덕, 조명 영향 없는 재질에 하늘빛·계절 틴트, 느린 기기는 꽃·반딧불이 줄임), 실내라도 발코니 집은 `SkyDome`·별·달·구름·안개를 켜고 비·눈은 방 사각형 안에서 숨김. `outfits.ts` 칸 `bottom`·새 옷 6벌·`HOLIDAY_OUTFITS`·`HOLIDAY_SALE`·`isOnSale`(한국 날짜), `PlayerState.bottom`, 모양 `game/avatar/outfits/Wings.tsx`·`Bottoms.tsx`. 서버가 서버 시각으로 판매 기간을 먼저 거르고(`not_on_sale`) DB 가 다시 확인. bottom 없는 예전 입기 메시지는 바지를 그대로 둠. RPC 이름 규칙에 숫자 허용 | `20270112000000_outfits_bottom_holiday.sql`: `profiles.outfit_bottom`, `outfit_prices` 칸 check 넓힘 + `sale_from`·`sale_to` + 6행(= `OUTFITS`, 일치 테스트), `lf_outfit_json`·`lf_outfit_buy` 는 create or replace(입력·반환 그대로), `lf_outfit_wear` 그대로 + 새 `lf_outfit_wear4` (service_role 만) |
| 업데이트 23-B ✅ | 욕 거르기: `server/src/safety/profanity.ts`(`filterProfanity`·`containsProfanity`·`safeCharacterName`·`safePetName`, 정규화로 띄어쓰기·기호·숫자·초성·반복·비슷한 글자 우회를 잡고 허용 목록으로 평범한 말 보호). **낱말 목록은 `server/src/safety/` 에만** (shared·client 에 없다는 테스트). 바꿀 말은 `shared` 의 `PROFANITY_REPLACEMENTS`(귀여운 숲 낱말, 무작위). 채팅은 바꿔서 모두에게, 게시판·선물 쪽지는 저장 전에 바꾸고 예전 글은 보낼 때 거름, 캐릭터·마을·반려동물 이름·초대 이름표는 거절, 저장된 이름은 남에게 "숲 친구"·종류 이름으로 | DB 변경 없음 |
| 업데이트 23-C ✅ | 수정 동굴·보스: `shared/src/world/crystalCave.ts`(공간 `cave`, `CAVE_ORIGIN` (-100,-140), 구역·보스 방·몬스터 자리·시드 충돌체, `isBattleSpace` = 숲 또는 동굴), 숲 포탈 `ADVENTURE_PORTAL`(둘레 물체는 빼기만), `monsters.ts` 새 4종 + `crystalking`, `boss.ts` 보스 표 `BOSSES`(고목왕 값·동작 그대로, 골렘왕은 땅 울림·수정 비를 번갈아), `caveEstimate.ts`. 메시지 `ENTER_CAVE`·`EXIT_CAVE`(서버가 포탈 거리·쿨다운 확인, `houseSystem`), `BossSlamEvent.circles`. `MonsterSystem` 은 공간마다 따로 생각하고 전투 이벤트는 그 공간에만. 클라: `game/world/cave/*`(`CrystalCave`·`Portal`), `cavePortal.ts`·`CavePortalDialog`, 몬스터 모델 5종, 미니맵·장소 이름 | `20270113000000_crystal_cave.sql`: kind check 는 그대로 통과(밑줄 없는 id), 새 `lf_monster_reward2`(아이템·개수 한도 넓힘)·`lf_boss_reward2`(+ 칭호), `collection_rewards` 자리 표시 행 `cave_conqueror`. 기존 함수 그대로 (service_role 만) |
| 업데이트 23-D ✅ | 다이아 칼 강화: `shared/src/data/enhance.ts`(`ENHANCE_COSTS`·`failPlus`·`rollEnhance(random)`·`expectedCostToMax`·`enhanceAttackBonus`·`weaponPlusName`), `combatStats(w, a, plus=0)`·`whirlRadiusFor`(plus 0 이면 지금과 같음). 메시지 `SWORD_ENHANCE {requestId}`(다른 필드는 읽지 않음), 이벤트 `ENHANCE_RESULT`(보낸 사람에게만), `SocialEvent` kind `magicsword`(마을 모두). 서버 `SmithSystem.enhance`: 뚝딱 거리·마을·앉기·낚시·다이아 칼·+10 아님·1.5초 쿨다운 → 서버가 굴림 → DB → `PlayerState.weaponPlus`. 클라: `smith/enhanceModel.ts`·대장간 "✨ 강화" 구역(망치질 연출), `game/avatar/swordLook.ts`·`Equipment.tsx`(빛·반짝이·마검 모양·빛 궤적), 이름표 "+7" | `20270114000000_sword_enhance.sql`: `player_equipment.weapon_plus`(0~10), `enhance_costs`(= `ENHANCE_COSTS`, 일치 테스트), `enhance_events`(같은 요청 한 번만, 굴림 기록), `lf_sword_enhance`, `lf_my_equipment` 에 `weaponPlus` 키만 더함. `lf_smith_craft` 그대로 (service_role 만) |
| 업데이트 24-A ✅ | 동굴 다이아 확률·쏘가리: `shared/src/data/monsters.ts` 드롭 표(반딧박쥐 5% · 푸른버섯골렘 15% · 수정거북 30%×2, 종류별), `caveEstimate.ts` 기대치(시간당 약 16개), `items.ts` `mandarin_fish` 이모지 🐟 | DB 변경 없음 (`lf_monster_reward2` 한도 1~30개·8종 안) |
| 업데이트 24-B ✅ | 깊은 광산: `shared/src/world/deepMine.ts`(공간 `mine2`, `MINE2_ORIGIN` (-100,60), `MINE2_ROOM` 12×22, 기둥·바위 충돌체, `MINE2_ORE_ROCKS` → 채집 id `ore2-<번호>` 다이아 7·금 5·철 2, 1층 포탈 `MINE_PORTAL`·`isAtMinePortal`·`minePortalReturnPose`, 출구 `isAtDeepMineExit`), `movementOptionsFor('mine2')`. 메시지 `ENTER_DEEP_MINE`·`EXIT_DEEP_MINE`(서버 `houseSystem` 이 거리 확인, 마을 위치는 광산 출구 기준). 채집 검사는 `gatherSpotSpace` 로 공간 비교 그대로. 클라: `game/world/mine/DeepMineCave.tsx`(1층 `MineCave` 부품 재사용), `Portal` 색 prop(`palette.minePortal`), 미니맵 💎·🌀 | DB 변경 없음 (`gather_events.spot_id` 는 길이만 확인) |
| 업데이트 24-C ✅ | 분수 선물: `shared/src/data/wish.ts`(`WISH.cooldownMs` 60000·`dbCooldownMs` 58000, `WISH_GIFT` 다이아 5%·아이템 45%, `WISH_GIFT_ITEMS`, `WishGift` none/diamond/item/acorn, `rollWishGift(random)`·`wishGiftReward`·`formatWishWait`). 서버 `wishRepo` → `lf_throw_coin2_tracked`(보상 jsonb), `WishSystem` 이 DB `cooldown` 을 `REJECTED {retryInMs}` 로 바꾸고 메모리 대기도 맞춤. 클라 `activityStore.wishReadyAt`(결과·거절 때만 바뀜), 분수 버튼 "🪙 0:42 기다리는 중…", 소리 `wishSparkle` | `20270115000000_wish_gifts.sql`: `wish_gift_items`(= `WISH_GIFT_ITEMS`, 일치 테스트), `wish_events.gift_kind` 에 `item`·`diamond` + `reward jsonb`, `lf_throw_coin2`(표·개수·다이아 1개 확인, 같은 사건 한 번, 동전 줄 잠금 + 58초 `cooldown`, 동전 없으면 아무것도 안 바뀜)·`lf_throw_coin2_tracked`(퀘스트 'wish'). 기존 `lf_throw_coin(_tracked)` 그대로 (service_role 만) |
| 업데이트 25-A ✅ | 장소별 배경음악: `client/src/sound/musicPlaylist.ts`(`MUSIC_PLAYLIST`, `placeForSpace` — mine·mine2 → 광산, adventure·cave → 모험, 나머지 → 마을, `trackFor`), `music.ts` `setMusicPlace`(공간이 바뀔 때만), `fileMusic.ts`(fetch → decodeAudioData → 반복 재생, 앞뒤 무음 잘라 loopStart·loopEnd, 압축 데이터만 기억, 실패하면 합성 곡으로 조용히, `FILE_MUSIC_LEVEL` 0.5), `songs.ts` 새 합성 곡 3개(마을·광산·모험). `client/public/music/*.mp3`·`*.m4a` 는 .gitignore | DB 변경 없음 |
| 업데이트 25-B ✅ | 구리·철 도구·장식물: `shared/src/data/oreCrafts.ts`(`ORE_CRAFTS` 철 곡괭이·튼튼한 낚싯대·구리 등불·철 풍향계, 도구 효과 값), `PlayerState.tools`. 메시지 `SMITH_MAKE {requestId,itemId}`, 서버 `SmithSystem.make`(뚝딱 거리·마을·앉기·낚시 확인 재사용) → `smithRepo`, 곡괭이질 시간·입질 창은 서버가 가진 도구로 계산. 장식물은 판매 불가. 클라: `SmithyToolsTab`·`smith/oreCraftModel.ts`, 가방 장비 구역, `PlacedDecorations` 모델 2개 | `20270116000000_ore_crafts.sql`: `smith_make_items`·`smith_make_costs`(= `ORE_CRAFTS`, 일치 테스트), `player_tools`, `smith_make_events`(같은 요청 한 번만), `lf_smith_make`(재료 잠금·확인·차감 + 도구 기록 또는 장식물 +1, 도구 중복 거절, 모자라면 아무것도 안 바뀜), `lf_my_equipment` 에 `tools` 키만 더함. `lf_smith_craft`·`lf_sword_enhance` 그대로 (service_role 만) |
| 업데이트 25-C ✅ | 포근이네 상점: `shared/src/world/shopInterior.ts`(`SHOP_SPACE` 'shop', `SHOP_ORIGIN` (100,60), 계산대·포근이 자리), `interior.ts` `SHOP_INTERIOR`(`makeInterior` + `SHOP_FURNITURE` + 계산대 충돌체, `getHouseInterior('shop')`), `isCircleBlockedIn(space,…)`. `VillagerDef.space`·`villagerSpace` — 주민 시스템이 공간을 가진 주민을 다루고(움직임·충돌·사람 필터는 같은 공간만), 대화·`ShopSystem`·`OutfitSystem`·퀘스트는 같은 공간일 때만 통과. 문은 `houseSystem.enter` 가 building kind `shop` 도 허용. 클라: 문 버튼 "🛒 상점에 들어가기", `ShopProps.tsx`(상점 안 소품·마을 안내판), `Villagers({space})`, 미니맵·퀘스트 장소 이름 | DB 변경 없음 |
| 업데이트 25-D ✅ | 휴대폰 화질: `client/src/game/quality/qualityController.ts`(`QualityController` 순수 객체 — 시간 주입, 내리기 28ms 5초, 올리기 max(12ms, 잰 주사율 × 1.2) 10초, hold(시작 4초·공간 이동 3초·탭 복귀 2초), 내려온 단계 60초~10분 막기, 안티에일리어싱 재시도, `QUALITY_TUNING`), `qualityLevels.ts`(`buildQualityLevels(maxDpr,{touch})` 휴대폰 dpr 하한 `TOUCH_MIN_DPR` 1.5, `startLevelFor` 한 단계 위·하루 지나면 0, `startAntialias`, `smoothLevel`), `qualityModeStore.ts`(`lf.qualityMode` 자동/선명하게/부드럽게), `AdaptiveQuality.tsx` 는 매 프레임 tick 만, `QualitySettings.tsx`(Esc 메뉴). 컴퓨터 단계표는 그대로 | DB 변경 없음 (브라우저에만 저장) |
| 업데이트 26-0 ✅ | 휴대폰 화면 정리: `useCompactHud()`(손가락 조작 + 휴대폰 크기)일 때만. `uiStore.hudPopup` 하나로 작은 창(친구·시계·지금 나오는 것·반려동물·감정 표현·놀이)을 관리 — `ui/hudPopup.ts` `useHudPopup`·`useHudPopupCloser`(바깥 누르기, 큰 창이 열리면 닫기). 새 HUD 요소는 휴대폰에서 늘 떠 있지 않게 하고 이 규칙을 따른다 | DB·서버 변경 없음 |
| 업데이트 26-A ✅ | 구리 물뿌리개: `shared/src/data/wateringCan.ts`(`gardenWaterNeighbor`·`homeWaterNeighbor` 순수 함수), `ORE_CRAFTS`·`TOOL_IDS` 맨 뒤에 `copper_watering_can`(비트 순서 유지). 서버 `Activities`·`HomeFarmSystem` 이 도구를 가졌으면 옆 칸을 골라 `_pair` 함수로. 클라: 같이 줄 옆 칸 표시·물방울 `WateringMarks.tsx` | `20270117000000_watering_can.sql`: 만들기 표 행 추가, `lf_garden_water_pair`·`lf_home_plot_water_pair`·`lf_home_plot_water_help_pair`(두 칸 한 트랜잭션, `player_tools` 재확인, 마을 텃밭은 칸 번호 순 잠금, 보상·횟수 한 번). 기존 물 주기 함수·`lf_smith_make` 그대로 (service_role 만) |
| 업데이트 26-B ✅ | 주민 친밀도: `shared/src/data/affinity.ts`(반려동물과 같이 쓰는 단계·진행도·하트), `villagerFriendship.ts`(♥ 0·15·45·100·200, 점수, `VILLAGER_FAVORITES`, `FRIEND_GIFTS`, `FRIEND_TITLES`), `villagerFriendTalk.ts`(♥2 인사·♥4 속 이야기·선물 한마디), `pickDialogue` 의 `friendLevel`·`newFriendLevels`(없거나 ♥1 이면 예전 대사). 메시지 `VILLAGER_GIFT {requestId,villagerId,itemId}` → `VILLAGER_GIFT_RESULT`·`FRIENDSHIP_STATE`, `VILLAGER_TALK.friend`. 서버 `FriendshipSystem`(상태를 접속 중 기억, 오늘 점수를 받았고 밀린 보상이 없으면 DB 안 부름, 저장 실패해도 대화는 그대로, 부탁 점수는 한 번 더 시도), 선물은 `villagerRequestBlocked` 로 같은 공간·거리 확인. 클라 `friendship/`, `VillagerGiftPicker`, 도감 탭의 `VillagerFriendsList` | `20270118000000_villager_friendship_points.sql`: `villager_friendship` 에 `points`·`talk_day`·`gift_day`(처음 점수 `least(10, visits/3)`), `villager_favorites`(= shared, 일치 테스트), `villager_friend_events`(선물·부탁 사건 한 번만), `villager_friend_rewards`(계정마다 주민·단계 한 번), 칭호 자리 표시 12줄, `lf_villager_friend_state`·`_talk`·`_gift`·`_quest`(완료된 부탁인지 다시 확인)·`_claim`. 기존 함수 그대로 (service_role 만) |
