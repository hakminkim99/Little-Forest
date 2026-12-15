import { useEffect, useState } from 'react';
import { VERSION_MISMATCH_MESSAGE, shortCommit, versionLabel } from '@little-forest/shared';
import { GAME_SERVER_URL } from '../net/config';

/** 화면(Vercel) 커밋 — Vercel 의 "Automatically expose System Environment Variables" 가 켜져 있어야 들어온다. 없으면 "local" */
const CLIENT_COMMIT = shortCommit(import.meta.env.VITE_VERCEL_GIT_COMMIT_SHA);

/**
 * 업데이트 9 작업 3: Esc 메뉴 맨 아래 작은 버전 표시 "화면 abc1234 · 서버 def5678".
 * 서버 커밋은 메뉴를 열 때 /api/health 에서 한 번 읽는다. 두 값이 다르면 새로고침 안내.
 */
export function VersionLine() {
  const [server, setServer] = useState<string | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`${GAME_SERVER_URL}/api/health`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { commit?: unknown } | null) => {
        if (body) setServer(shortCommit(body.commit));
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, []);
  const label = versionLabel(CLIENT_COMMIT, server);
  return (
    <p className="menu-version" aria-label="지금 버전">
      {label.text}
      {label.mismatch && <span className="menu-version-warn">{VERSION_MISMATCH_MESSAGE}</span>}
    </p>
  );
}
