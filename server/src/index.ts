/**
 * 게임 서버 시작점.  개발: npm run dev:server   (server/.env 를 읽음)
 */
import { createGameServer } from './app';
import { loadEnv } from './config/env';
import { createServices } from './services';

const env = loadEnv();
const services = await createServices(env);
const server = createGameServer(env, services);
await server.listen(env.PORT);

console.log(`🌳 LITTLE FOREST 게임 서버: http://localhost:${env.PORT}  (상태 확인: /api/health)`);
console.log(`   허용 주소: ${env.CLIENT_ORIGINS.join(', ')}`);
if (services.mode === 'local') {
  console.log(`   ⚠️ 로컬 개발 모드 (LOCAL_SUPABASE) — 로그인 흉내 + 로컬 DB(${env.LOCAL_DATA_DIR}). 실제 서비스에서는 Supabase 를 써요.`);
} else {
  console.log(`   Supabase 연결: ${env.SUPABASE_URL}`);
}
