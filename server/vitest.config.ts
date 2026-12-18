import { defineConfig } from 'vitest/config';

// 통합 테스트는 실제 서버를 같은 포트(2568, @colyseus/testing 고정)로 띄우므로 파일을 하나씩 실행한다
export default defineConfig({
  test: { fileParallelism: false, testTimeout: 20_000, hookTimeout: 60_000, setupFiles: ['./src/testSetup.ts'] },
});
