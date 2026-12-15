/**
 * 지금 돌아가는 버전 표시 (업데이트 9 작업 3).
 * - 서버: /api/health 의 commit = Render 가 넣어 주는 RENDER_GIT_COMMIT 앞 7글자
 * - 화면: Vercel 의 VITE_VERCEL_GIT_COMMIT_SHA 앞 7글자
 * 값이 없으면(내 PC 에서 실행 등) "local". 커밋 번호는 공개 저장소 정보라 비밀이 아니다.
 */
export const LOCAL_COMMIT = 'local';

/** git 커밋 해시 → 앞 7글자. 해시 모양이 아니면 "local" */
export function shortCommit(sha: unknown): string {
  if (typeof sha !== 'string') return LOCAL_COMMIT;
  const s = sha.trim().toLowerCase();
  return /^[0-9a-f]{7,40}$/.test(s) ? s.slice(0, 7) : LOCAL_COMMIT;
}

export interface VersionLabel {
  /** 예: "화면 abc1234 · 서버 def5678" */
  text: string;
  /** 화면과 서버가 서로 다른 커밋 (새 버전으로 바뀌는 중) */
  mismatch: boolean;
}

export const VERSION_MISMATCH_MESSAGE = '새 버전으로 바뀌는 중이에요. 잠시 뒤 새로고침해 주세요.';

/** server = null 이면 아직 서버에 물어보는 중(또는 연결 실패) */
export function versionLabel(client: string, server: string | null): VersionLabel {
  const text = `화면 ${client} · 서버 ${server ?? '…'}`;
  // 한쪽이라도 "local"(값을 모름)이면 비교하지 않는다 — 괜히 새로고침 안내가 뜨지 않게
  const mismatch = server !== null && client !== LOCAL_COMMIT && server !== LOCAL_COMMIT && client !== server;
  return { text, mismatch };
}
