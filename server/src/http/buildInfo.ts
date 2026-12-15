/**
 * /api/health 에 붙이는 버전 정보 (업데이트 9 작업 3). 비밀 정보는 넣지 않는다.
 * - version: server/package.json 의 version
 * - commit: Render 가 넣어 주는 RENDER_GIT_COMMIT 앞 7글자 (없으면 "local")
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shortCommit } from '@little-forest/shared';

const here = dirname(fileURLToPath(import.meta.url));

function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(here, '../../package.json'), 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const SERVER_VERSION = readVersion();

export function buildInfo(env: Record<string, string | undefined> = process.env): { version: string; commit: string } {
  return { version: SERVER_VERSION, commit: shortCommit(env.RENDER_GIT_COMMIT) };
}
