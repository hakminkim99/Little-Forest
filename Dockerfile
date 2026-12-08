# LITTLE FOREST 게임 서버 (Colyseus) — 운영용 이미지
# 빌드: 저장소 맨 위 폴더에서  docker build -t little-forest-server .
# 비밀 값(SUPABASE_SECRET_KEY 등)은 이미지에 넣지 않고, 호스팅의 환경변수로만 넣는다.
FROM node:22-slim

ENV NODE_ENV=production
WORKDIR /app

# 서버가 쓰는 패키지만 (클라이언트·개발 도구 제외)
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
# lockfile 이 모든 workspace 를 알고 있어서 package.json 만 함께 둔다 (클라이언트 코드는 넣지 않음)
COPY client/package.json client/
RUN npm ci --omit=dev --workspace server --workspace shared --include-workspace-root=false \
  && npm cache clean --force

COPY shared/ shared/
COPY server/ server/

WORKDIR /app/server
USER node
EXPOSE 2567
# 호스팅이 PORT 를 정해 주면 그 값을 쓴다 (env.ts)
CMD ["npx", "--no-install", "tsx", "src/index.ts"]
