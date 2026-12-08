import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * VITE_ 로 시작하는 값은 브라우저 코드에 그대로 들어간다.
 * 실수로 서버 비밀 키(sb_secret_… / service_role JWT)를 넣으면 빌드를 멈춘다.
 */
function looksSecret(value: string): boolean {
  if (value.startsWith('sb_secret_')) return true;
  const parts = value.split('.');
  if (parts.length === 3 && value.startsWith('eyJ')) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { role?: string };
      return payload.role === 'service_role';
    } catch {
      return false;
    }
  }
  return false;
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const leaked = Object.entries(env)
    .filter(([, v]) => looksSecret(v))
    .map(([k]) => k);
  if (leaked.length > 0) {
    throw new Error(`🚫 비밀 키가 브라우저용 환경변수에 들어 있어요: ${leaked.join(', ')} — 공개용(publishable/anon) 키만 넣어 주세요.`);
  }
  if (command === 'build' && mode === 'production' && (!env.VITE_GAME_SERVER_URL || !env.VITE_SUPABASE_URL)) {
    console.warn(
      '\n⚠️ VITE_GAME_SERVER_URL / VITE_SUPABASE_URL 이 비어 있어요. 이 빌드는 로컬 개발 서버(localhost:2567 + 로그인 흉내)에 붙어요.\n' +
        '   실제 배포라면 호스팅(Vercel)의 환경변수에 넣고 다시 빌드하세요.\n',
    );
  }
  return {
    plugins: [react()],
    server: { port: 5173 },
  };
});
