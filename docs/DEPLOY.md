# LITTLE FOREST 배포·운영 안내서

> 이 문서는 **처음 배포하는 사람**을 위해 순서대로 적었다. 계정 만들기·키 입력은 직접 해야 한다 (비밀 키는 절대 채팅·코드·스크린샷에 남기지 말 것).
>
> 현재 상태(2026-12-15 확인): Vercel·Render·Supabase 모두 2026-12-10 부터 실제 운영 중이고, 운영 DB 에는 마이그레이션 21개(`20261228000000` 까지)가 모두 적용돼 있다.
> 새 업데이트를 올릴 때는 아래 ["새 업데이트를 운영에 올리는 순서"](#새-업데이트를-운영에-올리는-순서)를 따른다.
> 게임 서버(Render)와 DB(Supabase)는 둘 다 **싱가포르** 지역에 있다.

## 지금 운영 중인 곳

| 무엇 | 이름 | 주소 |
|---|---|---|
| 게임 화면 (Vercel 프로젝트) | `little-forest-6yns` | https://little-forest-6yns.vercel.app |
| 게임 서버 (Render 서비스) | `little-forest-server` (싱가포르) | https://little-forest-server.onrender.com |
| 로그인·DB (Supabase 프로젝트) | ref `hqcxmhnjepsixeeqzbsv` (Southeast Asia (Singapore)) | https://hqcxmhnjepsixeeqzbsv.supabase.co |

- 프로젝트 ref 와 주소는 화면 코드에도 들어가는 공개 정보다. 비밀은 secret 키뿐이다.
- 예전 Supabase 프로젝트(`bzgskuhewpnnusrxefpe`, Sydney)는 2026-12-10 에 싱가포르로 옮기면서 더 이상 쓰지 않는다. 데이터는 옮기지 않고 새로 시작했다. 운영에 문제가 없으면 Dashboard 에서 일시 정지하거나 삭제한다.
- Vercel 에는 같은 저장소에 연결된 `little-forest` 프로젝트도 있지만 운영 주소가 아니다.
- 두 서비스 모두 `main` 에 병합하면 자동으로 다시 배포된다 (2026-12-10 PR #1 병합 때 확인).

`render.yaml` 에 게임 화면 주소(`CLIENT_ORIGINS`·`PUBLIC_CLIENT_URL`)를 미리 넣어 두었다. Render 가 서버 주소 뒤에 글자를 붙였거나 Vercel 이름이 이미 쓰이고 있으면, 실제로 생긴 주소로 아래 값들을 바꾼다.

## 전체 구조

```
친구의 브라우저
  ├─ https://<게임 주소>            ← Vercel (화면: client/dist, 정적 파일)
  ├─ wss://<게임 서버 주소>          ← Render (Colyseus 게임 서버, Dockerfile)
  │      └─ Supabase DB (비밀 키로 lf_* 함수만 호출)
  └─ https://<프로젝트>.supabase.co  ← Supabase Auth (로그인·가입, 공개용 키)
```

| 역할 | 서비스 | 이 저장소의 설정 |
|---|---|---|
| 화면(프런트엔드) | Vercel | `client/vercel.json` (SPA 주소 처리, 보안 헤더, 캐시) |
| 게임 서버 | Render (Docker) | `Dockerfile`, `.dockerignore`, `render.yaml` |
| 로그인·DB | Supabase | `supabase/migrations/*.sql` |

다른 호스팅(Fly.io, Railway, 직접 운영하는 서버 등)도 **Docker 이미지를 실행하고 WebSocket 을 지원**하면 같은 `Dockerfile` 로 된다.

## 0. 준비물
- GitHub 계정 + 이 프로젝트를 올린 저장소 (Vercel·Render 가 저장소에서 바로 빌드한다)
  - 이 프로젝트는 GitHub `hakminkim99/Little-Forest` 저장소에 있다. Vercel·Render 는 이 저장소의 `main` 브랜치를 보고 배포한다.
  - `server/.env`, `server/.local-data/` 는 `.gitignore` 에 들어 있어 올라가지 않는다. **올리기 전에 `git status` 로 꼭 확인.**
- Supabase · Vercel · Render 계정 (모두 무료 요금제로 시작 가능)

## 1. Supabase (로그인·DB)
1. https://supabase.com → New project. 지역은 **Southeast Asia (Singapore)** 를 고른다.
   - 이유: 친구들의 브라우저는 DB 가 아니라 게임 서버에 접속하고, DB 는 **게임 서버가** 부른다. 그래서 DB 는 게임 서버(Render)와 같은 지역이어야 빠르다.
   - Render 에는 서울 지역이 없어서 한국과 가장 가까운 싱가포르를 쓴다 (`render.yaml` 의 `region: singapore`). DB 를 서울에 두면 서버↔DB 가 오갈 때마다 느려진다.
   - 지역은 프로젝트를 만든 뒤에 바꿀 수 없다. 잘못 골랐으면 새 프로젝트를 만들어 처음부터 다시 해야 한다.
2. **SQL Editor** 에서 `supabase/migrations/` 의 파일을 **이름 순서대로** 하나씩 붙여 넣고 실행 (모두 21개):
   1. `20261208000000_auth_invites.sql`
   2. `20261209000000_player_data.sql`
   3. `20261210000000_villagers_activities.sql`
   4. `20261211000000_personal_homes.sql`
   5. `20261212000000_home_furniture_sort_order.sql`
   6. `20261213000000_home_furniture_edit.sql`
   7. `20261214000000_home_furniture_storage.sql`
   8. `20261215000000_acorn_shop.sql`
   9. `20261216000000_npc_quests.sql`
   10. `20261217000000_gather_events.sql`
   11. `20261218000000_shop_sell_fruit_flowers.sql`
   12. `20261219000000_wish_fountain.sql`
   13. `20261220000000_shop_sell_ores.sql`
   14. `20261221000000_more_npc_quests.sql`
   15. `20261222000000_pets.sql`
   16. `20261223000000_new_villager_quests.sql`
   17. `20261224000000_adventure_combat.sql`
   18. `20261225000000_blacksmith.sql`
   19. `20261226000000_peach_lemon.sql`
   20. `20261227000000_daily_quests.sql`
   21. `20261228000000_quest_start_from_bag.sql`
   22. `20261229000000_cooking_collection_titles.sql` (업데이트 10 — 요리·도감 보상·칭호)
   - 각 파일은 **한 번만** 실행한다. 이미 실행한 파일을 다시 실행하면 "이미 있다" 오류가 나거나 데이터가 꼬일 수 있다.
   - 지금 운영 프로젝트(`hqcxmhnjepsixeeqzbsv`)에는 `20261228000000` 까지 22개 모두 적용돼 있다 (22번 업데이트 10 은 2026-12-15 에 적용, check_migrations.sql 22개 ✅ 확인). 다시 실행하지 않는다.
   - **어디까지 실행했는지 확인하기**: SQL Editor 에 [`supabase/check_migrations.sql`](../supabase/check_migrations.sql) 내용을 통째로 붙여 넣고 **Run** → 파일마다 ✅/❌ 가 나온다. ❌ 가 있으면 **그 파일부터** 이름 순서대로 한 번씩 실행한다. 이 SQL 은 읽기만 해서 몇 번을 실행해도 안전하다.
3. **Authentication → Sign In / Providers → Email**: 이메일 가입 켜기. "Confirm email" 은 켜 두는 것을 권장(가입 확인 메일).
   - 기본 메일 발송은 시간당 몇 통으로 제한된다. 친구가 많으면 Authentication → SMTP 에 메일 서비스를 연결한다.
4. **Authentication → URL Configuration** (3단계에서 Vercel 주소가 생긴 뒤 다시 와서 채워도 된다)
   - Site URL: `https://<게임 주소>`
   - Redirect URLs: `https://<게임 주소>/**`
5. **Project Settings → API Keys** 에서 두 가지를 확인
   - 공개용 **publishable 키** (`sb_publishable_…`) → Vercel 에만
   - 비밀 **secret 키** (`sb_secret_…`, 예전 이름 service_role) → **Render 에만**

## 2. 게임 서버 (Render)
1. Render 대시보드 → **New → Blueprint** → GitHub 저장소 선택 → `render.yaml` 이 자동으로 읽힌다.
   - `render.yaml` 에 `plan: free`(무료)·`region: singapore` 가 적혀 있어 **카드 등록 없이** 만들어진다. 결제 창이 뜨면 카드를 넣지 말고 Cancel → 저장소에 최신 `render.yaml` 이 올라가 있는지 확인 후 다시 시도.
   (또는 New → Web Service → Docker 로 직접 만들고 아래 환경변수를 넣어도 된다.)
2. 환경변수 (대시보드의 Environment 에서 입력)

| 이름 | 값 | 설명 |
|---|---|---|
| `NODE_ENV` | `production` | render.yaml 에 들어 있음 |
| `TRUST_PROXY` | `1` | render.yaml 에 들어 있음. 진짜 접속 IP 로 초대 요청 횟수 제한 |
| `SUPABASE_URL` | `https://<프로젝트>.supabase.co` | |
| `SUPABASE_SECRET_KEY` | `sb_secret_…` | **비밀**. 여기에만 넣는다 |
| `CLIENT_ORIGINS` | `https://<게임 주소>` | 끝에 `/` 붙이지 않기. 여러 개면 쉼표 |
| `PUBLIC_CLIENT_URL` | `https://<게임 주소>` | 초대 링크 앞부분 |
| `VILLAGE_CREATOR_EMAILS` | 내 이메일 | 마을을 만들 수 있는 사람. 비우면 "첫 가입자 1명" |

   - `PORT` 는 Render 가 자동으로 넣어 준다. `LOCAL_SUPABASE` 는 **넣지 않는다** (운영에서 켜면 서버가 시작을 거부한다).
   - 서버는 시작할 때 값을 검사한다: 주소가 `https://` 가 아니거나 localhost 이면, 비밀 키가 없으면 시작하지 않는다.
3. 배포가 끝나면 `https://<서버 이름>.onrender.com/api/health` 를 열어 `{"ok":true,…,"auth":"supabase"}` 가 보이는지 확인.
4. 주의
   - **서버는 1대만** (기본값). 마을 방 상태가 서버 메모리에 있어서 여러 대로 늘리려면 Redis 가 필요하다.
   - 무료 요금제는 한동안 접속이 없으면 서버가 잠들 수 있다. 그러면 첫 접속이 오래 걸린다 (12초가 넘으면 로딩 화면에 "조금 오래 걸리고 있어요" 안내가 나온다). 항상 켜 두려면 유료 요금제를 쓴다.
   - 서버를 다시 배포하면 접속 중인 사람은 잠깐 끊겼다가 자동 재접속을 시도한다. 위치는 1분마다·나갈 때 저장되므로 친구가 적은 시간에 배포한다.

## 3. 화면 (Vercel)
1. Vercel → Add New → Project → GitHub 저장소 선택.
2. **Root Directory 를 `client`** 로 지정 (Framework: Vite 는 `client/vercel.json` 이 알려 준다).
3. Environment Variables

| 이름 | 값 |
|---|---|
| `VITE_GAME_SERVER_URL` | `https://<서버 이름>.onrender.com` (끝에 `/` 없이. 브라우저는 자동으로 `wss://` 로 접속) |
| `VITE_SUPABASE_URL` | `https://<프로젝트>.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` (**공개용만**) |

   - `VITE_` 로 시작하는 값은 브라우저에 그대로 공개된다. 실수로 secret/service_role 키를 넣으면 **빌드가 멈추도록** 막아 두었다 (`client/vite.config.ts`).
4. Deploy → `https://<프로젝트>.vercel.app` 주소가 생긴다 = **친구에게 공유할 게임 주소**.
5. 이 주소를 Render 의 `CLIENT_ORIGINS`·`PUBLIC_CLIENT_URL`, Supabase 의 Site URL·Redirect URLs 에 넣고 Render 를 다시 배포한다.

## 4. 도메인과 HTTPS (선택)
- Vercel·Render 의 기본 주소(`*.vercel.app`, `*.onrender.com`)는 **처음부터 HTTPS** 다. 도메인이 없어도 된다.
- 내 도메인을 쓰려면 (예: 게임 `forest.example.com`, 서버 `game.forest.example.com`)
  1. Vercel → Project → Settings → Domains 에 게임 주소 추가 → 안내하는 DNS 레코드를 도메인 업체에 등록
  2. Render → Service → Settings → Custom Domains 에 서버 주소 추가 → DNS 레코드 등록
  3. 두 곳 모두 인증서(HTTPS)를 자동으로 발급한다
  4. 주소가 바뀌었으니 `VITE_GAME_SERVER_URL`(Vercel, 다시 배포), `CLIENT_ORIGINS`·`PUBLIC_CLIENT_URL`(Render), Supabase URL Configuration 을 모두 새 주소로 고친다

## 5. 배포 후 확인 (실제 주소에서)
- [ ] 게임 주소가 열린다
- [ ] 첫 가입자(또는 `VILLAGE_CREATOR_EMAILS` 의 이메일)로 가입 → 첫 마을 만들기 → 관리자가 된다
- [ ] 메뉴 → 🔑 마을 관리 → 초대 링크 만들기 → 다른 브라우저(시크릿 창)에서 링크로 가입 → 캐릭터 만들기 → 마을 입장
- [ ] 초대 없이 가입한 계정은 "초대장이 필요해요" 화면에서 멈춘다
- [ ] 두 사람이 서로 움직임·채팅·감정 표현이 보인다
- [ ] 새로고침해도 가방(도토리)·마지막 위치가 그대로다
- [ ] 브라우저 개발자 도구 → Sources 에서 `sb_secret_` 를 검색해도 나오지 않는다
- [ ] 포근이 상점에서 도토리로 사고팔기, 반려동물 데려오기·따라다니기 (업데이트 5·6)
- [ ] 광장 서쪽 광산에 들어가 바위 캐기 (추가 업데이트)
- [ ] 미니맵(`M`), 퀘스트 창(`Q`)의 "오늘의 부탁" 탭 (업데이트 8)
- [ ] 마을 북쪽 "⚔️ 모험의 숲" 에 들어가 몬스터 잡기, 복숭아·레몬 먹기 (업데이트 8)
- [ ] 대장장이 뚝딱에게서 칼·갑옷 만들기 (업데이트 8)

---

# 새 업데이트를 운영에 올리는 순서

게임은 이미 운영 중이라, `main` 에 병합하는 순간 친구들이 쓰는 게임이 바뀐다. 아래 순서대로 하면 안전하다.

1. **PR 설명에 새 마이그레이션이 있는지 본다.** `supabase/migrations/` 에 새 `.sql` 파일이 생겼는지 확인한다 (PR 의 "Files changed" 탭).
2. **있으면 병합하기 전에** Supabase → SQL Editor 에서 **새 파일만** 이름 순서대로 한 번씩 실행한다. 이미 실행한 파일은 다시 실행하지 않는다.
   - 어디까지 실행했는지 헷갈리면 `supabase/check_migrations.sql` 을 SQL Editor 에서 실행해 본다 (❌ 인 파일부터 실행하면 된다).
3. **친구가 없는 시간에 PR 을 병합한다.** Render·Vercel 이 자동으로 새 버전을 올린다.
   - Render → `little-forest-server` → Events 맨 위가 **"Deploy live"** 가 될 때까지 기다린다 (몇 분 걸린다).
   - Vercel → `little-forest-6yns` → Deployments 맨 위가 **"Ready"** 인지 본다.
4. https://little-forest-server.onrender.com/api/health 를 열어 `"ok":true` 와 `commit` 이 방금 병합한 커밋인지 확인 → 게임에 들어가 새 기능을 확인한다.
5. **문제가 생기면 되돌린다.**
   - Render → Events(또는 Deploys)에서 예전 배포의 **Rollback**
   - Vercel → Deployments 에서 예전 배포의 **⋯ → Promote to Production**
   - **DB 는 되돌리지 않는다.** 지금까지 마이그레이션은 표·칸을 더하거나 함수를 바꾸는 식으로, 예전 버전의 게임 코드가 그대로 써도 괜찮게 만들어 왔다. 그래서 화면·서버만 예전으로 돌려도 게임은 돌아간다.

---

# 운영 안내

## 관리자 초대 링크 발급
1. 관리자 계정으로 로그인 → 마을 입장
2. `Esc`(또는 오른쪽 위 ☰) → **🔑 마을 관리 (초대·구성원)** → **초대 링크** 탭
3. 메모(누구에게 줄지), **유효 기간**(1시간~30일), **사용 횟수**(1회용~30회)를 고르고 **💌 초대 링크 만들기**
4. 나타난 링크를 **링크 복사** → 친구에게 메신저로 전달. 링크는 보안을 위해 **만들 때 한 번만** 보인다 (DB 에는 해시만 저장)
5. 친구가 링크를 열고 가입(또는 로그인)하면 바로 마을 구성원이 된다

- 잘못 보낸 링크: 같은 탭의 "만든 초대 링크" 목록에서 **링크 폐기** → 즉시 사용 불가
- 기간이 지나거나 횟수를 다 쓴 링크는 자동으로 거부된다
- 초대 링크 확인·사용은 IP 당 1분에 20번으로 제한된다 (`INVITE_RATE_LIMIT_PER_MINUTE`)

## 구성원 관리
- **마을 구성원** 탭: 구성원 목록, **접근 권한 해제** 누르면 그 사람이 지금 접속 중이어도 바로 마을에서 나가지고 다시 들어올 수 없다 (다시 들이려면 새 초대 링크)
- **마을 설정** 탭: 마을 이름·인사말, 주민도 장식물을 놓을 수 있는지(꾸미기 권한)
- 관리자를 다른 사람에게 넘기거나 추가하는 기능은 없다 (보안상 API 자체가 없음). 꼭 필요하면 Supabase SQL Editor 에서 직접 `village_members.role` 을 바꾼다

## 일상 운영
| 할 일 | 방법 |
|---|---|
| 서버가 살아 있는지 | https://little-forest-server.onrender.com/api/health → `ok`, 방 개수, 접속자 수 |
| 지금 운영 중인 버전 확인 | ① https://little-forest-server.onrender.com/api/health 의 `commit`(서버 커밋 앞 7글자)과 `version` ② 게임에서 `Esc` 메뉴 맨 아래 작은 글씨 `화면 abc1234 · 서버 def5678`. 두 값이 다르면 "새 버전으로 바뀌는 중" 안내가 나온다 (화면 쪽 값은 Vercel → Settings → Environment Variables 의 "Automatically expose System Environment Variables" 가 켜져 있어야 보이고, 꺼져 있으면 `local`) |
| DB 에 어떤 마이그레이션까지 들어갔나 | Supabase → SQL Editor 에서 `supabase/check_migrations.sql` 실행 → 모두 ✅ 인지 |
| 서버 로그 | Render → Service → Logs (입장·퇴장·끊김·재접속이 한국어로 찍힌다) |
| 서버 재시작 | Render → Manual Deploy → Restart (접속자는 잠깐 끊겼다 다시 접속) |
| 새 버전 배포 | PR 을 `main` 에 병합 → Vercel·Render 가 자동 배포. 순서는 위 "새 업데이트를 운영에 올리는 순서" |
| DB 구조 변경 | 새 마이그레이션 파일을 Supabase SQL Editor 에서 **PR 병합 전에** 실행 |
| 데이터 백업 | Supabase → Database → Backups (요금제에 따라 자동 백업 여부가 다름). 무료 요금제면 Database 연결 문자열로 `pg_dump` 를 정기적으로 받아 둔다 |
| 가입 메일이 안 감 | Supabase 기본 메일 발송 한도 초과일 수 있음 → SMTP 연결 |
| 비밀 키가 새었다면 | Supabase → API Keys 에서 secret 키를 **새로 만들고 옛 키 폐기** → Render 환경변수 교체 → 재배포 |

## 무료 서버 잠 깨우기
Render 무료 서버는 **15분 동안 아무도 오지 않으면 잠들고**, 다음 접속 때 깨어나는 데 **1분쯤** 걸린다. 돈 들이지 않고 두 가지로 줄인다.

1. **자동 호출** — `.github/workflows/keep-server-awake.yml` 이 GitHub Actions 로 **한국 시간 아침 8시~새벽 2시에 10분마다** `/api/health` 를 부른다.
   - 무료 한도: Render 무료 시간은 계정 전체 **한 달 750시간**. 하루 18시간 × 31일 ≈ **560시간** + 새벽 접속분이라 여유가 있다. (24시간 내내 깨우면 744시간이라 다른 무료 서비스가 있으면 넘친다. 넘으면 그달 남은 기간 모든 무료 서버가 멈춤)
   - GitHub Actions: 저장소가 **공개**라 무료·무제한. 비공개로 바꾸면 한 달 2,000분 한도에 걸리니 이 워크플로를 끈다.
   - 예약 실행은 몇 분 늦거나 가끔 빠질 수 있다. 공개 저장소에 **60일 동안 커밋이 없으면** GitHub 가 예약 실행을 끈다 → GitHub → Actions → "무료 서버 깨워 두기" → **Enable workflow**.
   - 서버 주소가 바뀌면 GitHub → Settings → Secrets and variables → Actions → **Variables** 에 `GAME_SERVER_URL` 추가.
   - 한 번 손으로 돌려 보기: GitHub → Actions → "무료 서버 깨워 두기" → **Run workflow**.
2. **"숲을 깨우는 중" 화면** — 화면을 열자마자 `/api/health` 로 서버를 깨우기 시작한다 (`client/src/net/serverWake.ts`). 로그인 화면 아래에 작은 안내가 나오고, 로그인 뒤에도 아직 자고 있으면 진행 막대와 지난 초를 보여 주다가 깨어나면 바로 넘어간다. 2분 30초가 지나도 안 깨어나면 평소 오류 화면(다시 시도)으로 넘어간다.

## 한계 (알고 운영할 것)
- 한 마을 최대 **8명** 동시 접속 (9번째는 "마을이 가득 찼어요")
- 게임 서버 1대. 서버가 갑자기 꺼지면 위치는 최대 1분 전으로 돌아갈 수 있다 (가방·꽃밭·장식물은 바뀔 때마다 즉시 저장)
- 채팅 기록은 서버 메모리에 최근 30개만, 욕설 필터·신고 기능 없음
