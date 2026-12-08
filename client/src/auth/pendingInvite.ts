/**
 * 초대 링크(https://…/invite/<토큰>)로 들어왔을 때 토큰을 잠깐 보관한다.
 * - 주소창에서는 바로 지운다 (화면 공유·뒤로 가기·다른 사이트로 넘어갈 때 노출 줄이기)
 * - 이 탭 sessionStorage 에 보관 + 회원가입 확인 메일 링크가 새 탭으로 열려도 이어지도록 localStorage 사본(24시간)
 * - 서버에서 사용(redeem)이 끝나면 지운다
 * 토큰이 진짜인지는 화면이 아니라 서버가 판단한다.
 */
const KEY = 'little-forest:pending-invite';
const TTL_MS = 24 * 3600_000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * 이 탭이 "회원가입 확인 메일" 링크로 열렸는지 (supabase-js 가 주소를 지우기 전에 확인).
 * 그 경우에만 다른 탭에서 받아 둔 초대(localStorage 사본)를 이어서 쓴다.
 * 그 외에는 이 탭에서 연 초대(sessionStorage)만 쓴다 — 같은 브라우저의 다른 탭·다른 계정이
 * 남의 초대 링크를 가져가 써 버리는 일을 막는다.
 */
const OPENED_FROM_SIGNUP_CONFIRM = /(^|[#&])type=(signup|invite|magiclink)(&|$)/.test(window.location.hash);

let memoryToken: string | null = null;

function save(storage: Storage, token: string) {
  storage.setItem(KEY, JSON.stringify({ token, savedAt: Date.now() }));
}

function read(storage: Storage): string | null {
  const raw = storage.getItem(KEY);
  if (!raw) return null;
  try {
    const { token, savedAt } = JSON.parse(raw) as { token: string; savedAt: number };
    if (TOKEN.test(token) && Date.now() - savedAt <= TTL_MS) return token;
  } catch {
    // 깨진 값은 버린다
  }
  storage.removeItem(KEY);
  return null;
}

export function captureInviteFromUrl(): void {
  const m = window.location.pathname.match(/^\/invite\/([^/?#]+)\/?$/);
  if (!m) return;
  const token = decodeURIComponent(m[1]);
  if (TOKEN.test(token)) {
    memoryToken = token;
    try {
      save(sessionStorage, token);
      save(localStorage, token); // 확인 메일 링크가 새 탭에서 열릴 때를 위한 사본
    } catch {
      // 저장 불가 → 이번 화면에서만 사용
    }
  }
  window.history.replaceState(null, '', `/${window.location.hash}`);
}

export function getPendingInvite(): string | null {
  try {
    return read(sessionStorage) ?? (OPENED_FROM_SIGNUP_CONFIRM ? read(localStorage) : null) ?? memoryToken;
  } catch {
    return memoryToken;
  }
}

export function clearPendingInvite(): void {
  memoryToken = null;
  try {
    sessionStorage.removeItem(KEY);
    localStorage.removeItem(KEY);
  } catch {
    // 무시
  }
}
